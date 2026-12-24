const app = require('./app');
const { verifierAlertes } = require('./lib/alertes');

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`API sur le port ${PORT}`));

// Alertes d'oublis répétés : vérification toutes les minutes
setInterval(() => {
  verifierAlertes().catch((e) => console.error('alertes error:', e.message));
}, 60 * 1000);
