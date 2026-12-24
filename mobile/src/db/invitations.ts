import { Alert, AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import * as Crypto from 'expo-crypto';
import { ApiError, getSession, inviteAidant } from '@/utils/api';
import type { NewInvitation } from '@/utils/api';
import { openDb } from './database';

// Invitations par e-mail faites hors ligne : gardées dans SQLite, envoyées au retour du réseau.

async function base() {
  const db = await openDb();
  await db.execAsync(
    `CREATE TABLE IF NOT EXISTS invitation_attente (
       id TEXT PRIMARY KEY, utilisateur_id TEXT NOT NULL, donnees TEXT NOT NULL)`,
  );
  return db;
}

/** Envoie tout de suite si possible, sinon met l'invitation en attente. */
export async function inviterAidantAvecRepli(b: NewInvitation): Promise<'envoyee' | 'attente'> {
  try {
    await inviteAidant(b);
    return 'envoyee';
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 0)) throw e;
    const session = await getSession();
    if (!session) throw e;
    const db = await base();
    await db.runAsync(
      'INSERT INTO invitation_attente (id, utilisateur_id, donnees) VALUES (?,?,?)',
      [Crypto.randomUUID(), session.userId, JSON.stringify(b)],
    );
    console.log('INVITATION enregistrée, en attente du réseau');
    return 'attente';
  }
}

let envoiEnCours = false;

export async function envoyerInvitationsEnAttente(): Promise<void> {
  if (envoiEnCours) return;
  envoiEnCours = true;
  try {
    const session = await getSession();
    if (!session) return;
    const db = await base();
    const lignes = await db.getAllAsync<{ id: string; donnees: string }>(
      'SELECT id, donnees FROM invitation_attente WHERE utilisateur_id = ? ORDER BY rowid',
      [session.userId],
    );
    for (const ligne of lignes) {
      const invitation = JSON.parse(ligne.donnees) as NewInvitation;
      try {
        console.log('INVITATION essai d’envoi');
        await inviteAidant(invitation);
        console.log('INVITATION envoyée');
      } catch (e) {
        const status = e instanceof ApiError ? e.status : 0;
        console.log('INVITATION échec, statut', status, String(e));
        // réseau, session expirée, limite ou panne serveur : on réessaiera
        if (status === 0 || status >= 500 || [401, 408, 429].includes(status)) break;
        // 409 = déjà invité ; autre refus = définitif, on prévient
        if (status !== 409) {
          Alert.alert(
            'Invitation refusée',
            `${invitation.contact} : ${e instanceof Error ? e.message : 'invitation non envoyée'}`,
          );
        }
      }
      await db.runAsync('DELETE FROM invitation_attente WHERE id = ?', [ligne.id]);
    }
  } finally {
    envoiEnCours = false;
  }
}

/** À lancer au démarrage de l'application. Renvoie la fonction d'arrêt. */
export function demarrerInvitations(): () => void {
  const essayer = () => void envoyerInvitationsEnAttente().catch((e) => console.log('INVITATIONS', String(e)));
  const arretReseau = NetInfo.addEventListener((s) => {
    if (s.isConnected && s.isInternetReachable !== false) essayer();
  });
  const retour = AppState.addEventListener('change', (etat) => {
    if (etat === 'active') essayer();
  });
  // nouvel essai régulier : le serveur peut répondre un peu après le retour du réseau
  const minuterie = setInterval(essayer, 15000);
  return () => {
    clearInterval(minuterie);
    arretReseau();
    retour.remove();
  };
}