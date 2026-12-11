const express = require('express');
const pool = require('../db');
const requireAuth = require('../middleware/auth');
const { patientAutorise } = require('../lib/acces');
const { JOURS_DEFAUT, JOURS_MAX, lireDoses, construireRapport } = require('../lib/rapport');

const router = express.Router();
router.use(requireAuth);

const fail = (res, status, code, error) => res.status(status).json({ code, error });

// GET /medical/rapport?personId=...&jours=30   (1 à 90 jours, 30 par défaut)
//  - espace PATIENT : sans personId = mon propre rapport.
//  - espace AIDANT  : personId (une personne que j'accompagne) obligatoire.
router.get('/', async (req, res) => {
  const jours = req.query.jours === undefined ? JOURS_DEFAUT : Number(req.query.jours);
  if (!Number.isInteger(jours) || jours < 1 || jours > JOURS_MAX) {
    return fail(res, 400, 'JOURS_INVALIDE', `jours doit être un entier entre 1 et ${JOURS_MAX}`);
  }
  const { personId } = req.query;
  if (!personId && req.role !== 'PATIENT') {
    return fail(res, 400, 'PERSONNE_REQUISE', 'personId requis dans l’espace aidant');
  }

  const client = await pool.connect();
  try {
    let patientId;
    if (personId) {
      patientId = await patientAutorise(client, req.userId, String(personId), req.role);
      if (!patientId) return fail(res, 403, 'PATIENT_NON_AUTORISE', 'Patient non autorisé');
    } else {
      const own = await client.query('SELECT id FROM patient WHERE utilisateur_id = $1', [req.userId]);
      patientId = own.rows[0]?.id;
      if (!patientId) return fail(res, 404, 'PATIENT_INTROUVABLE', 'Espace patient introuvable');
    }

    const fin = new Date();
    const [fiche, medecins, doses] = await Promise.all([
      client.query(
        `SELECT id, nom, prenom, to_char(date_naissance, 'YYYY-MM-DD') AS date_naissance,
                maladies_chroniques, allergies
           FROM patient WHERE id = $1`,
        [patientId],
      ),
      client.query('SELECT id, nom, specialite FROM medecin WHERE patient_id = $1 ORDER BY nom', [patientId]),
      lireDoses(client, patientId, fin, jours),
    ]);

    res.json({
      rapport: construireRapport({ patient: fiche.rows[0], medecins: medecins.rows, doses, fin, jours }),
    });
  } catch (err) {
    if (err.code === '22P02') return fail(res, 404, 'PATIENT_INTROUVABLE', 'Patient introuvable');
    console.error('rapport error:', err.message);
    fail(res, 500, 'ERREUR_SERVEUR', 'Erreur serveur');
  } finally {
    client.release();
  }
});

module.exports = router;