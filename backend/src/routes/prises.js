const express = require('express');
const pool = require('../db');
const requireAuth = require('../middleware/auth');
const { patientAutorise, traitementAutorise } = require('../lib/acces');

const router = express.Router();
router.use(requireAuth);

const STATUTS = ['EN_ATTENTE', 'PRIS', 'OUBLIE', 'REPORTE'];
const MS_JOUR = 24 * 3600 * 1000;
const PERIODE_MAX_JOURS = 31;
const TOLERANCE_FUTUR_MS = 5 * 60 * 1000; // marge pour une horloge de téléphone un peu en avance
const FUSEAU_RAPPELS = 'Africa/Algiers'; // fuseau des heures de rappel (heures locales)
const DELAI_GRACE_MIN = 120; // une dose non confirmée n'est « oubliée » qu'après 2 h

// Date ISO 8601 complète AVEC fuseau (ex. 2026-12-02T08:00:00+01:00 ou ...Z).
// Une date sans fuseau serait interprétée différemment selon l'appareil
// et créerait des doublons malgré la contrainte UNIQUE (traitement_id, date_prevue).
const ISO_AVEC_FUSEAU = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

const bad = (res, code, error) => res.status(400).json({ code, error });
const refusePatient = (res) =>
  res.status(403).json({ code: 'PATIENT_NON_AUTORISE', error: 'Patient non autorisé' });
const introuvable = (res, code, error) => res.status(404).json({ code, error });
const erreurServeur = (res, e, ctx) => {
  console.error(`${ctx} error:`, e.message);
  res.status(500).json({ code: 'ERREUR_SERVEUR', error: 'Erreur serveur' });
};

function lireDate(valeur) {
  if (typeof valeur !== 'string' || !ISO_AVEC_FUSEAU.test(valeur)) return null;
  const d = new Date(valeur);
  return Number.isNaN(d.getTime()) ? null : d;
}

const sortiePrise = (r) => ({
  id: r.id,
  traitementId: r.traitement_id,
  datePrevue: r.date_prevue,
  statut: r.statut,
  confirmeLe: r.date_confirmation ?? null,
  reporteJusqua: r.reporte_jusqua ?? null,
});

// PUT /prises
// { traitementId, datePrevue (ISO + fuseau), statut: 'PRIS'|'OUBLIE'|'REPORTE'|'EN_ATTENTE',
//   confirmeLe? (ISO, pour PRIS : sinon maintenant), reporteJusqua? (ISO, obligatoire pour REPORTE) }
// Enregistre (ou met à jour) l'état d'une prise. Utilisable par le patient (son espace PATIENT)
// comme par l'aidant (espace AIDANT, pour un patient qu'il suit) : les droits viennent du token.
router.put('/', async (req, res) => {
  const b = req.body ?? {};

  const traitementId = String(b.traitementId ?? '').trim();
  if (!traitementId) return bad(res, 'TRAITEMENT_MANQUANT', 'traitementId requis');

  const datePrevue = lireDate(b.datePrevue);
  if (!datePrevue)
    return bad(res, 'DATE_PREVUE_INVALIDE',
      'datePrevue doit être une date ISO avec fuseau (ex. 2026-12-02T08:00:00Z)');

  if (!STATUTS.includes(b.statut)) return bad(res, 'STATUT_INVALIDE', 'Statut invalide');

  let confirmeLe = null;
  if (b.statut === 'PRIS') {
    const d = b.confirmeLe === undefined ? new Date() : lireDate(b.confirmeLe);
    if (!d) return bad(res, 'CONFIRMATION_INVALIDE', 'confirmeLe doit être une date ISO avec fuseau');
    if (d.getTime() > Date.now() + TOLERANCE_FUTUR_MS)
      return bad(res, 'CONFIRMATION_FUTURE', 'La confirmation ne peut pas être dans le futur');
    confirmeLe = d;
  }

  let reporteJusqua = null;
  if (b.statut === 'REPORTE') {
    const d = lireDate(b.reporteJusqua);
    if (!d)
      return bad(res, 'REPORT_INVALIDE', 'reporteJusqua requis pour un report (date ISO avec fuseau)');
    reporteJusqua = d;
  }

  const client = await pool.connect();
  try {
    const traitement = await traitementAutorise(client, req.userId, traitementId, req.role);
    if (!traitement)
      return introuvable(res, 'TRAITEMENT_INTROUVABLE', 'Traitement introuvable');

    const { rows } = await client.query(
      `INSERT INTO prise (traitement_id, date_prevue, statut, date_confirmation, reporte_jusqua)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (traitement_id, date_prevue) DO UPDATE
          SET statut = EXCLUDED.statut,
              date_confirmation = EXCLUDED.date_confirmation,
              reporte_jusqua = EXCLUDED.reporte_jusqua
       RETURNING *`,
      [
        traitement.id,
        datePrevue.toISOString(),
        b.statut,
        confirmeLe ? confirmeLe.toISOString() : null,
        reporteJusqua ? reporteJusqua.toISOString() : null,
      ],
    );
    res.json({ prise: sortiePrise(rows[0]) });
  } catch (e) {
    if (e.code === '22P02')
      return introuvable(res, 'TRAITEMENT_INTROUVABLE', 'Traitement introuvable');
    erreurServeur(res, e, 'put prise');
  } finally {
    client.release();
  }
});

// GET /prises?patientId=...&from=ISO&to=ISO
// Les prises enregistrées pour ce patient sur la période [from, to[ (31 jours max).
// Le mobile envoie le début et la fin de SA journée locale : le serveur ne devine pas le fuseau.
// Dans l'URL, from/to doivent être encodés (encodeURIComponent) : un « + » de fuseau serait lu comme un espace.
// Avec date.toISOString() (qui se termine par Z) il n'y a rien à craindre.
// derniereConfirmation = dernière prise confirmée (bandeau « Dernière confirmation à 08:04 »).
router.get('/', async (req, res) => {
  const from = lireDate(req.query.from);
  const to = lireDate(req.query.to);
  if (!from || !to)
    return bad(res, 'PERIODE_INVALIDE', 'from et to requis (dates ISO avec fuseau)');
  if (to.getTime() <= from.getTime())
    return bad(res, 'PERIODE_INCOHERENTE', 'to doit être après from');
  if (to.getTime() - from.getTime() > PERIODE_MAX_JOURS * MS_JOUR)
    return bad(res, 'PERIODE_TROP_LONGUE', `La période ne peut pas dépasser ${PERIODE_MAX_JOURS} jours`);

  const client = await pool.connect();
  try {
    const patientId = await patientAutorise(client, req.userId, req.query.patientId, req.role);
    if (!patientId) return refusePatient(res);

    const { rows } = await client.query(
      `SELECT p.id, p.traitement_id, p.date_prevue, p.date_confirmation,
              p.reporte_jusqua, p.statut,
              m.nom_commercial AS nom, COALESCE(t.dosage, m.dosage) AS dosage,
              t.quantite_par_prise
         FROM prise p
         JOIN traitement t ON t.id = p.traitement_id
         JOIN medicament m ON m.id = t.medicament_id
        WHERE t.patient_id = $1 AND p.date_prevue >= $2 AND p.date_prevue < $3
        ORDER BY p.date_prevue, m.nom_commercial`,
      [patientId, from.toISOString(), to.toISOString()],
    );

    const derniere = await client.query(
      `SELECT max(p.date_confirmation) AS derniere
         FROM prise p JOIN traitement t ON t.id = p.traitement_id
        WHERE t.patient_id = $1 AND p.statut = 'PRIS'`,
      [patientId],
    );

    res.json({
      prises: rows.map((r) => ({
        ...sortiePrise(r),
        nom: r.nom,
        dosage: r.dosage,
        quantite: r.quantite_par_prise,
      })),
      derniereConfirmation: derniere.rows[0]?.derniere ?? null,
    });
  } catch (e) {
    if (e.code === '22P02')
      return introuvable(res, 'PATIENT_INTROUVABLE', 'Patient introuvable');
    erreurServeur(res, e, 'list prises');
  } finally {
    client.release();
  }
});

// GET /prises/historique?patientId=...&jours=7   (1 à 90 jours, 7 par défaut)
// Bilan des doses PRÉVUES sur la période, calculées à partir des traitements et de leurs rappels
// (un jour de traitement x un rappel = une dose), puis comparées aux prises enregistrées.
//  - PRIS / OUBLIE : l'état enregistré (téléphone du patient ou de l'aidant).
//  - REPORTE      : report encore en cours.
//  - EN_ATTENTE   : dose récente, pas encore confirmée (délai de grâce).
//  - Dose sans réponse après le délai de grâce : comptée comme OUBLIE.
// tauxObservance = PRIS / (PRIS + OUBLIE), en % (null s'il n'y a rien à comparer).
// Une dose à venir n'est comptée que si quelqu'un a déjà agi dessus (prise, oubli ou report).
// Les heures de rappel sont des heures locales : le calcul se fait dans le fuseau FUSEAU_RAPPELS.
router.get('/historique', async (req, res) => {
  const jours = req.query.jours === undefined ? 7 : Number(req.query.jours);
  if (!Number.isInteger(jours) || jours < 1 || jours > 90)
    return bad(res, 'JOURS_INVALIDE', 'jours doit être un entier entre 1 et 90');

  const client = await pool.connect();
  try {
    const patientId = await patientAutorise(client, req.userId, req.query.patientId, req.role);
    if (!patientId) return refusePatient(res);

    const { rows } = await client.query(
      `WITH doses AS (
         SELECT t.id AS traitement_id,
                ((j::date + r.heure) AT TIME ZONE $3) AS date_prevue
           FROM traitement t
           JOIN rappel r ON r.traitement_id = t.id
          CROSS JOIN LATERAL generate_series(
                  t.date_debut::timestamp,
                  (t.date_debut + (COALESCE(t.duree_jours, 1) - 1))::timestamp,
                  interval '1 day') AS j
          WHERE t.patient_id = $1
            AND (j::date - t.date_debut) % (CASE t.frequence
                  WHEN '1 jour sur 2' THEN 2
                  WHEN 'Chaque semaine' THEN 7
                  ELSE 1
                END) = 0
       )
       SELECT CASE
                WHEN p.statut IN ('PRIS', 'OUBLIE') THEN p.statut::text
                WHEN GREATEST(d.date_prevue, COALESCE(p.reporte_jusqua, d.date_prevue))
                       > now() - make_interval(mins => $4)
                  THEN CASE WHEN p.statut = 'REPORTE' THEN 'REPORTE' ELSE 'EN_ATTENTE' END
                ELSE 'OUBLIE'
              END AS statut,
              count(*)::int AS n
         FROM doses d
         LEFT JOIN prise p
                ON p.traitement_id = d.traitement_id AND p.date_prevue = d.date_prevue
        WHERE d.date_prevue >= now() - make_interval(days => $2)
          AND (d.date_prevue < now() OR p.statut IN ('PRIS', 'OUBLIE', 'REPORTE'))
        GROUP BY 1`,
      [patientId, jours, FUSEAU_RAPPELS, DELAI_GRACE_MIN],
    );

    const n = (statut) => rows.find((r) => r.statut === statut)?.n ?? 0;
    const pris = n('PRIS');
    const oublie = n('OUBLIE');
    const reporte = n('REPORTE');
    const enAttente = n('EN_ATTENTE');
    res.json({
      jours,
      prevues: pris + oublie + reporte + enAttente,
      pris,
      oublie,
      reporte,
      enAttente,
      tauxObservance: pris + oublie > 0 ? Math.round((100 * pris) / (pris + oublie)) : null,
    });
  } catch (e) {
    if (e.code === '22P02')
      return introuvable(res, 'PATIENT_INTROUVABLE', 'Patient introuvable');
    erreurServeur(res, e, 'historique prises');
  } finally {
    client.release();
  }
});

// GET /prises/bilan?patientId=...&from=...&to=...   (366 jours max)
// Liste légère (date prévue + statut) des prises enregistrées sur une période passée,
// pour l'historique filtrable par semaine / mois / année de la page Suivi.
// Le regroupement par jour ou par mois est fait par l'app, dans le fuseau du téléphone.
const BILAN_MAX_JOURS = 366;

router.get('/bilan', async (req, res) => {
  const from = lireDate(req.query.from);
  const to = lireDate(req.query.to);
  if (!from || !to)
    return bad(res, 'PERIODE_INVALIDE', 'from et to requis (dates ISO avec fuseau)');
  if (to.getTime() <= from.getTime())
    return bad(res, 'PERIODE_INCOHERENTE', 'to doit être après from');
  if (to.getTime() - from.getTime() > BILAN_MAX_JOURS * MS_JOUR)
    return bad(res, 'PERIODE_TROP_LONGUE', `La période ne peut pas dépasser ${BILAN_MAX_JOURS} jours`);

  const client = await pool.connect();
  try {
    const patientId = await patientAutorise(client, req.userId, req.query.patientId, req.role);
    if (!patientId) return refusePatient(res);

    const { rows } = await client.query(
     `SELECT p.date_prevue, p.statut, m.nom_commercial AS nom
         FROM prise p
         JOIN traitement t ON t.id = p.traitement_id
         JOIN medicament m ON m.id = t.medicament_id
        WHERE t.patient_id = $1
          AND p.date_prevue >= $2 AND p.date_prevue < $3
          AND (p.date_prevue < now() OR p.statut <> 'EN_ATTENTE')
        ORDER BY p.date_prevue`,
      [patientId, from.toISOString(), to.toISOString()],
    );
    res.json({
      prises: rows.map((r) => ({ datePrevue: r.date_prevue, statut: r.statut, nom: r.nom })),
    });

    


  } catch (e) {
    if (e.code === '22P02')
      return introuvable(res, 'PATIENT_INTROUVABLE', 'Patient introuvable');
    erreurServeur(res, e, 'bilan prises');
  } finally {
    client.release();
  }
});

module.exports = router;