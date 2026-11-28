// $1 = id de l'utilisateur. Selon l'espace actif (role) :
//   PATIENT -> sa propre fiche seulement ; AIDANT -> les patients qu'il suit seulement.
//   Sans role : ancien comportement (le temps de migrer les routes).
function patientOk(role) {
  if (role === 'PATIENT') return '(p.utilisateur_id = $1)';
  if (role === 'AIDANT')
    return '(EXISTS (SELECT 1 FROM accompagnement a WHERE a.utilisateur_id = $1 AND a.patient_id = p.id))';
  return `(p.utilisateur_id = $1
    OR EXISTS (SELECT 1 FROM accompagnement a WHERE a.utilisateur_id = $1 AND a.patient_id = p.id))`;
}

async function patientAutorise(client, userId, patientId, role) {
  const { rows } = await client.query(
    `SELECT p.id FROM patient p WHERE p.id = $2 AND ${patientOk(role)}`, [userId, patientId]);
  return rows[0]?.id ?? null;
}

async function traitementAutorise(client, userId, traitementId, role) {
  const { rows } = await client.query(
    `SELECT t.id, t.patient_id FROM traitement t JOIN patient p ON p.id = t.patient_id
      WHERE t.id = $2 AND ${patientOk(role)}`, [userId, traitementId]);
  return rows[0] ?? null;
}

async function ordonnanceAutorisee(client, userId, ordonnanceId, role) {
  const { rows } = await client.query(
    `SELECT o.* FROM ordonnance o JOIN patient p ON p.id = o.patient_id
      WHERE o.id = $2 AND ${patientOk(role)}`, [userId, ordonnanceId]);
  return rows[0] ?? null;
}

async function rendezVousAutorise(client, userId, rdvId, role) {
  const { rows } = await client.query(
    `SELECT r.* FROM rendez_vous r JOIN patient p ON p.id = r.patient_id
      WHERE r.id = $2 AND ${patientOk(role)}`, [userId, rdvId]);
  return rows[0] ?? null;
}


async function noteAutorisee(client, userId, noteId, role) {
  const { rows } = await client.query(
    `SELECT n.* FROM note n JOIN patient p ON p.id = n.patient_id
      WHERE n.id = $2 AND ${patientOk(role)}`, [userId, noteId]);
  return rows[0] ?? null;
}

module.exports = {patientAutorise,traitementAutorise,ordonnanceAutorisee,rendezVousAutorise,noteAutorisee,};