// Export des données personnelles (GET /profile/export).
// Ne sort JAMAIS : le hash du mot de passe, le code de réinitialisation, le token d'invitation
// ni la photo des ordonnances (base64 volumineux, déjà téléchargeable via GET /ordonnances/:id/photo).
const { listPatientsSuivis } = require('./patients');

const HEURE = (col) => `to_char(${col}, 'HH24:MI')`;

// Toutes les données rattachées à UNE fiche patient.
async function donneesPatient(db, patientId) {
  const q = async (sql) => (await db.query(sql, [patientId])).rows;

  const [
    fiche, habitudes, medecins, ordonnances, traitements,
    prises, rendezVous, notes, notifications, proches,
  ] = await Promise.all([
    q(`SELECT id, nom, prenom, to_char(date_naissance, 'YYYY-MM-DD') AS date_naissance,
              maladies_chroniques, allergies, telephone, adresse, created_at
         FROM patient WHERE id = $1`),
    q(`SELECT ${HEURE('reveil')} AS reveil, ${HEURE('petit_dejeuner')} AS petit_dejeuner,
              ${HEURE('dejeuner')} AS dejeuner, ${HEURE('diner')} AS diner,
              ${HEURE('coucher')} AS coucher
         FROM habitudes_repas WHERE patient_id = $1`),
    q(`SELECT id, nom, specialite, telephone, adresse
         FROM medecin WHERE patient_id = $1 ORDER BY nom`),
    q(`SELECT id, titre, note, medecin_id,
              to_char(date_emission, 'YYYY-MM-DD') AS date_emission,
              to_char(date_expiration, 'YYYY-MM-DD') AS date_expiration,
              (photo_url IS NOT NULL) AS a_une_photo
         FROM ordonnance WHERE patient_id = $1 ORDER BY date_emission DESC NULLS LAST`),
    q(`SELECT t.id, t.ordonnance_id, m.nom_commercial AS medicament, m.dci,
              COALESCE(t.dosage, m.dosage) AS dosage, m.forme, t.source, t.frequence,
              t.duree_jours, to_char(t.date_debut, 'YYYY-MM-DD') AS date_debut,
              t.instruction, t.quantite_par_prise, t.stock_restant, t.seuil_stock_faible,
              COALESCE((SELECT json_agg(json_build_object('moment', r.moment,
                                                          'heure', left(r.heure::text, 5),
                                                          'type', r.type, 'actif', r.actif)
                                        ORDER BY r.heure)
                          FROM rappel r WHERE r.traitement_id = t.id), '[]'::json) AS rappels
         FROM traitement t JOIN medicament m ON m.id = t.medicament_id
        WHERE t.patient_id = $1 ORDER BY t.date_debut DESC, m.nom_commercial`),
    q(`SELECT p.id, p.traitement_id, p.date_prevue, p.statut, p.date_confirmation, p.reporte_jusqua
         FROM prise p JOIN traitement t ON t.id = p.traitement_id
        WHERE t.patient_id = $1 ORDER BY p.date_prevue`),
    q(`SELECT id, medecin_id, date_rdv, lieu, notes, rappel_actif
         FROM rendez_vous WHERE patient_id = $1 ORDER BY date_rdv`),
    q(`SELECT id, rendez_vous_id, type, contenu, date_creation
         FROM note WHERE patient_id = $1 ORDER BY date_creation`),
    q(`SELECT id, type, message, date_envoi, statut
         FROM notification WHERE patient_id = $1 ORDER BY date_envoi`),
    q(`SELECT prenom, contact, canal, relation, statut, repondu_le
         FROM proche_notifie WHERE patient_id = $1 ORDER BY prenom`),
  ]);

  return {
    ...(fiche[0] ?? {}),
    habitudes_repas: habitudes[0] ?? null,
    medecins,
    ordonnances,
    traitements,
    prises,
    rendez_vous: rendezVous,
    notes,
    notifications,
    proches_prevenus: proches,
  };
}

// Export de l'espace actif (role du token).
//  - PATIENT : le compte + sa propre fiche patient.
//  - AIDANT  : le compte + les fiches des personnes qu'il accompagne (avec le lien).
async function exporterUtilisateur(db, userId, role) {
  const [compte, roles, notif] = await Promise.all([
    db.query('SELECT id, nom_util, prenom, email, created_at FROM utilisateur WHERE id = $1', [userId]),
    db.query('SELECT role, created_at FROM utilisateur_role WHERE utilisateur_id = $1 ORDER BY role', [userId]),
    db.query(
      `SELECT rappels_prise, son_vibration, resume_quotidien, delai_relance_min,
              nombre_rappels, seuil_oublis, partage_proches
         FROM parametre_notif WHERE utilisateur_id = $1`,
      [userId],
    ),
  ]);
  if (!compte.rows[0]) return null;

  const sortie = {
    version: 1,
    exporte_le: new Date().toISOString(),
    espace: role,
    compte: compte.rows[0],
    espaces: roles.rows,
    parametres_notifications: notif.rows[0] ?? null,
  };

  if (role === 'AIDANT') {
    const suivis = await listPatientsSuivis(db, userId);
    sortie.personnes_accompagnees = await Promise.all(
      suivis.map(async (s) => ({ lien: s.lien, ...(await donneesPatient(db, s.id)) })),
    );
  } else {
    const p = await db.query('SELECT id FROM patient WHERE utilisateur_id = $1', [userId]);
    sortie.patient = p.rows[0] ? await donneesPatient(db, p.rows[0].id) : null;
  }
  return sortie;
}

module.exports = { exporterUtilisateur, donneesPatient };