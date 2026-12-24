const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');


const crypto = require('crypto');
const { sendMail } = require('../lib/mailer');



const pool = require('../db');
const requireAuth = require('../middleware/auth');
const { validatePatients, addPatientsSuivis, listPatientsSuivis } = require('../lib/patients');

const {
  loginLimiter, forgotLimiter, resetLimiter, registerLimiter, changePasswordLimiter,
} = require('../middleware/rateLimit');

const router = express.Router();
const ROLES = ['PATIENT', 'AIDANT'];

if (!process.env.JWT_SECRET) {
  if (process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET manquant');
  console.warn('⚠️  JWT_SECRET manquant dans les variables d’environnement');
}

const fail = (res, status, code, error) => res.status(status).json({ code, error });
const isStr = (v) => typeof v === 'string' && v.length > 0;
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const signToken = (id, role) =>
  jwt.sign({ sub: id, role }, process.env.JWT_SECRET, { expiresIn: '30d', algorithm: 'HS256' });
const publicUser = (u) => ({ id: u.id, nom_util: u.nom_util, prenom: u.prenom, email: u.email });

// id de la fiche patient liée à un utilisateur (undefined si aucune)
async function patientIdDe(db, userId) {
  const { rows } = await db.query('SELECT id FROM patient WHERE utilisateur_id = $1', [userId]);
  return rows[0]?.id;
}

// Ajoute un espace (rôle) à un utilisateur.
// PATIENT -> crée aussi sa fiche patient + habitudes_repas.
async function addRole(client, user, role, nom) {
  await client.query(
    'INSERT INTO utilisateur_role (utilisateur_id, role) VALUES ($1, $2)',
    [user.id, role]
  );
  if (role === 'PATIENT') {
    const { rows } = await client.query(
      `INSERT INTO patient (utilisateur_id, nom, prenom)
       VALUES ($1, $2, $3)
       ON CONFLICT (utilisateur_id) DO NOTHING
       RETURNING id`,
      [user.id, (nom || user.prenom).trim(), user.prenom]
    );
    if (rows[0]) {
      await client.query('INSERT INTO habitudes_repas (patient_id) VALUES ($1)', [rows[0].id]);
    }
  }
}

// POST /auth/register  { nom_util, prenom, nom?, email, password, role, patients? }
router.post('/register', registerLimiter, async (req, res) => {
  const { nom_util, prenom, nom, email, password, role, patients } = req.body || {};

  if (!ROLES.includes(role)) return fail(res, 400, 'ROLE_INVALIDE', 'Rôle invalide');
if (!isStr(email) || !isStr(password)) return fail(res, 400, 'CHAMPS_MANQUANTS', 'email et password requis');
  if (!/^\S+@\S+\.\S+$/.test(email)) return fail(res, 400, 'EMAIL_INVALIDE', 'Email invalide');
  if (role === 'AIDANT') {
    const perr = validatePatients(patients);
    if (perr) return fail(res, 400, 'PATIENTS_INVALIDES', perr);
  }

  const emailNorm = email.trim().toLowerCase();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const found = await client.query('SELECT * FROM utilisateur WHERE email = $1', [emailNorm]);
    let user = found.rows[0];

    if (user) {
      if (!(await bcrypt.compare(password, user.mdp_hash))) {
        await client.query('ROLLBACK');
        return fail(res, 401, 'IDENTIFIANTS_INVALIDES', 'Mot de passe incorrect pour ce compte');
      }
      const has = await client.query(
        'SELECT 1 FROM utilisateur_role WHERE utilisateur_id = $1 AND role = $2',
        [user.id, role]
      );
      if (has.rowCount > 0) {
        await client.query('ROLLBACK');
        return fail(res, 409, 'ROLE_DEJA_EXISTANT', 'Cet espace existe déjà : connectez-vous');
      }
    } else {
      if (!isStr(nom_util) || !isStr(prenom)) {
        await client.query('ROLLBACK');
        return fail(res, 400, 'CHAMPS_MANQUANTS', 'nom_util, prenom, email et password requis');
      }
      if (nom_util.length > 50) {
        await client.query('ROLLBACK');
        return fail(res, 400, 'NOM_UTIL_LONG', "Nom d'utilisateur : 50 caractères maximum");
      }
      if (password.length < 8) {
        await client.query('ROLLBACK');
        return fail(res, 400, 'MDP_COURT', 'Mot de passe : 8 caractères minimum');
      }
      const hash = await bcrypt.hash(password, 10);
      const ins = await client.query(
        `INSERT INTO utilisateur (nom_util, prenom, email, mdp_hash)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [nom_util.trim(), prenom.trim(), emailNorm, hash]
      );
      user = ins.rows[0];
      await client.query('INSERT INTO parametre_notif (utilisateur_id) VALUES ($1)', [user.id]);
    }

    await addRole(client, user, role, nom);
    const suivis = role === 'AIDANT' ? await addPatientsSuivis(client, user.id, patients) : undefined;
    const patientId = role === 'PATIENT' ? await patientIdDe(client, user.id) : undefined;
    await client.query('COMMIT');
    return res
      .status(201)
      .json({ token: signToken(user.id, role), user: publicUser(user), role, patientId, patients: suivis });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505') {
      return fail(res, 409, 'IDENTIFIANT_PRIS', "Nom d'utilisateur ou email déjà utilisé");
    }
    req.log.error({ err }, 'register error');
    return fail(res, 500, 'ERREUR_SERVEUR', 'Erreur serveur');
  } finally {
    client.release();
  }
});

// POST /auth/login  { identifiant (email ou nom d'utilisateur), password, role }
router.post('/login', loginLimiter, async (req, res) => {
  const { identifiant, password, role } = req.body || {};

  if (!ROLES.includes(role)) return fail(res, 400, 'ROLE_INVALIDE', 'Rôle invalide');
  if (!isStr(identifiant) || !isStr(password)) {
    return fail(res, 400, 'CHAMPS_MANQUANTS', 'identifiant et password requis');
  }

  try {
    const id = identifiant.trim().toLowerCase();
    const { rows } = await pool.query(
      'SELECT * FROM utilisateur WHERE email = $1 OR lower(nom_util) = $1',
      [id]
    );
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password, user.mdp_hash))) {
      return fail(res, 401, 'IDENTIFIANTS_INVALIDES', 'Identifiants incorrects');
    }

    const r = await pool.query('SELECT role FROM utilisateur_role WHERE utilisateur_id = $1', [user.id]);
    const roles = r.rows.map((x) => x.role);

    if (!roles.includes(role)) {
      return res.status(403).json({
        code: 'ROLE_MANQUANT',
        error: "Cet espace n'existe pas pour ces identifiants",
        roles,
      });
    }
    const patients = role === 'AIDANT' ? await listPatientsSuivis(pool, user.id) : undefined;
    const patientId = role === 'PATIENT' ? await patientIdDe(pool, user.id) : undefined;
    return res.json({ token: signToken(user.id, role), user: publicUser(user), roles, role, patientId, patients });
  } catch (err) {
    req.log.error({ err }, 'login error');
    return fail(res, 500, 'ERREUR_SERVEUR', 'Erreur serveur');
  }
});

// POST /auth/add-role  (Authorization: Bearer <token>)  { role, patients? }
// Utilisateur déjà connecté : ajoute l'espace manquant sans mot de passe.
// Pour AIDANT, patients est optionnel : la personne accompagnée peut être ajoutée plus tard.
router.post('/add-role', requireAuth, async (req, res) => {
  const { role, patients } = req.body || {};
  if (!ROLES.includes(role)) return fail(res, 400, 'ROLE_INVALIDE', 'Rôle invalide');
  const hasPatients = Array.isArray(patients) && patients.length > 0;
  if (role === 'AIDANT' && hasPatients) {
    const perr = validatePatients(patients);
    if (perr) return fail(res, 400, 'PATIENTS_INVALIDES', perr);
  }

  const userId = req.userId;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM utilisateur WHERE id = $1', [userId]);
    const user = rows[0];
    if (!user) {
      await client.query('ROLLBACK');
      return fail(res, 401, 'TOKEN_INVALIDE', 'Session expirée');
    }
    const has = await client.query(
      'SELECT 1 FROM utilisateur_role WHERE utilisateur_id = $1 AND role = $2',
      [user.id, role]
    );
    if (has.rowCount > 0) {
      await client.query('ROLLBACK');
      return fail(res, 409, 'ROLE_DEJA_EXISTANT', 'Cet espace existe déjà : connectez-vous');
    }
    await addRole(client, user, role);
   
    const suivis =
      role === 'AIDANT' && hasPatients
        ? await addPatientsSuivis(client, user.id, patients)
        : undefined;
    const patientId = role === 'PATIENT' ? await patientIdDe(client, user.id) : undefined;
    await client.query('COMMIT');

    return res
      .status(201)
      .json({ token: signToken(user.id, role), user: publicUser(user), role, patientId, patients: suivis });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    req.log.error({ err }, 'add-role error');
    return fail(res, 500, 'ERREUR_SERVEUR', 'Erreur serveur');
  } finally {
    client.release();
  }
});

// POST /auth/switch-role  { role } : change d'espace actif sans mot de passe.
// Le compte doit déjà avoir cet espace ; on renvoie un token avec le nouveau rôle.
router.post('/switch-role', requireAuth, async (req, res) => {
  const { role } = req.body || {};
  if (!ROLES.includes(role)) return fail(res, 400, 'ROLE_INVALIDE', 'Rôle invalide');
  try {
    const u = await pool.query('SELECT * FROM utilisateur WHERE id = $1', [req.userId]);
    if (!u.rows[0]) return fail(res, 401, 'TOKEN_INVALIDE', 'Session expirée');

    const has = await pool.query(
      'SELECT 1 FROM utilisateur_role WHERE utilisateur_id = $1 AND role = $2',
      [req.userId, role]
    );
    if (has.rowCount === 0) {
      return fail(res, 403, 'ROLE_MANQUANT', "Cet espace n'existe pas pour ce compte");
    }

    let patientId = null;
    if (role === 'PATIENT') {
      const p = await pool.query('SELECT id FROM patient WHERE utilisateur_id = $1', [req.userId]);
      patientId = p.rows[0]?.id ?? null;
    }
    return res.json({
      token: signToken(req.userId, role),
      user: publicUser(u.rows[0]),
      role,
      patientId,
    });
  } catch (err) {
    req.log.error({ err }, 'switch-role error');
    return fail(res, 500, 'ERREUR_SERVEUR', 'Erreur serveur');
  }
});

// GET /auth/me : qui est connecté ? (id, espaces, espace actif, fiche patient)
router.get('/me', requireAuth, async (req, res) => {
  try {
    const u = await pool.query('SELECT * FROM utilisateur WHERE id = $1', [req.userId]);
    if (!u.rows[0]) return fail(res, 401, 'TOKEN_INVALIDE', 'Session expirée');

    const r = await pool.query(
      'SELECT role FROM utilisateur_role WHERE utilisateur_id = $1',
      [req.userId]
    );
    let patientId = null;
    if (req.role === 'PATIENT') {
      const p = await pool.query('SELECT id FROM patient WHERE utilisateur_id = $1', [req.userId]);
      patientId = p.rows[0]?.id ?? null;
    }
    return res.json({
      user: publicUser(u.rows[0]),
      roles: r.rows.map((x) => x.role),
      role: req.role,
      patient_id: patientId,
    });
  } catch (err) {
    req.log.error({ err }, 'me error');
    return fail(res, 500, 'ERREUR_SERVEUR', 'Erreur serveur');
  }
});

// POST /auth/change-password  { currentPassword, newPassword }  (Authorization: Bearer <token>)
// Disponible dans les deux espaces (PATIENT et AIDANT) : le mot de passe est celui du compte.
router.post('/change-password', requireAuth, changePasswordLimiter, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!isStr(currentPassword) || !isStr(newPassword)) {
    return fail(res, 400, 'CHAMPS_MANQUANTS', 'currentPassword et newPassword requis');
  }
  if (newPassword.length < 8) return fail(res, 400, 'MDP_COURT', 'Mot de passe : 8 caractères minimum');
  // bcrypt ignore tout ce qui dépasse 72 octets : on refuse plutôt que de tronquer en silence
  if (Buffer.byteLength(newPassword, 'utf8') > 72) {
    return fail(res, 400, 'MDP_LONG', 'Mot de passe : 72 octets maximum');
  }
  if (newPassword === currentPassword) {
    return fail(res, 400, 'MDP_IDENTIQUE', "Le nouveau mot de passe doit être différent de l'actuel");
  }

  try {
    const { rows } = await pool.query('SELECT mdp_hash FROM utilisateur WHERE id = $1', [req.userId]);
    if (!rows[0]) return fail(res, 401, 'TOKEN_INVALIDE', 'Session expirée');

    // 400 et non 401/403 : le mobile ne doit pas y voir une session expirée et déconnecter la personne
    if (!(await bcrypt.compare(currentPassword, rows[0].mdp_hash))) {
      return fail(res, 400, 'MDP_ACTUEL_INCORRECT', 'Mot de passe actuel incorrect');
    }

    const hash = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE utilisateur SET mdp_hash = $1 WHERE id = $2', [hash, req.userId]);
    // un code « mot de passe oublié » encore valide ne doit plus pouvoir écraser le nouveau mot de passe
    await pool.query('DELETE FROM reset_mdp WHERE utilisateur_id = $1', [req.userId]);
    return res.json({ ok: true });
  } catch (err) {
    req.log.error({ err }, 'change-password error');
    return fail(res, 500, 'ERREUR_SERVEUR', 'Erreur serveur');
  }
});

const CODE_TTL_MIN = 15;
const MAX_TENTATIVES = 5;

// POST /auth/forgot-password  { identifiant (email ou nom d'utilisateur) }
// Répond toujours 200 : on ne révèle pas si le compte existe.
router.post('/forgot-password', forgotLimiter, async (req, res) => {
  const { identifiant } = req.body || {};
  if (!isStr(identifiant)) return fail(res, 400, 'CHAMPS_MANQUANTS', 'identifiant requis');

  try {
    const id = identifiant.trim().toLowerCase();
    const { rows } = await pool.query(
      'SELECT id, prenom, email FROM utilisateur WHERE email = $1 OR lower(nom_util) = $1',
      [id]
    );
    const user = rows[0];
    if (user) {
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      const codeHash = await bcrypt.hash(code, 8);
      await pool.query(
        `INSERT INTO reset_mdp (utilisateur_id, code_hash, expire_at)
         VALUES ($1, $2, now() + ($3 || ' minutes')::interval)
         ON CONFLICT (utilisateur_id)
         DO UPDATE SET code_hash = EXCLUDED.code_hash, expire_at = EXCLUDED.expire_at, tentatives = 0`,
        [user.id, codeHash, String(CODE_TTL_MIN)]
      );
      try {
        await sendMail({
  to: user.email,
  subject: `${code} est votre code de réinitialisation MediTrack`,
  text:
    `Bonjour ${user.prenom},\n\n` +
    `Votre code de réinitialisation MediTrack : ${code}\n` +
    `Il est valable ${CODE_TTL_MIN} minutes.\n\n` +
    `Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.\n\n` +
    `L'équipe MediTrack`,
  html:
    `<p>Bonjour ${esc(user.prenom)},</p>` +
    `<p>Votre code de réinitialisation MediTrack :</p>` +
    `<p style="font-size:24px;font-weight:bold;letter-spacing:4px">${code}</p>` +
    `<p>Il est valable ${CODE_TTL_MIN} minutes.</p>` +
    `<p>Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.</p>` +
    `<p>L'équipe MediTrack</p>`,
});

      } catch (mailErr) {
        req.log.error({ err: mailErr }, 'forgot-password mail error');
      }
    }
    return res.json({ ok: true });
  } catch (err) {
    req.log.error({ err }, 'forgot-password error');
    return fail(res, 500, 'ERREUR_SERVEUR', 'Erreur serveur');
  }
});

// POST /auth/reset-password  { identifiant, code, password }
router.post('/reset-password', resetLimiter, async (req, res) => {
  const { identifiant, code, password } = req.body || {};
  if (!isStr(identifiant) || !isStr(password) || !code) {
    return fail(res, 400, 'CHAMPS_MANQUANTS', 'identifiant, code et password requis');
  }
  if (password.length < 8) return fail(res, 400, 'MDP_COURT', 'Mot de passe : 8 caractères minimum');

  try {
    const id = identifiant.trim().toLowerCase();
    const { rows } = await pool.query(
      `SELECT u.id, r.code_hash, r.tentatives, (r.expire_at > now()) AS valide
         FROM utilisateur u JOIN reset_mdp r ON r.utilisateur_id = u.id
        WHERE u.email = $1 OR lower(u.nom_util) = $1`,
      [id]
    );
    const r = rows[0];
    if (!r || !r.valide || r.tentatives >= MAX_TENTATIVES) {
      return fail(res, 400, 'CODE_INVALIDE', 'Code invalide ou expiré');
    }
    if (!(await bcrypt.compare(String(code).trim(), r.code_hash))) {
      await pool.query('UPDATE reset_mdp SET tentatives = tentatives + 1 WHERE utilisateur_id = $1', [r.id]);
      return fail(res, 400, 'CODE_INVALIDE', 'Code invalide ou expiré');
    }

    const hash = await bcrypt.hash(password, 10);
    await pool.query('UPDATE utilisateur SET mdp_hash = $1 WHERE id = $2', [hash, r.id]);
    await pool.query('DELETE FROM reset_mdp WHERE utilisateur_id = $1', [r.id]);
    return res.json({ ok: true });
  } catch (err) {
   req.log.error({ err }, 'reset-password error');
    return fail(res, 500, 'ERREUR_SERVEUR', 'Erreur serveur');
  }
});

module.exports = router;