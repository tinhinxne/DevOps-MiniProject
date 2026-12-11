const client = require('prom-client');

const register = new client.Registry();
if (process.env.NODE_ENV !== 'test') {
  client.collectDefaultMetrics({ register }); // mémoire, CPU, event loop...
}

const httpRequests = new client.Counter({
  name: 'http_requests_total',
  help: 'Nombre de requêtes HTTP',
  labelNames: ['method', 'route', 'status'],
  registers: [register],
});

const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'Durée des requêtes HTTP en secondes',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5],
  registers: [register],
});

function metricsMiddleware(req, res, next) {
  const end = httpDuration.startTimer();
  res.on('finish', () => {
    // Route déclarée (ex. /patients/suivis/:id), jamais l'URL brute : évite l'explosion de labels
    const route = req.route ? `${req.baseUrl}${req.route.path}` : 'non_route';
    const labels = { method: req.method, route, status: res.statusCode };
    httpRequests.inc(labels);
    end(labels);
  });
  next();
}

// Si METRICS_TOKEN est défini, /metrics exige "Authorization: Bearer <token>"
async function metricsHandler(req, res) {
  const token = process.env.METRICS_TOKEN;
  if (token && req.headers.authorization !== `Bearer ${token}`) {
    return res.status(401).json({ code: 'NON_AUTORISE', error: 'Non autorisé' });
  }
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
}

module.exports = { metricsMiddleware, metricsHandler };
