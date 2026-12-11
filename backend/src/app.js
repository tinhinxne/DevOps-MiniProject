require('dotenv').config({ quiet: true }); // doit rester tout en haut
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { httpLogger } = require('./middleware/httpLogger');
const { metricsMiddleware, metricsHandler } = require('./lib/metrics');
const pool = require('./db');

const app = express();
app.set('trust proxy', 1);
// helmet ajoute « upgrade-insecure-requests » : on le garde seulement si PUBLIC_URL est en https
const httpsOnly = (process.env.PUBLIC_URL || '').startsWith('https://');
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: { 'upgrade-insecure-requests': httpsOnly ? [] : null },
    },
  }),
);

app.use(httpLogger);
app.use(metricsMiddleware);

// CORS : l'app mobile n'envoie pas d'en-tête Origin (donc autorisée).
// Pour un client web, lister les origines dans CORS_ORIGINS (séparées par des virgules).
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
app.use(
  cors({
    origin: (origin, cb) => cb(null, !origin || allowedOrigins.includes(origin)),
  }),
);

app.use(express.json({ limit: '12mb' }));
app.use('/auth', require('./routes/auth'));
app.use('/patients', require('./routes/patients'));
app.use('/ordonnances', require('./routes/ordonnances'));
app.use('/traitements', require('./routes/traitements'));
app.use('/profile', require('./routes/profile'));
app.use('/aidants', require('./routes/aidants'));
app.use('/medical/rapport', require('./routes/rapport')); // avant /medical
app.use('/medical', require('./routes/medical'));
app.use('/rendez-vous', require('./routes/rendezVous'));
app.use('/notes', require('./routes/notes'));
app.use('/prises', require('./routes/prises'));
app.get('/metrics', metricsHandler);
app.get('/health', async (req, res) => {

  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', db: 'connected' });
  } catch {
    res.status(500).json({ status: 'error', db: 'down' });
  }
});


module.exports = app;