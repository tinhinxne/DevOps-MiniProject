# Tests du backend

## Exécution

```bash
cd backend
npm test        # Jest + Supertest, avec rapport de couverture
npm run lint
```

La base de données est simulée (`jest.mock('../src/db')`) : aucun PostgreSQL n'est nécessaire, les tests tournent aussi dans la CI. Le limiteur de débit est désactivé pendant les tests (`NODE_ENV=test`) et les logs pino sont silencieux.

## Résultat actuel

**207 tests, 13 suites, tous verts.**

| Fichier | Contenu |
|---|---|
| `auth.test.js` | connexion, inscription, `add-role`, `switch-role`, `/me`, mot de passe oublié et réinitialisation |
| `patients.test.js` | espace aidant : `403` pour un token PATIENT, isolation entre aidants, création de patients suivis |
| `protection.test.js` | `401` sans token sur les routes protégées ; tokens refusés (sans rôle, mauvais secret, expiré, HS512) |
| `middleware.test.js` | middlewares d'authentification |
| `prises.test.js`, `rendezVous.test.js` | routes `/prises` et `/rendez-vous` |
| `app.test.js`, `health.test.js` | application et sonde `/health` |


| `changePassword.test.js` | `POST /auth/change-password` : `401` sans token, `400 MDP_ACTUEL_INCORRECT`, compte supprimé, erreur base |
| `export.test.js` | `GET /profile/export` : export PATIENT et AIDANT en JSON, aucun secret dans l'export, cas sans fiche |
| `rapport.test.js` | calcul de l'observance et route `GET /medical/rapport` |
| `validation.test.js` | validation des champs (nom, téléphone algérien, date de naissance, email) et refus dans `PUT /profile` et les invitations d'aidants |
| `sanity.test.js` | vérifie que la CI exécute bien les tests |


## Cas de sécurité vérifiés

- Pas de token : `401 TOKEN_INVALIDE`.
- Token sans rôle (ancien format) : `401`.
- Token signé avec un autre secret, expiré, ou signé avec un autre algorithme que HS256 : `401`.
- Token PATIENT sur `/patients` : `403 ROLE_MANQUANT`, sans aucune requête SQL.
- Un aidant ne voit pas le patient d'un autre aidant : `404 PATIENT_INTROUVABLE` (la requête SQL est filtrée par l'identifiant du token).
- `/auth/add-role` sans token : `401`.

## Couverture

Les seuils sont définis dans `backend/jest.config.js` (`coverageThreshold`). La CI échoue si la couverture passe en dessous, sans modifier `ci.yml` : elle lance `npm test`.

<!-- | Mesure | Seuil | Valeur au 07/12/2026 |
|---|---|---|
| Instructions | 50 % | 53,3 % |
| Branches | 34 % | 37,1 % |
| Fonctions | 41 % | 44,2 % |
| Lignes | 50 % | 54,4 % | -->

| Mesure | Seuil | Valeur au 19/12/2026 |
|---|---|---|
| Instructions | 50 % | 61,5 % |
| Branches | 34 % | 49,1 % |
| Fonctions | 41 % | 57,9 % |
| Lignes | 50 % | 62,5 % |



## Limites

<!-- - Les routes `aidants`, `medical`, `notes`, `ordonnances`, `profile` et `traitements` ont encore peu de tests (9 à 23 % de couverture). -->

- Les routes `aidants`, `medical`, `notes`, `ordonnances` et `traitements` ont encore peu de tests (9 à 27 % de couverture).
- La base est simulée : les requêtes SQL elles-mêmes ne sont pas exécutées.
- Les tests de charge et de bout en bout (mobile vers API réelle) ne sont pas couverts.