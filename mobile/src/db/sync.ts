import NetInfo from '@react-native-community/netinfo';
import * as Crypto from 'expo-crypto';
import type { SQLiteDatabase } from 'expo-sqlite';
import { formatShortDate } from '@/utils/datetime';
import { dosesDuJour, DELAI_GRACE_MIN,planifierRappels} from '@/utils/rappels';
import { viderRapports } from './rapportCache';
import { viderPhotos,garderPhotoEnAttente, lirePhotoEnAttente, supprimerPhotoEnAttente } from './photoCache';

import {
  ApiError,
  getMyProfile,
  getPatientsSuivis,
  getSelectedPatient,
  getSession,
  listerMedecins,
  listerNotes,
  listerRendezVous,
  listerTraitements,
  prochainRendezVous,
   modifierTraitement,
  supprimerTraitement,
  cocherNote,
  creerNote,
  creerRendezVous,
  supprimerNote,
  listerOrdonnances,getMedical,
  creerTraitement,addMedecin, removeMedecin, saveMedical,creerOrdonnance,posterMessageAidant
} from '@/utils/api';

import type { Patient, MedicalProfile,OrdonnanceApi,Medecin, NoteApi, RendezVousApi, TraitementApi,MedicalUpdate } from '@/utils/api';
import { enregistrerPrise, listerPrises } from '@/utils/prises';
import type { HistoriquePrises, PriseBilan, PriseServeur, StatutPrise } from '@/utils/prises';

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
const JOURS_PASSES = 29;// fenêtre de prises recopiée en localconst JOURS_PASSES = 30; // fenêtre de prises recopiée en local (= plus grande période du bilan)const JOURS_PASSES = 29; // + 2 jours devant = 31 jours, le max accepté par GET /prises. Couvre le bilan « 30 jours »// ---------------------------------------------------------------------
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
async function idsEnAttente(db: SQLiteDatabase, entite: string): Promise<string[]> {
  const rows = await db.getAllAsync<{ entite_id: string }>(
    "SELECT DISTINCT entite_id FROM operation_sync WHERE entite = ? AND etat IN ('EN_ATTENTE','ERREUR')",
    [entite],
  );
  return rows.map((r) => r.entite_id);
}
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
    for (const o of data.ordonnances) {
    let medecinId: string | null = null;
    if (o.medecinNom) {
      medecinId = `doc:${p.id}:${o.medecinNom.toLowerCase()}`;
      await db.runAsync(
        'INSERT INTO medecin (id, patient_id, nom) VALUES (?,?,?) ON CONFLICT(id) DO NOTHING',
        [medecinId, p.id, o.medecinNom],
      );
    }
    await db.runAsync(
      `INSERT INTO ordonnance (id, patient_id, titre, note, medecin_id, date_emission, date_expiration)
       VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET titre = excluded.titre, note = excluded.note,
         medecin_id = excluded.medecin_id, date_emission = excluded.date_emission,
         date_expiration = excluded.date_expiration`,
      [o.id, p.id, o.titre ?? null, o.note ?? null, medecinId, o.dateEmission, o.dateExpiration],
    );
  }
  await supprimerAbsents(db, 'ordonnance', p.id, [
    ...data.ordonnances.map((o) => o.id),
    ...(await idsEnAttente(db, 'ordonnance')),
  ]);

  // --- traitements + médicament + rappels ---
 const traitementsBloques = new Set(await idsEnAttente(db, 'traitement'));
  for (const t of data.traitements) {
    if (traitementsBloques.has(t.id)) continue;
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
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?) 
       ON CONFLICT(id) DO UPDATE SET ordonnance_id = excluded.ordonnance_id,
         medicament_id = excluded.medicament_id, dosage = excluded.dosage,
         frequence = excluded.frequence, duree_jours = excluded.duree_jours,
         date_debut = excluded.date_debut, instruction = excluded.instruction,
         quantite_par_prise = excluded.quantite_par_prise,
         stock_restant = excluded.stock_restant,
         seuil_stock_faible = excluded.seuil_stock_faible`,
      [
        t.id, p.id, t.ordonnanceId, medId, t.dosage ?? null, t.frequence ?? null, t.dureeJours ?? null,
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
   await supprimerAbsents(db, 'traitement', p.id, [
    ...data.traitements.map((t) => t.id),
    ...traitementsBloques,
  ]);
  await db.runAsync(
    `DELETE FROM medicament WHERE id LIKE 'med:%' AND id NOT IN (SELECT medicament_id FROM traitement)`,
  );

  // --- rendez-vous (+ médecin) : on ne touche pas à ceux créés hors ligne et pas encore envoyés ---
  const rdvBloques = new Set(await idsEnAttente(db, 'rendez_vous'));
  for (const r of data.rdvs) {
    if (rdvBloques.has(r.id)) continue;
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
  await supprimerAbsents(db, 'rendez_vous', p.id, [...data.rdvs.map((r) => r.id), ...rdvBloques]);

  // --- notes ---
    // --- notes (on ne touche pas à celles créées/modifiées/supprimées hors ligne et pas encore envoyées) ---
  const notesBloquees = new Set(await idsEnAttente(db, 'note'));
  const rdvIds = new Set(data.rdvs.map((r) => r.id));
  for (const n of data.notes) {
    if (notesBloquees.has(n.id)) continue; // évite d'écraser un « fait » local ou de ressusciter une note supprimée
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
  await supprimerAbsents(db, 'note', p.id, [...data.notes.map((n) => n.id), ...notesBloquees]);

  // --- prises : on n'écrase JAMAIS une prise encore en attente d'envoi ---
  const enAttente = await db.getAllAsync<{ traitement_id: string; date_prevue: string }>(
    `SELECT p.traitement_id, p.date_prevue FROM prise p
       JOIN operation_sync o ON o.entite = 'prise' AND o.entite_id = p.id
      WHERE o.etat IN ('EN_ATTENTE','ERREUR')`,
  );
  const bloquees = new Set(enAttente.map((x) => `${x.traitement_id}|${x.date_prevue}`));
    const locaux = await db.getAllAsync<{ id: string }>(
    'SELECT id FROM traitement WHERE patient_id = ?', [p.id],
  );
  const traitementIds = new Set(locaux.map((t) => t.id));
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
  ordonnances: OrdonnanceApi[];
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
            const [traitements, rdvs, notes, prises, ordonnances] = await Promise.all([
        listerTraitements(p.id),
        listerRendezVous(p.id),
        listerNotes(p.id),
        listerPrises(p.id, depuis, jusqua).then((r) => r.prises),
        listerOrdonnances(p.id),
      ]);
      charges.push({ p, data: { traitements, rdvs, notes, prises, ordonnances } });
     
    }
        const medicaux = new Map<string, MedicalProfile>();
    for (const p of patients) {
      const m = await getMedical(session.role === 'AIDANT' ? p.id : undefined).catch(() => null);
      if (m) medicaux.set(p.id, m);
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
                const med = medicaux.get(p.id);
        if (med) await recopierMedical(db, p.id, med);
        
        if (session.role === 'AIDANT') {
          await db.runAsync(
            `INSERT INTO accompagnement (utilisateur_id, patient_id, lien) VALUES (?,?,?)
             ON CONFLICT(utilisateur_id, patient_id) DO UPDATE SET lien = excluded.lien`,
            [profil.id, p.id, p.lien ?? 'AUTRE'],
          );
        }
      }
    });
        console.log('SYNC OK, patients :', charges.length);
  } catch (e) {
        console.log('SYNC ECHEC :', String(e));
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
export async function lireOrdonnancesLocal(patientId: string): Promise<OrdonnanceApi[]> {
  const db = await openDb();
  const rows = await db.getAllAsync<any>(
    `SELECT o.*, m.nom AS medecin_nom FROM ordonnance o
       LEFT JOIN medecin m ON m.id = o.medecin_id
      WHERE o.patient_id = ? ORDER BY o.date_emission DESC`,
    [patientId],
  );
  return rows.map((o) => ({
    id: o.id,
    patientId: o.patient_id,
    dateEmission: o.date_emission,
    dateExpiration: o.date_expiration,
    photoUrl: `/ordonnances/${o.id}/photo`,
    titre: o.titre,
    note: o.note,
    medecinId: o.medecin_id,
    medecinNom: o.medecin_nom,
  }));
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
  const traitements = await lireTraitementsLocal(patientId);
  const maintenant = new Date();
  const debut = new Date();
  debut.setHours(0, 0, 0, 0);
  debut.setDate(debut.getDate() - jours + 1);
  const { prises } = await lirePrisesLocal(patientId, debut, maintenant);

  const n: Record<StatutPrise, number> = { PRIS: 0, OUBLIE: 0, REPORTE: 0, EN_ATTENTE: 0 };
  for (let i = 0; i < jours; i++) {
    const jour = new Date(debut);
    jour.setDate(jour.getDate() + i);
    for (const dose of dosesDuJour(traitements, jour)) {
      if (dose.date > maintenant) continue;
      const p = prises.find(
        (x) => x.traitementId === dose.traitementId && new Date(x.datePrevue).getTime() === dose.date.getTime(),
      );
      const retard = maintenant.getTime() - dose.date.getTime();
      const statut =
        p && p.statut !== 'EN_ATTENTE' ? p.statut
        : retard >= DELAI_GRACE_MIN * 60000 ? 'OUBLIE' : 'EN_ATTENTE';
      n[statut] += 1;
    }
  }
  const prevues = n.PRIS + n.OUBLIE + n.REPORTE + n.EN_ATTENTE;
  return {
    jours,
    prevues,
    pris: n.PRIS,
    oublie: n.OUBLIE,
    reporte: n.REPORTE,
    enAttente: n.EN_ATTENTE,
    tauxObservance: prevues ? Math.round((n.PRIS / prevues) * 100) : null,
  };
}
export async function lireBilanLocal(patientId: string, debut: Date, fin: Date): Promise<PriseBilan[]> {
  const db = await openDb();
  const rows = await db.getAllAsync<{ date_prevue: string; statut: StatutPrise; nom_commercial: string }>(
    `SELECT p.date_prevue, p.statut, m.nom_commercial FROM prise p
       JOIN traitement t ON t.id = p.traitement_id
       JOIN medicament m ON m.id = t.medicament_id
      WHERE t.patient_id = ? AND p.date_prevue >= ? AND p.date_prevue < ?
      ORDER BY p.date_prevue`,
    [patientId, debut.toISOString(), fin.toISOString()],
  );
  return rows.map((r) => ({ datePrevue: r.date_prevue, statut: r.statut, nom: r.nom_commercial }));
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
export const creerNoteAvecRepli = (b: Parameters<typeof creerNote>[0]) =>
  avecRepli(() => creerNote(b), () => creerNoteLocale(b));
export const cocherNoteAvecRepli = (id: string, fait: boolean) =>
  avecRepli(() => cocherNote(id, fait), () => cocherNoteLocale(id, fait));
export const supprimerNoteAvecRepli = (id: string) =>
  avecRepli(() => supprimerNote(id), () => supprimerNoteLocale(id));
async function idCourant(): Promise<string> {
  const p = await getSelectedPatient();
  if (!p) throw new Error('Aucun patient sélectionné');
  return p.id;
}

async function lirePatientsSuivisLocal(): Promise<Patient[]> {
  const session = await getSession();
  if (!session) throw new Error('Aucune session');
  const db = await openDb();
  const rows = await db.getAllAsync<Patient>(
    `SELECT p.id, p.nom, p.prenom, a.lien FROM accompagnement a
       JOIN patient p ON p.id = a.patient_id
      WHERE a.utilisateur_id = ? ORDER BY p.prenom, p.nom`,
    [session.userId],
  );
  // Rien de synchronisé : on garde le message « serveur injoignable » plutôt qu'une liste vide
  if (!rows.length) throw new ApiError('Pas de connexion Internet. Vérifiez votre Wi-Fi ou vos données mobiles, puis réessayez.', 0, 'RESEAU');
  return rows;
}

export const getPatientsSuivisAvecRepli = () =>
  avecRepli(getPatientsSuivis, lirePatientsSuivisLocal);

export async function listerNotesAvecRepli(): Promise<NoteApi[]> {
  const id = await idCourant();
  return avecRepli(() => listerNotes(id), () => lireNotesLocal(id));
}

export async function listerRendezVousAvecRepli(): Promise<RendezVousApi[]> {
  const id = await idCourant();
  return avecRepli(() => listerRendezVous(id), () => lireRendezVousLocal(id));
}

export async function prochainRendezVousAvecRepli(): Promise<RendezVousApi | null> {
  const id = await idCourant();
  return avecRepli(
    () => prochainRendezVous(id),
    async () => {
      const maintenant = Date.now();
      const tous = await lireRendezVousLocal(id); // déjà triés par date
      return tous.find((r) => new Date(r.dateRdv).getTime() > maintenant) ?? null;
    },
  );
}

async function lireMedecinsLocal(patientId: string): Promise<Medecin[]> {
  const db = await openDb();
  return db.getAllAsync<Medecin>(
    'SELECT id, nom, specialite FROM medecin WHERE patient_id = ? ORDER BY nom',
    [patientId],
  );
}

export async function listerMedecinsAvecRepli(): Promise<Medecin[]> {
  const id = await idCourant();
  return avecRepli(() => listerMedecins(), () => lireMedecinsLocal(id));
}

const LIBELLES_RAPPEL = { MEME_JOUR: 'Le jour même', '1J': 'La veille', '2J': '2 jours avant' } as const;

export async function creerRendezVousLocal(
  b: Parameters<typeof creerRendezVous>[0],
): Promise<RendezVousApi> {
  const session = await getSession();
  if (!session) throw new Error('Aucune session');
  const patientId = b.patientId ?? (await idCourant());
  const db = await openDb();
  const id = newId();
  const nom = b.medecin.trim();
  const medecinId = `doc:${patientId}:${nom.toLowerCase()}`; // même convention que recopierPatient
  const rappel = b.rappelJour && b.rappelHeure ? `${LIBELLES_RAPPEL[b.rappelJour]} à ${b.rappelHeure}` : null;

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO medecin (id, patient_id, nom, specialite) VALUES (?,?,?,?)
       ON CONFLICT(id) DO NOTHING`,
      [medecinId, patientId, nom, b.specialite ?? null],
    );
    await db.runAsync(
      `INSERT INTO rendez_vous
         (id, patient_id, medecin_id, date_rdv, lieu, rappel, rappel_jour, rappel_heure, rappel_le)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [id, patientId, medecinId, b.dateRdv, b.lieu ?? null, rappel,
       b.rappelJour ?? null, b.rappelHeure ?? null, b.rappelLe ?? null],
    );
    await empiler(db, session.userId, 'rendez_vous', id, 'CREATE');
  });
  void pousserEnAttente();
  return {
    id, patientId, dateRdv: b.dateRdv, medecin: nom, specialite: b.specialite ?? null,
    rappel, rappelJour: b.rappelJour ?? null, rappelHeure: b.rappelHeure ?? null,
    rappelLe: b.rappelLe ?? null, lieu: b.lieu ?? null,
  };
}

export const creerRendezVousAvecRepli = (b: Parameters<typeof creerRendezVous>[0]) =>
  avecRepli(() => creerRendezVous(b), () => creerRendezVousLocal(b));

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
type OperationType = 'CREATE' | 'UPDATE' | 'DELETE';

/** Ajoute une opération à la file en la fusionnant avec celles déjà en attente pour la même ligne. */
async function empiler(db: SQLiteDatabase, userId: string, entite: string, id: string, operation: OperationType) {
  const enAttente = await db.getAllAsync<{ operation: string }>(
    "SELECT operation FROM operation_sync WHERE entite = ? AND entite_id = ? AND etat = 'EN_ATTENTE'",
    [entite, id],
  );
  if (operation === 'UPDATE' && enAttente.length) return; // l'état local sera lu au moment de l'envoi
  if (operation === 'DELETE') {
    await db.runAsync(
      "DELETE FROM operation_sync WHERE entite = ? AND entite_id = ? AND etat <> 'ENVOYE'",
      [entite, id],
    );
    if (enAttente.some((o) => o.operation === 'CREATE')) return; // jamais arrivée au serveur : rien à supprimer
  }
  await db.runAsync(
    `INSERT INTO operation_sync (id, utilisateur_id, entite, entite_id, operation, etat)
     VALUES (?,?,?,?,?,'EN_ATTENTE')`,
    [newId(), userId, entite, id, operation],
  );
}

export async function creerNoteLocale(b: {
  type: 'QUESTION' | 'MEMO';
  contenu: string;
  rendezVousId?: string;
  patientId?: string;
}): Promise<NoteApi> {
  const session = await getSession();
  if (!session) throw new Error('Aucune session');
  const patientId = b.patientId ?? (await getSelectedPatient())?.id;
  if (!patientId) throw new Error('Aucun patient sélectionné');
  const db = await openDb();
  const id = newId();
  const dateCreation = new Date().toISOString();
  const rdv = b.rendezVousId
    ? await db.getFirstAsync<{ id: string }>('SELECT id FROM rendez_vous WHERE id = ?', [b.rendezVousId])
    : null;
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO note (id, patient_id, rendez_vous_id, type, contenu, fait, date_creation)
       VALUES (?,?,?,?,?,0,?)`,
      [id, patientId, rdv?.id ?? null, b.type, b.contenu, dateCreation],
    );
    await empiler(db, session.userId, 'note', id, 'CREATE');
  });
  void pousserEnAttente();
  return { id, patientId, rendezVousId: rdv?.id ?? null, type: b.type, contenu: b.contenu, fait: false, dateCreation };
}

export async function cocherNoteLocale(id: string, fait: boolean): Promise<NoteApi> {
  const session = await getSession();
  if (!session) throw new Error('Aucune session');
  const db = await openDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync('UPDATE note SET fait = ? WHERE id = ?', [fait ? 1 : 0, id]);
    await empiler(db, session.userId, 'note', id, 'UPDATE');
  });
  void pousserEnAttente();
  const n = (await db.getFirstAsync<any>('SELECT * FROM note WHERE id = ?', [id]))!;
  return {
    id: n.id, patientId: n.patient_id, rendezVousId: n.rendez_vous_id, type: n.type,
    contenu: n.contenu, fait: n.fait === 1, dateCreation: n.date_creation,
  };
}

export async function supprimerNoteLocale(id: string): Promise<void> {
  const session = await getSession();
  if (!session) throw new Error('Aucune session');
  const db = await openDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM note WHERE id = ?', [id]);
    await empiler(db, session.userId, 'note', id, 'DELETE');
  });
  void pousserEnAttente();
}
export async function modifierTraitementLocal(id: string, b: Record<string, any>): Promise<void> {
  const session = await getSession();
  if (!session) throw new Error('Aucune session');
  const db = await openDb();
  const actuel = await db.getFirstAsync<any>('SELECT * FROM traitement WHERE id = ?', [id]);
  if (!actuel) throw new Error('Traitement introuvable');

  // mêmes règles que PATCH /traitements/:id : champ absent = inchangé, texte vide = NULL
  const texte = (v: unknown, ancien: string | null) =>
    v === undefined ? ancien : String(v ?? '').trim() || null;
  const stock =
    b.stockRestant === undefined ? actuel.stock_restant
    : b.stockRestant === null || b.stockRestant === '' ? null
    : Number(b.stockRestant);
  const dateDebut = b.dateDebut !== undefined ? String(b.dateDebut).slice(0, 10) : actuel.date_debut;

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `UPDATE traitement SET dosage = ?, frequence = ?, duree_jours = ?, date_debut = ?,
              instruction = ?, quantite_par_prise = ?, stock_restant = ? WHERE id = ?`,
      [
        texte(b.dosage, actuel.dosage),
        texte(b.frequence, actuel.frequence),
        b.dureeJours !== undefined ? Number(b.dureeJours) : actuel.duree_jours,
        dateDebut,
        texte(b.instructions, actuel.instruction),
        b.quantite !== undefined ? Number(b.quantite) : actuel.quantite_par_prise,
        stock,
        id,
      ],
    );
    if (Array.isArray(b.rappels)) {
      await db.runAsync('DELETE FROM rappel WHERE traitement_id = ?', [id]);
      for (const r of b.rappels) {
        await db.runAsync('INSERT INTO rappel (id, traitement_id, moment, heure) VALUES (?,?,?,?)', [
          newId(), id, r.moment, r.heure,
        ]);
      }
    }
    await empiler(db, session.userId, 'traitement', id, 'UPDATE');
  });
  void pousserEnAttente();
}

export async function supprimerTraitementLocal(id: string): Promise<void> {
  const session = await getSession();
  if (!session) throw new Error('Aucune session');
  const db = await openDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM traitement WHERE id = ?', [id]); // cascade : rappels et prises
    await empiler(db, session.userId, 'traitement', id, 'DELETE');
  });
  void pousserEnAttente();
}

export async function creerTraitementLocal(b: Record<string, any>): Promise<void> {
  const session = await getSession();
  if (!session) throw new Error('Aucune session');
  const db = await openDb();
  const medId = `med:${b.id}`;

  await db.withTransactionAsync(async () => {
    const ordo = b.ordonnanceId
      ? await db.getFirstAsync<{ id: string }>('SELECT id FROM ordonnance WHERE id = ?', [b.ordonnanceId])
      : null;
    await db.runAsync(
      'INSERT INTO medicament (id, nom_commercial, dci, dosage, forme) VALUES (?,?,?,?,?)',
      [medId, b.nom, b.dci ?? null, b.dosage ?? null, b.forme ?? null],
    );
    await db.runAsync(
      `INSERT INTO traitement
         (id, patient_id, ordonnance_id, medicament_id, source, dosage, frequence,
          duree_jours, date_debut, instruction, quantite_par_prise, stock_restant)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        b.id, b.patientId, ordo?.id ?? null, medId, b.source, b.dosage ?? null, b.frequence ?? null,
        b.dureeJours, b.dateDebut, b.instructions || null, b.quantite, b.stockRestant ?? null,
      ],
    );
    for (const r of b.rappels) {
      await db.runAsync('INSERT INTO rappel (id, traitement_id, moment, heure) VALUES (?,?,?,?)', [
        newId(), b.id, r.moment, r.heure,
      ]);
    }
    await empiler(db, session.userId, 'traitement', b.id, 'CREATE');
  });

  // Rappels hors ligne (patient uniquement : chez l'aidant, ça effacerait les autres rappels)
  if (session.role === 'PATIENT') void planifierRappels(await lireTraitementsLocal(b.patientId));
  void pousserEnAttente();
}

export async function creerTraitementAvecRepli(b: Record<string, any>): Promise<void> {
  const complet = { ...b, id: newId(), patientId: b.patientId ?? (await idCourant()) };
    if (b.ordonnanceId && (await idsEnAttente(await openDb(), 'ordonnance')).includes(b.ordonnanceId))
    return creerTraitementLocal(complet);
  await avecRepli<unknown>(() => creerTraitement(complet), () => creerTraitementLocal(complet));
}

// Pas encore envoyé au serveur : modifier/supprimer doit rester local (sinon 404)
async function creationEnAttente(id: string): Promise<boolean> {
  const db = await openDb();
  return !!(await db.getFirstAsync(
    `SELECT 1 FROM operation_sync WHERE entite = 'traitement' AND entite_id = ?
       AND operation = 'CREATE' AND etat <> 'ENVOYE'`,
    [id],
  ));
}

export const modifierTraitementAvecRepli = async (id: string, b: Record<string, any>) =>
  (await creationEnAttente(id))
    ? modifierTraitementLocal(id, b)
    : avecRepli(() => modifierTraitement(id, b), () => modifierTraitementLocal(id, b));

export const supprimerTraitementAvecRepli = async (id: string) =>
  (await creationEnAttente(id))
    ? supprimerTraitementLocal(id)
    : avecRepli(() => supprimerTraitement(id), () => supprimerTraitementLocal(id));

let pushEnCours = false;

/** Envoie au serveur les opérations EN_ATTENTE, dans l'ordre. S'arrête au premier échec réseau. */
type OpEnFile = { id: string; entite: string; entite_id: string; operation: OperationType };

/** Envoie UNE opération. Lève ApiError en cas d'échec (le tri réseau / refus se fait dans l'appelant). */
async function envoyer(db: SQLiteDatabase, op: OpEnFile): Promise<void> {
  if (op.entite === 'prise') {
    const p = await db.getFirstAsync<{
      traitement_id: string; date_prevue: string; statut: StatutPrise;
      date_confirmation: string | null; reporte_jusqua: string | null;
    }>('SELECT * FROM prise WHERE id = ?', [op.entite_id]);
    if (!p) return; // supprimée entre-temps : rien à envoyer
    await enregistrerPrise({
      traitementId: p.traitement_id,
      datePrevue: p.date_prevue,
      statut: p.statut,
      confirmeLe: p.date_confirmation ?? undefined,
      reporteJusqua: p.reporte_jusqua ?? undefined,
    });
    return;
  }

  if (op.entite === 'note') {
    if (op.operation === 'DELETE') {
      try {
        await supprimerNote(op.entite_id);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 404)) throw e; // 404 = déjà supprimée
      }
      return;
    }
    const n = await db.getFirstAsync<any>('SELECT * FROM note WHERE id = ?', [op.entite_id]);
    if (!n) return;
    if (op.operation === 'CREATE') {
           
      await creerNote({
        id: n.id, patientId: n.patient_id, type: n.type, contenu: n.contenu,
        rendezVousId: n.rendez_vous_id ?? undefined,
      });
      if (n.fait === 1) await cocherNote(n.id, true);
    } else {
      await cocherNote(n.id, n.fait === 1);
    }
    return;
  }
    if (op.entite === 'traitement') {
    if (op.operation === 'DELETE') {
      try {
        await supprimerTraitement(op.entite_id);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 404)) throw e; // 404 = déjà supprimé
      }
      return;
    }
    const t = await db.getFirstAsync<any>('SELECT * FROM traitement WHERE id = ?', [op.entite_id]);
    if (!t) return;
    const rappels = await db.getAllAsync<{ moment: string; heure: string }>(
      'SELECT moment, heure FROM rappel WHERE traitement_id = ? ORDER BY heure',
      [t.id],
    );
      const champs = {
      dosage: t.dosage,
      frequence: t.frequence,
      dureeJours: t.duree_jours,
      dateDebut: t.date_debut,
      instructions: t.instruction,
      quantite: t.quantite_par_prise,
      stockRestant: t.stock_restant,
      rappels,
    };
    if (op.operation === 'CREATE') {
      if (t.ordonnance_id && (await idsEnAttente(db, 'ordonnance')).includes(t.ordonnance_id))
    throw new ApiError('Ordonnance pas encore envoyée', 400);
      const m = await db.getFirstAsync<any>('SELECT * FROM medicament WHERE id = ?', [t.medicament_id]);
      await creerTraitement({
        ...champs,
        id: t.id,
        patientId: t.patient_id,
        ordonnanceId: t.ordonnance_id ?? undefined,
        source: t.source,
        nom: m.nom_commercial,
        dci: m.dci ?? undefined,
        forme: m.forme ?? undefined,
      });
    } else {
      await modifierTraitement(t.id, champs);
    }
    return;
  }
    if (op.entite === 'rendez_vous') {
    const r = await db.getFirstAsync<any>(
      `SELECT r.*, m.nom, m.specialite FROM rendez_vous r
         LEFT JOIN medecin m ON m.id = r.medecin_id WHERE r.id = ?`,
      [op.entite_id],
    );
    if (!r) return;
    await creerRendezVous({
      id: r.id, patientId: r.patient_id, dateRdv: r.date_rdv, medecin: r.nom,
      specialite: r.specialite ?? undefined, lieu: r.lieu ?? undefined,
      rappelJour: r.rappel_jour ?? undefined, rappelHeure: r.rappel_heure ?? undefined,
      rappelLe: r.rappel_le ?? undefined,
    });
    return;
  }
    if (op.entite === 'medical' || op.entite === 'medecin') {
    const [, pid, ...reste] = op.entite === 'medecin' ? op.entite_id.split(':') : ['', op.entite_id];
    const apiId = (await getSession())?.role === 'AIDANT' ? pid : undefined;

    if (op.entite === 'medical') {
      const local = await lireMedicalLocal(pid);
      await saveMedical(
        {
          maladies_chroniques: local.maladies_chroniques,
          allergies: local.allergies,
          habitudes: local.habitudes,
        },
        apiId,
      );
      return;
    }

    const nom = reste.join(':');
    const existants = (await getMedical(apiId)).medecins.filter((d) => d.nom.toLowerCase() === nom);
    if (op.operation === 'DELETE') {
      for (const d of existants) await removeMedecin(d.id, apiId);
    } else if (!existants.length) {
      const d = await db.getFirstAsync<Medecin>('SELECT * FROM medecin WHERE id = ?', [op.entite_id]);
      if (d) await addMedecin(d.nom, d.specialite ?? '', apiId);
    }
    return;
  }
    if (op.entite === 'ordonnance') {
    const o = await db.getFirstAsync<any>(
      `SELECT o.*, m.nom AS medecin_nom FROM ordonnance o
         LEFT JOIN medecin m ON m.id = o.medecin_id WHERE o.id = ?`,
      [op.entite_id],
    );
    if (!o) return;
    const imageBase64 = await lirePhotoEnAttente(o.id);
    if (!imageBase64 || !o.medecin_nom) throw new ApiError('Ordonnance incomplète', 400);
    const apiId = (await getSession())?.role === 'AIDANT' ? o.patient_id : undefined;
    const med =
      (await getMedical(apiId)).medecins.find((d) => d.nom.toLowerCase() === o.medecin_nom.toLowerCase())
      ?? (await addMedecin(o.medecin_nom, '', apiId));
    await creerOrdonnance({
      id: o.id, patientId: o.patient_id, imageBase64, medecinId: med.id,
      dateEmission: o.date_emission, dateExpiration: o.date_expiration,
      titre: o.titre ?? '', note: o.note ?? '',
    });
    await supprimerPhotoEnAttente(o.id);
    return;
  }
  if (op.entite === 'message') {
    const msg = await db.getFirstAsync<{ contenu: string }>(
      'SELECT contenu FROM message_aidant WHERE id = ?',
      [op.entite_id],
    );
    if (msg) await posterMessageAidant(op.entite_id, msg.contenu);
    return;
  }
  throw new ApiError('Entité non gérée', 400); // → marquée ERREUR par l'appelant
}

/** Envoie au serveur les opérations EN_ATTENTE, dans l'ordre. S'arrête au premier échec réseau. */
export async function pousserEnAttente(): Promise<void> {
  if (pushEnCours) return;
  pushEnCours = true;
  try {
    const db = await openDb();
    const ops = await db.getAllAsync<OpEnFile>(
      "SELECT id, entite, entite_id, operation FROM operation_sync WHERE etat = 'EN_ATTENTE' ORDER BY rowid",
    );
    for (const op of ops) {
      const marquer = (etat: 'ENVOYE' | 'ERREUR') =>
        db.runAsync('UPDATE operation_sync SET etat = ? WHERE id = ?', [etat, op.id]);
      try {
         console.log('PUSH', op.entite, op.operation, op.entite_id);
        await envoyer(db, op);
        console.log('PUSH OK', op.entite_id);
        await marquer('ENVOYE');
      } catch (e) {
        console.log('PUSH ECHEC', String(e), e instanceof ApiError ? e.status : '');
        if (e instanceof ApiError && e.status === 0) break; // hors ligne : on réessaiera
        if (e instanceof ApiError && [401, 408, 429].includes(e.status)) break; // session expirée / temporaire : on réessaiera
        if (e instanceof ApiError && e.status >= 400 && e.status < 500) {
          await marquer('ERREUR'); // refus définitif (supprimé, droits, id déjà pris…)
          continue;
        }
        break; // erreur serveur 5xx : on réessaiera plus tard
      }
    }
    await db.runAsync("DELETE FROM operation_sync WHERE etat = 'ENVOYE'");
  } finally {
    pushEnCours = false;
    notifierSync();
  }
}
// ---------------------------------------------------------------------
//  3 bis. Opérations en ERREUR : lister, réessayer, abandonner
// ---------------------------------------------------------------------

const ecouteursSync = new Set<() => void>();

/** Appelle cb à chaque changement de la file (envoi, abandon…). Renvoie la fonction de désabonnement. */
export function surChangementSync(cb: () => void): () => void {
  ecouteursSync.add(cb);
  return () => {
    ecouteursSync.delete(cb);
  };
}
function notifierSync() {
  ecouteursSync.forEach((cb) => cb());
}

export type OperationErreur = { id: string; libelle: string };

/** Phrase lisible pour une opération (la ligne locale peut avoir disparu : on s'adapte). */
async function decrire(db: SQLiteDatabase, op: OpEnFile): Promise<string> {
  
  const verbe =
    op.operation === 'CREATE' ? 'Création' : op.operation === 'DELETE' ? 'Suppression' : 'Modification';
      if (op.entite === 'ordonnance') return `${verbe} d'une ordonnance`;
  if (op.entite === 'message') return "Message à l'aidant";

  if (op.entite === 'note') {
    const n = await db.getFirstAsync<{ contenu: string }>(
      'SELECT contenu FROM note WHERE id = ?',
      [op.entite_id],
    );
    return n ? `${verbe} d'une note : « ${n.contenu.slice(0, 40)} »` : `${verbe} d'une note`;
  }
  if (op.entite === 'rendez_vous') {
    const r = await db.getFirstAsync<{ date_rdv: string; nom: string | null }>(
      `SELECT r.date_rdv, m.nom FROM rendez_vous r
         LEFT JOIN medecin m ON m.id = r.medecin_id WHERE r.id = ?`,
      [op.entite_id],
    );
    return r
      ? `${verbe} du rendez-vous du ${formatShortDate(new Date(r.date_rdv))}${r.nom ? ` chez ${r.nom}` : ''}`
      : `${verbe} d'un rendez-vous`;
  }
  if (op.entite === 'prise') {
    const p = await db.getFirstAsync<{ date_prevue: string; nom_commercial: string }>(
      `SELECT p.date_prevue, m.nom_commercial FROM prise p
         JOIN traitement t ON t.id = p.traitement_id
         JOIN medicament m ON m.id = t.medicament_id WHERE p.id = ?`,
      [op.entite_id],
    );
    
    return p
      ? `Prise de ${p.nom_commercial} du ${formatShortDate(new Date(p.date_prevue))}`
      : 'Une prise de médicament';
  }
    if (op.entite === 'traitement') {
    const t = await db.getFirstAsync<{ nom_commercial: string }>(
      `SELECT m.nom_commercial FROM traitement t
         JOIN medicament m ON m.id = t.medicament_id WHERE t.id = ?`,
      [op.entite_id],
    );
    return t ? `${verbe} du traitement ${t.nom_commercial}` : `${verbe} d'un traitement`;
  }
    if (op.entite === 'medical') return 'Modification du profil médical';
  if (op.entite === 'medecin') return `${verbe} du médecin ${op.entite_id.split(':').slice(2).join(':')}`;
  return `${verbe} (${op.entite})`;
}

export async function listerOperationsErreur(): Promise<OperationErreur[]> {
  const db = await openDb();
  const ops = await db.getAllAsync<OpEnFile>(
    "SELECT id, entite, entite_id, operation FROM operation_sync WHERE etat = 'ERREUR' ORDER BY rowid",
  );
  const out: OperationErreur[] = [];
  for (const op of ops) out.push({ id: op.id, libelle: await decrire(db, op) });
  return out;
}

/** Remet toutes les opérations en ERREUR dans la file et tente l'envoi tout de suite. */
export async function reessayerErreurs(): Promise<void> {
  const db = await openDb();
  await db.runAsync("UPDATE operation_sync SET etat = 'EN_ATTENTE' WHERE etat = 'ERREUR'");
  notifierSync();
  await pousserEnAttente();
}

/**
 * Abandonne une opération refusée par le serveur.
 *  - CREATE : la ligne n'a jamais existé côté serveur -> on la supprime aussi en local.
 *  - UPDATE / DELETE : on retire juste l'opération ; syncAll() recopie l'état du serveur.
 */
export async function abandonnerOperation(opId: string): Promise<void> {
  const db = await openDb();
  const op = await db.getFirstAsync<OpEnFile>(
    "SELECT id, entite, entite_id, operation FROM operation_sync WHERE id = ? AND etat = 'ERREUR'",
    [opId],
  );
  if (!op) return;
  const tables: Record<string, string> = { note: 'note', rendez_vous: 'rendez_vous', prise: 'prise',traitement: 'traitement',medecin: 'medecin',ordonnance: 'ordonnance', message: 'message_aidant'};
  await db.withTransactionAsync(async () => {
    if (op.operation === 'CREATE' && tables[op.entite]) {
      await db.runAsync(`DELETE FROM ${tables[op.entite]} WHERE id = ?`, [op.entite_id]);
    }
    await db.runAsync('DELETE FROM operation_sync WHERE id = ?', [op.id]);
  });
  notifierSync();
  void syncAll(); // recopie l'état du serveur (restaure la note cochée, le rdv supprimé…)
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
    await db.runAsync('DELETE FROM message_aidant');
    await db.runAsync('DELETE FROM utilisateur'); // cascade : paramètres, rôles, accompagnement, profil patient
    await db.runAsync('DELETE FROM patient');     // cascade : traitements, rappels, prises, rdv, notes, médecins
    await db.runAsync('DELETE FROM medicament');
  });
  await viderRapports();
  await viderPhotos();
}
/** Tente un dernier envoi, puis compte ce qui serait perdu (en attente ou en erreur). */
export async function compterNonEnvoyees(): Promise<number> {
  await pousserEnAttente().catch(() => {});
  const db = await openDb();
  const r = await db.getFirstAsync<{ n: number }>(
    "SELECT count(*) AS n FROM operation_sync WHERE etat IN ('EN_ATTENTE','ERREUR')",
  );
  return r?.n ?? 0;
}
async function recopierMedical(db: SQLiteDatabase, id: string, m: MedicalProfile) {
  const ops = await db.getAllAsync<{ entite: string; entite_id: string; operation: string }>(
    "SELECT entite, entite_id, operation FROM operation_sync WHERE etat <> 'ENVOYE' AND entite IN ('medical','medecin')",
  );
  const profilBloque = ops.some((o) => o.entite === 'medical' && o.entite_id === id);
  const supprimes = new Set(ops.filter((o) => o.operation === 'DELETE').map((o) => o.entite_id));

  if (!profilBloque) {
    await db.runAsync(
      'UPDATE patient SET nom = ?, prenom = ?, maladies_chroniques = ?, allergies = ? WHERE id = ?',
      [m.person.nom ?? '', m.person.prenom ?? '', m.maladies_chroniques, m.allergies, id],
    );
    const h = m.habitudes;
    await db.runAsync(
      `INSERT OR REPLACE INTO habitudes_repas (patient_id, reveil, petit_dejeuner, dejeuner, diner, coucher)
       VALUES (?,?,?,?,?,?)`,
      [id, h.reveil, h.petit_dejeuner, h.dejeuner, h.diner, h.coucher],
    );
  }

  // médecins à garder : ceux du serveur + ajouts et rendez-vous pas encore envoyés
  const garder = new Set(ops.filter((o) => o.entite === 'medecin').map((o) => o.entite_id));
  const rdv = await db.getAllAsync<{ id: string }>(
    `SELECT r.medecin_id AS id FROM rendez_vous r
       JOIN operation_sync o ON o.entite = 'rendez_vous' AND o.entite_id = r.id
      WHERE o.etat <> 'ENVOYE'`,
  );
  rdv.forEach((r) => garder.add(r.id));
    const ordos = await db.getAllAsync<{ id: string }>(
    `SELECT o.medecin_id AS id FROM ordonnance o
       JOIN operation_sync s ON s.entite = 'ordonnance' AND s.entite_id = o.id
      WHERE s.etat <> 'ENVOYE'`,
  );
  ordos.forEach((r) => garder.add(r.id));

  for (const d of m.medecins) {
    const local = `doc:${id}:${d.nom.toLowerCase()}`;
    garder.add(local);
    await db.runAsync(
      `INSERT INTO medecin (id, patient_id, nom, specialite) VALUES (?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET specialite = excluded.specialite`,
      [local, id, d.nom, d.specialite],
    );
  }

  const locaux = await db.getAllAsync<{ id: string }>('SELECT id FROM medecin WHERE patient_id = ?', [id]);
  for (const l of locaux) {
    if (supprimes.has(l.id) || !garder.has(l.id)) {
      await db.runAsync('DELETE FROM medecin WHERE id = ?', [l.id]);
    }
  }
}

async function lireMedicalLocal(id: string): Promise<MedicalProfile> {
  const db = await openDb();
  const p = await db.getFirstAsync<any>('SELECT * FROM patient WHERE id = ?', [id]);
  if (!p) throw new Error('Connectez-vous à Internet une première fois pour charger votre profil.');
  const h = await db.getFirstAsync<any>('SELECT * FROM habitudes_repas WHERE patient_id = ?', [id]);
  return {
    person: { prenom: p.prenom, nom: p.nom },
    maladies_chroniques: p.maladies_chroniques,
    allergies: p.allergies,
    habitudes: {
      reveil: h?.reveil ?? null,
      petit_dejeuner: h?.petit_dejeuner ?? null,
      dejeuner: h?.dejeuner ?? null,
      diner: h?.diner ?? null,
      coucher: h?.coucher ?? null,
    },
    medecins: await lireMedecinsLocal(id),
  };
}

// Aidant : la personne demandée ou sélectionnée. Patient : toujours son propre profil.
async function cible(personId?: string) {
  const session = await getSession();
  if (!session) throw new Error('Aucune session');
  const aidant = session.role === 'AIDANT';
  const id = aidant && personId ? personId : await idCourant();
  return { userId: session.userId, id, apiId: aidant ? id : undefined };
}

async function medicalEnAttente(id: string): Promise<boolean> {
  const db = await openDb();
  return !!(await db.getFirstAsync(
    `SELECT 1 FROM operation_sync WHERE etat = 'EN_ATTENTE'
       AND ((entite = 'medical' AND entite_id = ?) OR (entite = 'medecin' AND entite_id LIKE ?))`,
    [id, `doc:${id}:%`],
  ));
}

export async function getMedicalAvecRepli(personId?: string): Promise<MedicalProfile> {
  const c = await cible(personId);
  if (await medicalEnAttente(c.id)) return lireMedicalLocal(c.id);
  return avecRepli(() => getMedical(c.apiId), () => lireMedicalLocal(c.id));
}

async function enregistrerMedicalLocal(userId: string, id: string, b: MedicalUpdate) {
  const db = await openDb();
  const h = b.habitudes;
  await db.withTransactionAsync(async () => {
    await db.runAsync('UPDATE patient SET maladies_chroniques = ?, allergies = ? WHERE id = ?', [
      b.maladies_chroniques, b.allergies, id,
    ]);
    await db.runAsync(
      `INSERT OR REPLACE INTO habitudes_repas (patient_id, reveil, petit_dejeuner, dejeuner, diner, coucher)
       VALUES (?,?,?,?,?,?)`,
      [id, h.reveil, h.petit_dejeuner, h.dejeuner, h.diner, h.coucher],
    );
    await empiler(db, userId, 'medical', id, 'UPDATE');
  });
  void pousserEnAttente();
}

export async function saveMedicalAvecRepli(b: MedicalUpdate, personId?: string): Promise<void> {
  const c = await cible(personId);
  const local = () => enregistrerMedicalLocal(c.userId, c.id, b);
  if (await medicalEnAttente(c.id)) return local();
  return avecRepli(() => saveMedical(b, c.apiId), local);
}

async function ajouterMedecinLocal(userId: string, patientId: string, nom: string, specialite: string): Promise<Medecin> {
  const db = await openDb();
  const id = `doc:${patientId}:${nom.toLowerCase()}`;
  await db.withTransactionAsync(async () => {
    await db.runAsync("DELETE FROM operation_sync WHERE entite = 'medecin' AND entite_id = ?", [id]);
    await db.runAsync(
      `INSERT INTO medecin (id, patient_id, nom, specialite) VALUES (?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET specialite = excluded.specialite`,
      [id, patientId, nom, specialite || null],
    );
    await empiler(db, userId, 'medecin', id, 'CREATE');
  });
  void pousserEnAttente();
  return { id, nom, specialite: specialite || null };
}

export async function addMedecinAvecRepli(nom: string, specialite: string, personId?: string): Promise<Medecin> {
  const c = await cible(personId);
  return avecRepli(
    () => addMedecin(nom, specialite, c.apiId),
    () => ajouterMedecinLocal(c.userId, c.id, nom, specialite),
  );
}

export async function removeMedecinAvecRepli(d: Medecin, personId?: string): Promise<void> {
  const c = await cible(personId);
  const local = async () => {
    const id = `doc:${c.id}:${d.nom.toLowerCase()}`;
    const db = await openDb();
    await db.withTransactionAsync(async () => {
      await db.runAsync('DELETE FROM medecin WHERE id = ?', [id]);
      await empiler(db, c.userId, 'medecin', id, 'DELETE');
    });
    void pousserEnAttente();
  };
  // id « doc:… » = liste lue hors ligne : le serveur ne le connaît pas
  if (d.id.startsWith('doc:') || (await medicalEnAttente(c.id))) return local();
  return avecRepli(() => removeMedecin(d.id, c.apiId), local);
}
export async function creerOrdonnanceAvecRepli(b: {
  uri: string; imageBase64: string; medecinId: string; medecinNom: string;
  dateEmission: string; dateExpiration: string; titre: string; note: string;
}): Promise<OrdonnanceApi> {
  const session = await getSession();
  if (!session) throw new Error('Aucune session');
  const patientId = await idCourant();
  const id = newId();
  const { uri, medecinNom, ...champs } = b;

  const local = async (): Promise<OrdonnanceApi> => {
    await garderPhotoEnAttente(id, uri);
    const db = await openDb();
    const medId = `doc:${patientId}:${medecinNom.toLowerCase()}`;
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        'INSERT INTO medecin (id, patient_id, nom) VALUES (?,?,?) ON CONFLICT(id) DO NOTHING',
        [medId, patientId, medecinNom],
      );
      await db.runAsync(
        `INSERT INTO ordonnance (id, patient_id, titre, note, medecin_id, date_emission, date_expiration)
         VALUES (?,?,?,?,?,?,?)`,
        [id, patientId, b.titre, b.note, medId, b.dateEmission, b.dateExpiration],
      );
      await empiler(db, session.userId, 'ordonnance', id, 'CREATE');
    });
    void pousserEnAttente();
    return {
      id, patientId, dateEmission: b.dateEmission, dateExpiration: b.dateExpiration,
      photoUrl: `/ordonnances/${id}/photo`, titre: b.titre, note: b.note,
      medecinId: medId, medecinNom,
    };
  };

  if (b.medecinId.startsWith('doc:')) return local(); // médecin connu seulement en local
  return avecRepli(() => creerOrdonnance({ ...champs, id, patientId }), local);
}

export async function lireOrdonnancesEnAttente(patientId: string) {
  const ids = new Set(await idsEnAttente(await openDb(), 'ordonnance'));
  return (await lireOrdonnancesLocal(patientId)).filter((o) => ids.has(o.id));
}
export async function envoyerMessageAidant(contenu: string): Promise<'envoye' | 'attente' | 'refuse'> {
  const session = await getSession();
  if (!session) throw new Error('Aucune session');
  const db = await openDb();
  const id = newId();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      'INSERT INTO message_aidant (id, utilisateur_id, contenu) VALUES (?,?,?)',
      [id, session.userId, contenu]);
    await empiler(db, session.userId, 'message', id, 'CREATE');
  });
  await pousserEnAttente();
  const op = await db.getFirstAsync<{ etat: string }>(
    "SELECT etat FROM operation_sync WHERE entite = 'message' AND entite_id = ?", [id]);
  if (!op) return 'envoye';
  return op.etat === 'ERREUR' ? 'refuse' : 'attente';
}

export async function compterMessagesEnAttente(): Promise<number> {
  const db = await openDb();
  const r = await db.getFirstAsync<{ n: number }>(
    "SELECT count(*) AS n FROM operation_sync WHERE entite = 'message' AND etat = 'EN_ATTENTE'");
  return r?.n ?? 0;
}