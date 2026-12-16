import NetInfo from '@react-native-community/netinfo';
import * as Crypto from 'expo-crypto';
import type { SQLiteDatabase } from 'expo-sqlite';

import {
  ApiError,
  getMyProfile,
  getPatientsSuivis,
  getSelectedPatient,
  getSession,
  listerNotes,
  listerRendezVous,
  listerTraitements,
} from '@/utils/api';
import type { NoteApi, RendezVousApi, TraitementApi } from '@/utils/api';
import { enregistrerPrise, listerPrises } from '@/utils/prises';
import type { HistoriquePrises, PriseServeur, StatutPrise } from '@/utils/prises';

import { openDb } from './database';

// =====================================================================
//  Base locale SQLite = copie de travail du téléphone.
//  - LECTURE  : syncAll() copie le serveur dans SQLite ; si le réseau tombe,
//               les écrans relisent SQLite (voir avecRepli).
//  - ÉCRITURE : enregistrerPriseLocale() écrit dans SQLite + operation_sync,
//               puis pousserEnAttente() renvoie au serveur dès qu'il y a du réseau.
//  Le serveur reste la source de vérité (c'est lui qui génère les ids des
//  traitements, rendez-vous, notes) : on ne fait que copier ses données.
// =====================================================================

const newId = () => Crypto.randomUUID();
const JOURS_PASSES = 7; // fenêtre de prises recopiée en local

// ---------------------------------------------------------------------
//  1. Serveur -> SQLite
// ---------------------------------------------------------------------

async function supprimerAbsents(db: SQLiteDatabase, table: string, patientId: string, ids: string[]) {
  const ph = ids.map(() => '?').join(',');
  await db.runAsync(
    `DELETE FROM ${table} WHERE patient_id = ?` + (ids.length ? ` AND id NOT IN (${ph})` : ''),
    [patientId, ...ids],
  );
}

type PatientLocal = { id: string; nom: string; prenom: string };

async function recopierPatient(
  db: SQLiteDatabase,
  p: PatientLocal,
 data: DonneesPatient,
) {
  await db.runAsync(
    `INSERT INTO patient (id, nom, prenom) VALUES (?,?,?)
     ON CONFLICT(id) DO UPDATE SET nom = excluded.nom, prenom = excluded.prenom`,
    [p.id, p.nom ?? '', p.prenom ?? ''],
  );

  // --- traitements + médicament + rappels ---
  for (const t of data.traitements) {
    const medId = `med:${t.id}`; // copie locale en lecture seule du médicament
    await db.runAsync(
      `INSERT INTO medicament (id, nom_commercial, dosage) VALUES (?,?,?)
       ON CONFLICT(id) DO UPDATE SET nom_commercial = excluded.nom_commercial, dosage = excluded.dosage`,
      [medId, t.nom, t.dosage ?? null],
    );
    await db.runAsync(
      `INSERT INTO traitement
         (id, patient_id, ordonnance_id, medicament_id, dosage, frequence, duree_jours,
          date_debut, instruction, quantite_par_prise, stock_restant, seuil_stock_faible)
       VALUES (?,?,NULL,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         medicament_id = excluded.medicament_id, dosage = excluded.dosage,
         frequence = excluded.frequence, duree_jours = excluded.duree_jours,
         date_debut = excluded.date_debut, instruction = excluded.instruction,
         quantite_par_prise = excluded.quantite_par_prise,
         stock_restant = excluded.stock_restant,
         seuil_stock_faible = excluded.seuil_stock_faible`,
      [
        t.id, p.id, medId, t.dosage ?? null, t.frequence ?? null, t.dureeJours ?? null,
        t.dateDebut, t.instructions ?? null, t.quantite ?? 1, t.stockRestant ?? null,
        t.seuilStockFaible ?? 5,
      ],
    );
    await db.runAsync('DELETE FROM rappel WHERE traitement_id = ?', [t.id]);
    for (const r of t.rappels ?? []) {
      await db.runAsync(
        'INSERT INTO rappel (id, traitement_id, moment, heure) VALUES (?,?,?,?)',
        [newId(), t.id, r.moment, r.heure],
      );
    }
  }
  await supprimerAbsents(db, 'traitement', p.id, data.traitements.map((t) => t.id));
  await db.runAsync(
    `DELETE FROM medicament WHERE id LIKE 'med:%' AND id NOT IN (SELECT medicament_id FROM traitement)`,
  );

  // --- rendez-vous (+ médecin) ---
  for (const r of data.rdvs) {
    let medecinId: string | null = null;
    if (r.medecin) {
      medecinId = `doc:${p.id}:${r.medecin.toLowerCase()}`;
      await db.runAsync(
        `INSERT INTO medecin (id, patient_id, nom, specialite) VALUES (?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET nom = excluded.nom, specialite = excluded.specialite`,
        [medecinId, p.id, r.medecin, r.specialite ?? null],
      );
    }
    await db.runAsync(
      `INSERT INTO rendez_vous
         (id, patient_id, medecin_id, date_rdv, lieu, rappel, rappel_jour, rappel_heure, rappel_le)
       VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         medecin_id = excluded.medecin_id, date_rdv = excluded.date_rdv, lieu = excluded.lieu,
         rappel = excluded.rappel, rappel_jour = excluded.rappel_jour,
         rappel_heure = excluded.rappel_heure, rappel_le = excluded.rappel_le`,
      [
        r.id, p.id, medecinId, r.dateRdv, r.lieu ?? null, r.rappel ?? null,
        r.rappelJour ?? null, r.rappelHeure ?? null, r.rappelLe ?? null,
      ],
    );
  }
  await supprimerAbsents(db, 'rendez_vous', p.id, data.rdvs.map((r) => r.id));

  // --- notes ---
  const rdvIds = new Set(data.rdvs.map((r) => r.id));
  for (const n of data.notes) {
    await db.runAsync(
      `INSERT INTO note (id, patient_id, rendez_vous_id, type, contenu, fait, date_creation)
       VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         rendez_vous_id = excluded.rendez_vous_id, type = excluded.type,
         contenu = excluded.contenu, fait = excluded.fait`,
      [
        n.id, p.id, n.rendezVousId && rdvIds.has(n.rendezVousId) ? n.rendezVousId : null,
        n.type, n.contenu, n.fait ? 1 : 0, n.dateCreation,
      ],
    );
  }
  await supprimerAbsents(db, 'note', p.id, data.notes.map((n) => n.id));

  // --- prises : on n'écrase JAMAIS une prise encore en attente d'envoi ---
  const enAttente = await db.getAllAsync<{ traitement_id: string; date_prevue: string }>(
    `SELECT p.traitement_id, p.date_prevue FROM prise p
       JOIN operation_sync o ON o.entite = 'prise' AND o.entite_id = p.id
      WHERE o.etat IN ('EN_ATTENTE','ERREUR')`,
  );
  const bloquees = new Set(enAttente.map((x) => `${x.traitement_id}|${x.date_prevue}`));
  const traitementIds = new Set(data.traitements.map((t) => t.id));
  for (const s of data.prises) {
    if (!traitementIds.has(s.traitementId)) continue;
    if (bloquees.has(`${s.traitementId}|${s.datePrevue}`)) continue;
    await db.runAsync(
      `INSERT INTO prise (id, traitement_id, date_prevue, date_confirmation, reporte_jusqua, statut)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT(traitement_id, date_prevue) DO UPDATE SET
         date_confirmation = excluded.date_confirmation,
         reporte_jusqua = excluded.reporte_jusqua, statut = excluded.statut`,
      [
    s.id, s.traitementId, s.datePrevue,
    s.statut === 'PRIS' ? (s.confirmeLe ?? s.datePrevue) : (s.confirmeLe ?? null),
    s.statut === 'REPORTE' ? (s.reporteJusqua ?? s.datePrevue) : (s.reporteJusqua ?? null),
    s.statut,
  ],
    );
  }
}
type DonneesPatient = {
  traitements: TraitementApi[];
  rdvs: RendezVousApi[];
  notes: NoteApi[];
  prises: PriseServeur[];
};
let syncEnCours = false;

/** Pousse ce qui est en attente, puis recopie le serveur dans SQLite. Ne lève jamais d'erreur. */
export async function syncAll(): Promise<void> {
  if (syncEnCours) return;
  syncEnCours = true;
  try {
    const session = await getSession();
    if (!session) return;
    await pousserEnAttente(); // d'abord ce qu'on a fait hors ligne

    const [profil, db] = await Promise.all([getMyProfile(), openDb()]);
    const patients: (PatientLocal & { lien?: string })[] =
      session.role === 'AIDANT'
        ? await getPatientsSuivis()
        : [await getSelectedPatient()].filter((x): x is NonNullable<typeof x> => !!x);

    // Tout est récupéré AVANT d'ouvrir la transaction : si le réseau coupe, la base locale reste intacte.
    const depuis = new Date();
    depuis.setHours(0, 0, 0, 0);
    depuis.setDate(depuis.getDate() - JOURS_PASSES);
    const jusqua = new Date();
    jusqua.setHours(0, 0, 0, 0);
    jusqua.setDate(jusqua.getDate() + 2);

  const charges: { p: PatientLocal & { lien?: string }; data: DonneesPatient }[] = [];
    for (const p of patients) {
      const [traitements, rdvs, notes, prises] = await Promise.all([
        listerTraitements(p.id),
        listerRendezVous(p.id),
        listerNotes(p.id),
        listerPrises(p.id, depuis, jusqua).then((r) => r.prises),
      ]);
      charges.push({ p, data: { traitements, rdvs, notes, prises } });
    }

    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `INSERT INTO utilisateur (id, nom_util, prenom, email) VALUES (?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET
           nom_util = excluded.nom_util, prenom = excluded.prenom, email = excluded.email`,
        [profil.id, profil.nom_util, profil.prenom, profil.email],
      );
      for (const { p, data } of charges) {
        await recopierPatient(db, p, data);
        if (session.role === 'AIDANT') {
          await db.runAsync(
            `INSERT INTO accompagnement (utilisateur_id, patient_id, lien) VALUES (?,?,?)
             ON CONFLICT(utilisateur_id, patient_id) DO UPDATE SET lien = excluded.lien`,
            [profil.id, p.id, p.lien ?? 'AUTRE'],
          );
        }
      }
    });
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 0)) console.warn('syncAll:', e);
    // hors ligne : on garde simplement la copie locale
  } finally {
    syncEnCours = false;
  }
}

// ---------------------------------------------------------------------
//  2. Lecture locale (mêmes formes que l'API : les écrans ne changent presque pas)
// ---------------------------------------------------------------------

export async function lireTraitementsLocal(patientId: string): Promise<TraitementApi[]> {
  const db = await openDb();
  const rows = await db.getAllAsync<any>(
    `SELECT t.*, m.nom_commercial FROM traitement t
       JOIN medicament m ON m.id = t.medicament_id
      WHERE t.patient_id = ? ORDER BY t.date_debut DESC, m.nom_commercial`,
    [patientId],
  );
  const out: TraitementApi[] = [];
  for (const t of rows) {
    const rappels = await db.getAllAsync<{ moment: string; heure: string }>(
      'SELECT moment, heure FROM rappel WHERE traitement_id = ? ORDER BY heure',
      [t.id],
    );
    out.push({
      id: t.id,
      ordonnanceId: t.ordonnance_id,
      nom: t.nom_commercial,
      dosage: t.dosage,
      frequence: t.frequence,
      dureeJours: t.duree_jours,
      dateDebut: t.date_debut,
      instructions: t.instruction,
      quantite: t.quantite_par_prise,
      stockRestant: t.stock_restant ?? undefined,
      seuilStockFaible: t.seuil_stock_faible,
      rappels,
    });
  }
  return out;
}

export async function lireRendezVousLocal(patientId: string): Promise<RendezVousApi[]> {
  const db = await openDb();
  const rows = await db.getAllAsync<any>(
    `SELECT r.*, m.nom AS medecin_nom, m.specialite FROM rendez_vous r
       LEFT JOIN medecin m ON m.id = r.medecin_id
      WHERE r.patient_id = ? ORDER BY r.date_rdv`,
    [patientId],
  );
  return rows.map((r) => ({
    id: r.id,
    patientId: r.patient_id,
    dateRdv: r.date_rdv,
    medecin: r.medecin_nom ?? null,
    specialite: r.specialite ?? null,
    rappel: r.rappel,
    rappelJour: r.rappel_jour,
    rappelHeure: r.rappel_heure,
    rappelLe: r.rappel_le,
    lieu: r.lieu,
  }));
}

export async function lireNotesLocal(patientId: string): Promise<NoteApi[]> {
  const db = await openDb();
  const rows = await db.getAllAsync<any>(
    'SELECT * FROM note WHERE patient_id = ? ORDER BY date_creation',
    [patientId],
  );
  return rows.map((n) => ({
    id: n.id,
    patientId: n.patient_id,
    rendezVousId: n.rendez_vous_id,
    type: n.type,
    contenu: n.contenu,
    fait: n.fait === 1,
    dateCreation: n.date_creation,
  }));
}

export async function lirePrisesLocal(
  patientId: string,
  debut: Date,
  fin: Date,
): Promise<{ prises: PriseServeur[]; derniereConfirmation: string | null }> {
  const db = await openDb();
  const rows = await db.getAllAsync<any>(
    `SELECT p.*, m.nom_commercial, COALESCE(t.dosage, m.dosage) AS dosage, t.quantite_par_prise
       FROM prise p
       JOIN traitement t ON t.id = p.traitement_id
       JOIN medicament m ON m.id = t.medicament_id
      WHERE t.patient_id = ? AND p.date_prevue >= ? AND p.date_prevue < ?
      ORDER BY p.date_prevue, m.nom_commercial`,
    [patientId, debut.toISOString(), fin.toISOString()],
  );
  const der = await db.getFirstAsync<{ d: string | null }>(
    `SELECT max(p.date_confirmation) AS d FROM prise p JOIN traitement t ON t.id = p.traitement_id
      WHERE t.patient_id = ? AND p.statut = 'PRIS'`,
    [patientId],
  );
  return {
    prises: rows.map((r) => ({
      id: r.id,
      traitementId: r.traitement_id,
      datePrevue: r.date_prevue,
      statut: r.statut as StatutPrise,
      confirmeLe: r.date_confirmation,
      reporteJusqua: r.reporte_jusqua,
      nom: r.nom_commercial,
      dosage: r.dosage,
      quantite: r.quantite_par_prise,
    })),
    derniereConfirmation: der?.d ?? null,
  };
}

export async function lireHistoriqueLocal(patientId: string, jours: number): Promise<HistoriquePrises> {
  const db = await openDb();
  const fin = new Date();
  const debut = new Date();
  debut.setHours(0, 0, 0, 0);
  debut.setDate(debut.getDate() - jours + 1);
  const rows = await db.getAllAsync<{ statut: string; n: number }>(
    `SELECT p.statut, COUNT(*) AS n FROM prise p
       JOIN traitement t ON t.id = p.traitement_id
      WHERE t.patient_id = ? AND p.date_prevue >= ? AND p.date_prevue <= ?
      GROUP BY p.statut`,
    [patientId, debut.toISOString(), fin.toISOString()],
  );
  const n = (s: string) => rows.find((r) => r.statut === s)?.n ?? 0;
  const pris = n('PRIS');
  const oublie = n('OUBLIE');
  const reporte = n('REPORTE');
  const prevues = pris + oublie + reporte + n('EN_ATTENTE');
  return {
    prevues,
    pris,
    oublie,
    reporte,
    tauxObservance: prevues ? Math.round((pris / prevues) * 100) : 0,
  } as HistoriquePrises;
}

/**
 * Essaie le serveur ; s'il est injoignable (ApiError.status === 0), relit SQLite.
 * Usage : const r = await avecRepli(() => listerNotes(id), () => lireNotesLocal(id));
 */
export async function avecRepli<T>(serveur: () => Promise<T>, local: () => Promise<T>): Promise<T> {
  try {
    return await serveur();
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) return local();
    throw e;
  }
}

// ---------------------------------------------------------------------
//  3. SQLite -> serveur : file operation_sync (prises)
// ---------------------------------------------------------------------

/** Enregistre une prise dans SQLite + la file d'envoi, puis tente de l'envoyer. */
export async function enregistrerPriseLocale(b: {
  traitementId: string;
  datePrevue: string; // ISO UTC (dose.date.toISOString())
  statut: StatutPrise;
  confirmeLe?: string;
  reporteJusqua?: string;
}): Promise<void> {
  const session = await getSession();
  if (!session) throw new Error('Aucune session');
  const db = await openDb();

  const confirme = b.statut === 'PRIS' ? (b.confirmeLe ?? new Date().toISOString()) : null;
  const reporte = b.statut === 'REPORTE' ? (b.reporteJusqua ?? null) : null;

  await db.withTransactionAsync(async () => {
    const ex = await db.getFirstAsync<{ id: string }>(
      'SELECT id FROM prise WHERE traitement_id = ? AND date_prevue = ?',
      [b.traitementId, b.datePrevue],
    );
    const id = ex?.id ?? newId();
    if (ex) {
      await db.runAsync(
        'UPDATE prise SET statut = ?, date_confirmation = ?, reporte_jusqua = ? WHERE id = ?',
        [b.statut, confirme, reporte, id],
      );
    } else {
      await db.runAsync(
        `INSERT INTO prise (id, traitement_id, date_prevue, date_confirmation, reporte_jusqua, statut)
         VALUES (?,?,?,?,?,?)`,
        [id, b.traitementId, b.datePrevue, confirme, reporte, b.statut],
      );
    }
    // Le PUT /prises envoie l'état complet : une seule opération en attente par prise suffit.
    await db.runAsync(
      "DELETE FROM operation_sync WHERE entite = 'prise' AND entite_id = ? AND etat <> 'ENVOYE'",
      [id],
    );
    await db.runAsync(
      `INSERT INTO operation_sync (id, utilisateur_id, entite, entite_id, operation, etat)
       VALUES (?,?,?,?,?,'EN_ATTENTE')`,
      [newId(), session.userId, 'prise', id, ex ? 'UPDATE' : 'CREATE'],
    );
  });
  await pousserEnAttente();
}

let pushEnCours = false;

/** Envoie au serveur les opérations EN_ATTENTE, dans l'ordre. S'arrête au premier échec réseau. */
export async function pousserEnAttente(): Promise<void> {
  if (pushEnCours) return;
  pushEnCours = true;
  try {
    const db = await openDb();
    const ops = await db.getAllAsync<{ id: string; entite: string; entite_id: string }>(
      "SELECT id, entite, entite_id FROM operation_sync WHERE etat = 'EN_ATTENTE' ORDER BY rowid",
    );
    for (const op of ops) {
      const marquer = (etat: 'ENVOYE' | 'ERREUR') =>
        db.runAsync('UPDATE operation_sync SET etat = ? WHERE id = ?', [etat, op.id]);

      if (op.entite !== 'prise') {
        await marquer('ERREUR'); // entité pas encore gérée
        continue;
      }
      const p = await db.getFirstAsync<{
        traitement_id: string; date_prevue: string; statut: StatutPrise;
        date_confirmation: string | null; reporte_jusqua: string | null;
      }>('SELECT * FROM prise WHERE id = ?', [op.entite_id]);
      if (!p) {
        await marquer('ENVOYE'); // prise supprimée entre-temps : rien à envoyer
        continue;
      }
      try {
        await enregistrerPrise({
          traitementId: p.traitement_id,
          datePrevue: p.date_prevue,
          statut: p.statut,
          confirmeLe: p.date_confirmation ?? undefined,
          reporteJusqua: p.reporte_jusqua ?? undefined,
        });
        await marquer('ENVOYE');
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) break; // hors ligne : on réessaiera
        if (e instanceof ApiError && e.status >= 400 && e.status < 500) {
          await marquer('ERREUR'); // refus définitif (traitement supprimé, droits…)
          continue;
        }
        break; // erreur serveur 5xx : on réessaiera plus tard
      }
    }
    await db.runAsync("DELETE FROM operation_sync WHERE etat = 'ENVOYE'");
  } finally {
    pushEnCours = false;
  }
}

// ---------------------------------------------------------------------
//  4. Démarrage / déconnexion
// ---------------------------------------------------------------------

/** À appeler une fois au démarrage (app/_layout.tsx). Renvoie la fonction d'arrêt. */
export function demarrerSync(): () => void {
  void syncAll();
  return NetInfo.addEventListener((s) => {
    if (s.isConnected && s.isInternetReachable !== false) void syncAll();
  });
}

/** À appeler à la déconnexion : envoie ce qui reste puis efface les données du compte. */
export async function viderBaseLocale(): Promise<void> {
  try {
    await pousserEnAttente();
  } catch {
    // hors ligne : on efface quand même (l'utilisateur se déconnecte)
  }
  const db = await openDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM operation_sync');
    await db.runAsync('DELETE FROM utilisateur'); // cascade : paramètres, rôles, accompagnement, profil patient
    await db.runAsync('DELETE FROM patient');     // cascade : traitements, rappels, prises, rdv, notes, médecins
    await db.runAsync('DELETE FROM medicament');
  });
}