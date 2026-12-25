const pool = require('../db');
const { sendMail } = require('./mailer');

const FUSEAU = 'Africa/Algiers'; // même fuseau que les heures de rappel (routes/prises.js)
const delaiMin = () => Number(process.env.ALERTE_DELAI_MIN) || 120;

// Proches ayant accepté, pour les patients qui ont laissé le partage activé.
// Après une alerte, pas de nouvel e-mail tant que le patient n'a pas confirmé une prise.
const PROCHES = `
  SELECT pn.id, pn.prenom, pn.contact, pn.patient_id, pn.repondu_le, pn.derniere_alerte_le,
         pa.prenom AS prenom_patient, n.seuil_oublis AS seuil
    FROM proche_notifie pn
    JOIN patient pa ON pa.id = pn.patient_id
    JOIN parametre_notif n ON n.utilisateur_id = pa.utilisateur_id
   WHERE pn.statut = 'ACCEPTE' AND pn.canal = 'EMAIL'
     AND n.partage_proches AND n.seuil_oublis IS NOT NULL
     AND (pn.derniere_alerte_le IS NULL OR EXISTS (
           SELECT 1 FROM prise p JOIN traitement t ON t.id = p.traitement_id
            WHERE t.patient_id = pn.patient_id AND p.statut = 'PRIS'
              AND p.date_confirmation > pn.derniere_alerte_le))`;

// Les N dernières doses « tranchées » (prises, oubliées ou délai dépassé) depuis l'acceptation
const DOSES = `
  WITH doses AS (
    SELECT t.id AS traitement_id, ((j::date + r.heure) AT TIME ZONE $2) AS date_prevue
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
  SELECT COALESCE(p.statut = 'PRIS', FALSE) AS pris
    FROM doses d
    LEFT JOIN prise p ON p.traitement_id = d.traitement_id AND p.date_prevue = d.date_prevue
   WHERE d.date_prevue >= COALESCE($3::timestamptz, '-infinity')
     AND d.date_prevue <= now()
     -- après une alerte, on ne recompte pas les doses déjà signalées
     AND ($6::timestamptz IS NULL OR d.date_prevue > $6::timestamptz - make_interval(mins => $4))
     AND (p.statut IN ('PRIS', 'OUBLIE')
          OR GREATEST(d.date_prevue, p.reporte_jusqua) <= now() - make_interval(mins => $4))
   ORDER BY d.date_prevue DESC
   LIMIT $5`;

let enCours = false;

async function verifierAlertes() {
  if (enCours) return 0;
  enCours = true;
  let envoyees = 0;
  try {
    const { rows: proches } = await pool.query(PROCHES);
    for (const pr of proches) {
      try {
        const { rows } = await pool.query(DOSES, [
          pr.patient_id, FUSEAU, pr.repondu_le, delaiMin(), pr.seuil, pr.derniere_alerte_le,
        ]);
        if (rows.length < pr.seuil || rows.some((d) => d.pris)) continue;
        await sendMail({
          to: pr.contact,
          subject: `MediTrack : ${pr.prenom_patient} a oublié des prises`,
          text:
            `Bonjour ${pr.prenom},\n\n${pr.prenom_patient} n'a pas confirmé ses ` +
            `${pr.seuil} dernière(s) prise(s) de médicaments. Pensez à prendre de ses nouvelles.\n`,
        });
        await pool.query('UPDATE proche_notifie SET derniere_alerte_le = now() WHERE id = $1', [pr.id]);
        envoyees += 1;
      } catch (e) {
        console.error('alerte oubli error:', e.message);
      }
    }
  } finally {
    enCours = false;
  }
  return envoyees;
}

module.exports = { verifierAlertes };
