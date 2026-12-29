# Tests du backend

## Exécution

```bash
cd backend
npm test        # Jest + Supertest, avec rapport de couverture
npm run lint
```

La base de données est simulée (`jest.mock('../src/db')`) : aucun PostgreSQL n'est nécessaire, les tests tournent aussi dans la CI. Le limiteur de débit est désactivé pendant les tests (`NODE_ENV=test`) et les logs pino sont silencieux.

## Résultat actuel

**506 tests, 22 suites, tous verts.**

| Fichier | Tests | Contenu |
|---|---|---|
| `auth.test.js` | 39 | connexion, inscription, `add-role`, `switch-role`, `/me`, mot de passe oublié et réinitialisation |
| `changePassword.test.js` | 12 | `POST /auth/change-password` : `401` sans token, `400 MDP_ACTUEL_INCORRECT`, compte supprimé, erreur base |
| `patients.test.js` | 13 | espace aidant : `403` pour un token PATIENT, isolation entre aidants, création de patients suivis |
| `protection.test.js` | 17 | `401` sans token sur les routes protégées ; tokens refusés (sans rôle, mauvais secret, expiré, HS512) |
| `middleware.test.js` | 6 | middlewares d'authentification |
| `prises.test.js` | 42 | routes `/prises` |
| `rendezVous.test.js` | 18 | routes `/rendez-vous` |
| `rapport.test.js` | 21 | calcul de l'observance et route `GET /medical/rapport` |
| `export.test.js` | 8 | `GET /profile/export` : export PATIENT et AIDANT en JSON, aucun secret dans l'export, cas sans fiche |
| `validation.test.js` | 10 | règles de validation des champs (nom, téléphone algérien, date de naissance, email) |
| `aidants.test.js` | 50 | invitation d'un aidant (validation du prénom et du lien, doublon, e-mail simulé, échec d'envoi), page et réponse accepter / refuser |
| `medical.test.js` | 29 | fiche médicale : accès (`personId`, `403`), lecture, mise à jour des horaires, médecins |
| `notes.test.js` | 32 | notes et questions : création, rattachement au rendez-vous, cocher, suppression |
| `ordonnances.test.js` | 39 | ordonnances : validation de l'image et des dates, écriture et nettoyage du fichier, liste, photo, détail, suppression |
| `profile.test.js` | 44 | lecture et mise à jour du profil : validation (prénom, nom, email, pseudo, téléphone, date), numéro enregistré au format `+213`, doublon `409`, `ROLLBACK` |
| `traitements.test.js` | 67 | traitements : création, liste, rappels, modification partielle, suppression, filtre PATIENT / AIDANT |
| `app.test.js`, `health.test.js` | 20 | application et sonde `/health` |
| `alertes.test.js` | 7 | alertes d'oublis répétés : seuil, pas de doublon, fréquence, échec d'envoi |
| `aidantsPartage.test.js` | 10 | interrupteur de partage et messages aux aidants |

Les tests des routes vérifient les codes d'erreur, les paramètres envoyés à SQL, la présence de `BEGIN` / `COMMIT` / `ROLLBACK` et, pour les routes qui ouvrent une connexion dédiée, sa libération (`release`). Les envois d'e-mails (`nodemailer`) sont simulés. Les photos d'ordonnances sont écrites dans un dossier temporaire (`UPLOAD_DIR`) supprimé à la fin.

## Cas de sécurité vérifiés

- Pas de token : `401 TOKEN_INVALIDE`.
- Token sans rôle (ancien format) : `401`.
- Token signé avec un autre secret, expiré, ou signé avec un autre algorithme que HS256 : `401`.
- Token PATIENT sur `/patients` : `403 ROLE_MANQUANT`, sans aucune requête SQL.
- Un aidant ne voit pas le patient d'un autre aidant : `404 PATIENT_INTROUVABLE` (la requête SQL est filtrée par l'identifiant du token).
- `/auth/add-role` sans token : `401`.

## Couverture

Les seuils sont définis dans `backend/jest.config.js` (`coverageThreshold`). La CI échoue si la couverture passe en dessous, sans modifier `ci.yml` : elle lance `npm test`.

| Mesure | Seuil | Valeur au 25/12/2026 | Avant |
|---|---|---|---|
| Instructions | 92 % | 94,7 % | 61,5 % |
| Branches | 86 % | 88,6 % | 49,1 % |
| Fonctions | 83 % | 89,4 % | 57,9 % |
| Lignes | 92 % | 95,0 % | 62,5 % |

Les seuils restent environ 3 points sous les valeurs mesurées : une baisse de couverture fait échouer la CI, une variation mineure non.

Les six routes qui étaient peu testées (instructions couvertes, avant → après) :

| Route | Avant | Après | Branches |
|---|---|---|---|
| `aidants.js` | 26,5 % | 100 % | 98,6 % |
| `medical.js` | 20,2 % | 100 % | 100 % |
| `notes.js` | 22,5 % | 100 % | 100 % |
| `ordonnances.js` | 18,1 % | 100 % | 96,1 % |
| `profile.js` | 50,8 % | 100 % | 100 % |
| `traitements.js` | 9,5 % | 100 % | 93,6 % |

## Limites

- La base est simulée : les requêtes SQL elles-mêmes ne sont pas exécutées. Les tests contrôlent le texte et les paramètres de la requête (par exemple le filtre `statut = 'EN_ATTENTE'` d'une réponse d'invitation), pas son résultat réel.
- `src/lib/acces.js` n'est couvert qu'à 40 % : les routes `notes` et `ordonnances` le simulent (`jest.mock`). Le filtrage par espace (PATIENT / AIDANT) de ses requêtes n'est donc pas testé directement, contrairement à celui de `traitements.js`, qui a sa propre copie de la vérification.
- `src/db.js` (0 %) et le limiteur de débit (désactivé sous Jest) ne sont pas exercés.
- `auth.js` (89 %) garde des cas non testés : la validation `PATIENTS_INVALIDES` (inscription et `add-role`), un `401` dans `add-role` et les réponses `500`.
- Les tests de charge et de bout en bout (mobile vers API réelle) ne sont pas couverts.

## Scénarios manuels : alertes à l'aidant

Préparation : `ALERTE_DELAI_MIN=1` dans `.env`, `docker compose up -d`, invitation acceptée par e-mail, interrupteur « Partage avec l'aidant » activé.

| Scénario | Résultat attendu |
|---|---|
| Seuil 1, ne pas confirmer une prise | E-mail en quelques minutes |
| Oublier encore une prise | Pas de 2e e-mail |
| Confirmer une prise, puis en oublier une autre | Nouvel e-mail |
| Seuil 2, confirmer une prise, puis en oublier une seule | Pas d'e-mail |
| Couper l'alerte, oublier des prises | Pas d'e-mail |

Remettre ensuite `ALERTE_DELAI_MIN=120`.
