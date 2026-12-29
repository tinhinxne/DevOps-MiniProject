const express = require('express');
const pool = require('../db');
const requireAuth = require('../middleware/auth');
const {
  validerNom,
  validerEmail,
  validerPseudo,
  validerTelephone,
  normaliserTelephone,
  validerDateNaissance,
} = require('../lib/validation');

const { exportLimiter } = require('../middleware/rateLimit');
const { exporterUtilisateur } = require('../lib/export');
const router = express.Router();
router.use(requireAuth);

const fs = require('fs/promises');
const path = require('path');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '../../uploads/ordonnances');
const fail = (res, status, code, error) => res.status(status).json({ code, error });
async function readProfile(db, userId) {
  const { rows } = await db.query(
    `SELECT u.id, u.nom_util, u.prenom, u.email,
            p.nom, p.telephone,
            to_char(p.date_naissance, 'YYYY-MM-DD') AS date_naissance
       FROM utilisateur u
       LEFT JOIN patient p ON p.utilisateur_id = u.id
      WHERE u.id = $1`,
    [userId]
  );
  if (!rows[0]) return undefined;
  const r = await db.query('SELECT role FROM utilisateur_role WHERE utilisateur_id = $1', [userId]);
  return { ...rows[0], roles: r.rows.map((x) => x.role) };
}

// GET /profile
router.get('/', async (req, res) => {
  try {
    const profile = await readProfile(pool, req.userId);
    if (!profile) return fail(res, 401, 'TOKEN_INVALIDE', 'Session expirée');
    res.json({ profile });
  } catch (err) {
    console.error('get profile error:', err.message);
    fail(res, 500, 'ERREUR_SERVEUR', 'Erreur serveur');
  }
});
// GET /profile/photo
router.get('/photo', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT photo_profil FROM utilisateur WHERE id = $1', [req.userId]);
    res.json({ photo: rows[0]?.photo_profil ?? null });
  } catch (err) {
    console.error('get photo error:', err.message);
    fail(res, 500, 'ERREUR_SERVEUR', 'Erreur serveur');
  }
});

// PUT /profile/photo : { photo: "data:image/jpeg;base64,..." } ou { photo: null } pour supprimer
router.put('/photo', async (req, res) => {
  const photo = req.body?.photo ?? null;
  const valide =
    photo === null ||
    (typeof photo === 'string' &&
      photo.length <= 3_000_000 &&
      /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(photo));
  if (!valide) return fail(res, 400, 'PHOTO_INVALIDE', 'Photo invalide ou trop volumineuse');
  try {
    await pool.query('UPDATE utilisateur SET photo_profil = $2 WHERE id = $1', [req.userId, photo]);
    res.json({ photo });
  } catch (err) {
    console.error('update photo error:', err.message);
    fail(res, 500, 'ERREUR_SERVEUR', 'Erreur serveur');
  }
});

// GET /profile/export : télécharge MES données (fichier JSON), pour l'espace actif du token.
router.get('/export', exportLimiter, async (req, res) => {
  try {
    const data = await exporterUtilisateur(pool, req.userId, req.role);
    if (!data) return fail(res, 401, 'TOKEN_INVALIDE', 'Session expirée');
    const jour = data.exporte_le.slice(0, 10);
    res.setHeader('Content-Disposition', `attachment; filename="meditrack-export-${jour}.json"`);
    res.setHeader('Cache-Control', 'no-store'); // données de santé : pas de cache
    res.json(data);
  } catch (err) {
    console.error('export profile error:', err.message);
    fail(res, 500, 'ERREUR_SERVEUR', 'Erreur serveur');
  }
});
// PUT /profile
router.put('/', async (req, res) => {
  const { nom_util, prenom, nom, email, telephone, date_naissance } = req.body || {};
    const verifications = [
    ['PRENOM_INVALIDE', validerNom(prenom, 'Prénom')],
    ['NOM_INVALIDE', nom ? validerNom(nom, 'Nom') : null],
    ['EMAIL_INVALIDE', validerEmail(email)],
    ['NOM_UTIL_INVALIDE', nom_util ? validerPseudo(nom_util) : null],
    ['TELEPHONE_INVALIDE', validerTelephone(telephone)],
    ['DATE_INVALIDE', validerDateNaissance(date_naissance)],
  ];
  const erreur = verifications.find(([, message]) => message);
  if (erreur) return fail(res, 400, erreur[0], erreur[1]);



  const prenomClean = prenom.trim();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE utilisateur
          SET nom_util = COALESCE($2, nom_util), prenom = $3, email = $4
        WHERE id = $1`,
      [req.userId, nom_util ? nom_util.trim() : null, prenomClean, email.trim().toLowerCase()]
    );
    await client.query(
      `UPDATE patient
          SET nom = $2, prenom = $3, telephone = $4, date_naissance = $5
        WHERE utilisateur_id = $1`,
      [req.userId, (nom || '').trim() || prenomClean, prenomClean, normaliserTelephone(telephone), date_naissance || null] //telephone?.trim() || null, date_naissance || null]
    );
    await client.query('COMMIT');
    res.json({ profile: await readProfile(pool, req.userId) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505') return fail(res, 409, 'IDENTIFIANT_PRIS', "Nom d'utilisateur ou email déjà utilisé");
    if (err.code === '22007' || err.code === '22008') return fail(res, 400, 'DATE_INVALIDE', 'Date de naissance invalide');
    console.error('update profile error:', err.message);
    fail(res, 500, 'ERREUR_SERVEUR', 'Erreur serveur');
  } finally {
    client.release();
  }
});

// DELETE /profile : supprime définitivement mon compte
router.delete('/', async (req, res) => {
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');

    // Ma fiche patient + les proches sans compte que je suis le seul à accompagner
    const { rows: fiches } = await client.query(
      `SELECT p.id FROM patient p
        WHERE p.utilisateur_id = $1
           OR (p.utilisateur_id IS NULL
               AND EXISTS (SELECT 1 FROM accompagnement a
                            WHERE a.patient_id = p.id AND a.utilisateur_id = $1)
               AND NOT EXISTS (SELECT 1 FROM accompagnement a
                            WHERE a.patient_id = p.id AND a.utilisateur_id <> $1))`,
      [req.userId]
    );
    const ids = fiches.map((f) => f.id);

    // Noter les photos avant que la cascade efface les ordonnances
    const { rows: photos } = await client.query(
      'SELECT photo_url FROM ordonnance WHERE patient_id = ANY($1::uuid[])',
      [ids]
    );

    await client.query('DELETE FROM patient WHERE id = ANY($1::uuid[])', [ids]);
    await client.query('DELETE FROM utilisateur WHERE id = $1', [req.userId]);
    await client.query('COMMIT');

    for (const { photo_url } of photos) {
      if (photo_url) await fs.unlink(path.join(UPLOAD_DIR, photo_url)).catch(() => {});
    }
    res.status(204).end();
  } catch (err) {
    await client?.query('ROLLBACK').catch(() => {});
    console.error('delete account error:', err.message);
    fail(res, 500, 'ERREUR_SERVEUR', 'Erreur serveur');
  } finally {
    client?.release();
  }
});


module.exports = router;