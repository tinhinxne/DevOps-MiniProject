process.env.JWT_SECRET = 'test-secret'; // la CI n'a pas de .env

const jwt = require('jsonwebtoken');

// En-tête Authorization valide pour l'utilisateur 1 avec le rôle demandé
const authHeader = (role = 'PATIENT') => ({
  Authorization: `Bearer ${jwt.sign({ sub: 1, role }, process.env.JWT_SECRET)}`,
});

// Faux client SQL (ce que renvoie pool.connect())
const makeClient = () => ({ query: jest.fn(), release: jest.fn() });

// Fait répondre le faux client selon le texte de la requête SQL.
// regles = [[morceau de SQL, résultat ou Error], ...] ; le premier qui correspond gagne.
const repondre = (client, regles) =>
  client.query.mockImplementation(async (sql) => {
    for (const [motif, resultat] of regles) {
      if (sql.includes(motif)) {
        if (resultat instanceof Error) throw resultat;
        return resultat;
      }
    }
    return { rows: [], rowCount: 0 };
  });

module.exports = { authHeader, makeClient, repondre };