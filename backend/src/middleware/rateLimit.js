const rateLimit = require('express-rate-limit');

// Désactivé pendant les tests automatisés (Jest définit NODE_ENV=test).
const skip = () => process.env.NODE_ENV === 'test';
// keyGenerator (facultatif) : par défaut la limite est par adresse IP.
// Les routes déjà authentifiées la comptent par utilisateur (req.userId).
const make = (windowMinutes, max, code, error, keyGenerator) =>
  rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip,
    ...(keyGenerator && { keyGenerator }),
    handler: (req, res) => res.status(429).json({ code, error }),
  });

module.exports = {
  // 10 tentatives de connexion / 15 min par adresse IP
  loginLimiter: make(15, 10, 'TROP_DE_TENTATIVES', 'Trop de tentatives, réessayez dans quelques minutes'),
  // 5 demandes de mot de passe oublié / heure (évite le spam d'e-mails)
  forgotLimiter: make(60, 5, 'TROP_DE_DEMANDES', 'Trop de demandes, réessayez plus tard'),
  // 10 essais de réinitialisation / 15 min (évite de deviner le code)
  resetLimiter: make(15, 10, 'TROP_DE_TENTATIVES', 'Trop de tentatives, réessayez dans quelques minutes'),
  // 20 créations de compte / heure
  registerLimiter: make(60, 20, 'TROP_DE_DEMANDES', 'Trop de demandes, réessayez plus tard'),
    // 10 invitations / heure par IP (chaque invitation envoie un e-mail)
  invitationLimiter: make(60, 10, 'TROP_DE_DEMANDES', 'Trop d’invitations, réessayez plus tard'),
    // 5 changements de mot de passe / 15 min par utilisateur
  changePasswordLimiter: make(15, 5, 'TROP_DE_TENTATIVES',
    'Trop de tentatives, réessayez dans quelques minutes', (req) => `u:${req.userId}`),
  // 5 exports / heure par utilisateur
  exportLimiter: make(60, 5, 'TROP_DE_DEMANDES',
    'Trop d’exports, réessayez plus tard', (req) => `u:${req.userId}`),
};
