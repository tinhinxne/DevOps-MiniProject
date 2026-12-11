const jwt = require('jsonwebtoken');

function requireAuth(req, res, next) {
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    if (!payload.role) throw new Error('ancien token sans rôle');
    req.userId = payload.sub;
    req.role = payload.role;
    next();
  } catch {
    res.status(401).json({ code: 'TOKEN_INVALIDE', error: 'Session expirée' });
  }
}

const requireRole = (role) => (req, res, next) =>
  req.role === role
    ? next()
    : res.status(403).json({ code: 'ROLE_MANQUANT', error: `Espace ${role} requis` });

module.exports = requireAuth;
module.exports.requireRole = requireRole;
