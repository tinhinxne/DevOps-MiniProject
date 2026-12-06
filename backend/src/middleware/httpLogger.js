const crypto = require('crypto');
const pino = require('pino');
const pinoHttp = require('pino-http');

// Silencieux pendant les tests ; niveau réglable avec LOG_LEVEL (info par défaut).
const logger = pino({
  level: process.env.NODE_ENV === 'test' ? 'silent' : process.env.LOG_LEVEL || 'info',
  // Jamais de token ni de cookie dans les logs
  redact: ['req.headers.authorization', 'req.headers.cookie'],
});

const httpLogger = pinoHttp({
  logger,
  // Identifiant de requête : repris de X-Request-Id s'il est valide, sinon généré
  genReqId: (req, res) => {
    const incoming = req.headers['x-request-id'];
    const id = typeof incoming === 'string' && /^[\w-]{1,64}$/.test(incoming)
      ? incoming
      : crypto.randomUUID();
    res.setHeader('X-Request-Id', id);
    return id;
  },
  customLogLevel: (req, res, err) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  // On ne pollue pas les logs avec les sondes de santé et de métriques
  autoLogging: { ignore: (req) => req.url === '/health' || req.url === '/metrics' },
});

module.exports = { logger, httpLogger };
