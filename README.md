# MAW3IDI
Mini-projet DevOps universitaire — Les Odyssées.

Application mobile de suivi des médicaments pour les patients et leurs proches (aidants), avec une API Node.js / PostgreSQL conteneurisée et une chaîne CI/CD complète.

Un patient planifie ses traitements, reçoit des rappels et enregistre ses prises. Un aidant suit plusieurs personnes depuis son propre espace, consulte leur observance et gère leurs rendez-vous et leurs notes.

## Fonctionnalités

- **Deux espaces par compte** : PATIENT et AIDANT, avec bascule de l'un à l'autre. Un aidant n'accède qu'aux patients qu'il a lui-même enregistrés.
- **Ordonnances et traitements** : ajout par recherche dans un référentiel de médicaments embarqué ou par saisie manuelle, durée, stock, instructions, photo de l'ordonnance.
- **Rappels et suivi des prises** : heures de prise issues des habitudes de repas du patient, notifications locales, historique des prises et des oublis.
- **Interactions médicamenteuses** : alerte (jaune, orange ou rouge) lors de l'ajout d'un médicament qui interagit avec un traitement en cours.
- **Rendez-vous et notes** avec rappels.
- **Profil médical** : maladies, allergies, médecins, habitudes (réveil, repas, coucher).
- **Rapport d'observance** et export des données (PDF et JSON).
- **Mode hors ligne** : base SQLite sur le téléphone, synchronisée avec le serveur.
- **Invitations d'aidants**, mot de passe oublié et changement de mot de passe par e-mail.

## Architecture

```
.
├── backend/          API Express (routes, middlewares, tests Jest)
├── mobile/           Application Expo / React Native (expo-router)
├── db/               Schéma PostgreSQL, schéma SQLite et migrations
├── docs/             Documentation (CI/CD, sécurité, tests, OpenAPI, workflow Git)
├── .github/          Workflows GitHub Actions et Dependabot
├── docker-compose.yml        Base PostgreSQL + API (build local)
└── docker-compose.demo.yml   Démo : API lancée depuis une image déjà publiée
```

## Technologies

| Partie | Outils |
|---|---|
| Mobile | Expo 58, React Native 0.88, React 19, expo-router, expo-sqlite, expo-notifications |
| API | Node.js, Express 5, `pg`, JWT (HS256), bcryptjs, helmet, express-rate-limit, nodemailer |
| Observabilité | pino (logs JSON), `prom-client` (route `/metrics`), sonde `/health` |
| Base de données | PostgreSQL 16 |
| Qualité | ESLint, Jest + Supertest, TypeScript (`tsc --noEmit`), gitleaks |
| DevOps | Docker, Docker Compose, GitHub Actions, GitHub Container Registry, Dependabot, EAS Build |

## Prérequis

- [Docker](https://docs.docker.com/get-docker/) avec Docker Compose
- [Node.js](https://nodejs.org/) (version LTS) et npm, pour le mobile et les tests
- L'application [Expo Go](https://expo.dev/go) sur un téléphone, ou un émulateur Android / iOS

## Démarrage rapide

### 1. Lancer l'API et la base de données

À la racine du projet :

```bash
cp .env.example .env      # macOS / Linux
copy .env.example .env    # Windows (invite de commandes)
# puis remplir .env (voir « Variables d'environnement »)
docker compose up -d --build
docker compose ps         # les conteneurs medtrack-db et medtrack-backend doivent être « running »
```

L'API répond sur `http://localhost:3000` (test : `GET /health`). PostgreSQL est exposé sur le port `5433` de la machine hôte. Le schéma `db/schema_postgresql.sql` est appliqué automatiquement à la création du volume.

Pour arrêter : `docker compose down` (sans `-v`, qui effacerait la base).

### 2. Lancer l'application mobile

```bash
cd mobile
cp .env.example .env      # macOS / Linux (Windows : copy .env.example .env)
# puis renseigner EXPO_PUBLIC_API_URL=http://<IP-de-votre-PC>:3000
npm install
npx expo start
```

Scannez le QR code avec Expo Go. Le téléphone et l'ordinateur doivent être sur le même réseau Wi-Fi, et l'URL doit utiliser l'adresse IP de l'ordinateur, pas `localhost`. Après modification du `.env`, relancez avec `npx expo start -c`.

### Démo sans compilation

`docker-compose.demo.yml` démarre la base et l'API à partir d'une image déjà publiée :

```bash
docker compose -f docker-compose.demo.yml up -d
```

Les variables `DB_USER`, `DB_PASSWORD` et `JWT_SECRET` sont obligatoires.

## Variables d'environnement

### Racine (`.env`, utilisé par Docker Compose)

| Variable | Rôle |
|---|---|
| `DB_USER`, `DB_PASSWORD` | Identifiants PostgreSQL |
| `JWT_SECRET` | Secret de signature des tokens (longue chaîne aléatoire, obligatoire en production) |
| `MAIL_USER`, `MAIL_PASS` | Compte e-mail d'envoi (mot de passe d'application Gmail) : mot de passe oublié, invitations |
| `PUBLIC_URL` | URL publique de l'API, utilisée dans les liens des e-mails |
| `LOG_LEVEL` | Niveau des logs (`info` par défaut) |
| `METRICS_TOKEN` | Jeton protégeant la route `/metrics` (facultatif) |
| `CORS_ORIGINS` | Origines web autorisées, séparées par des virgules (vide = CORS fermé) |

### Mobile (`mobile/.env`)

| Variable | Rôle |
|---|---|
| `EXPO_PUBLIC_API_URL` | Adresse de l'API, par exemple `http://192.168.1.20:3000` |

Les fichiers `.env` ne sont jamais versionnés : seuls les fichiers `.env.example` le sont.

## Tests et qualité

Backend (base de données simulée : aucun PostgreSQL requis) :

```bash
cd backend
npm ci
npm run lint
npm test          # Jest + Supertest, avec rapport et seuils de couverture
```

Mobile :

```bash
cd mobile
npm run lint
npx tsc --noEmit  # vérification des types
npm test
```

Les résultats détaillés et les seuils de couverture sont décrits dans [`docs/tests.md`](docs/tests.md).

## CI/CD

| Workflow | Rôle |
|---|---|
| `ci.yml` | Backend : `npm ci`, lint, tests, `npm audit`, construction de l'image Docker |
| `mobile.yml` | Mobile : lint, types, tests ; build Android (EAS) sur `main` ou à la demande, si le secret `EXPO_TOKEN` est configuré |
| `cd.yml` | Publie l'image du backend sur GitHub Container Registry et Docker Hub, puis déclenche le déploiement par webhook : `develop` vers staging, `main` vers production (ignoré si le secret `DEPLOY_HOOK_URL` est absent) |
| `gitleaks.yml` | Recherche de secrets dans tout l'historique git |
| `dependabot.yml` | Mises à jour hebdomadaires des dépendances (npm), de l'image Docker et des GitHub Actions |

Les vérifications de la CI sont obligatoires avant toute fusion dans `develop`. Détails et prérequis de configuration : [`docs/ci-cd.md`](docs/ci-cd.md).

## Documentation

- [`docs/ci-cd.md`](docs/ci-cd.md) : branches, pipelines, déploiement
- [`docs/tests.md`](docs/tests.md) : stratégie de tests et couverture
- [`docs/securite.md`](docs/securite.md) : authentification, validation, limitation de débit
- [`docs/openapi.yaml`](docs/openapi.yaml) : description de l'API (OpenAPI)
- [`docs/WORKFLOW.md`](docs/WORKFLOW.md) : organisation du travail avec Git

## Contribuer

1. Créer une branche par tâche à partir de `develop` : `feature/...`, `fix/...` ou `chore/...`.
2. Pousser la branche et ouvrir une Pull Request vers `develop`. Aucun push direct sur `develop` ni sur `main`.
3. Faire relire la PR par une autre personne de l'équipe, et attendre que la CI soit verte avant de fusionner.

## Sécurité

Mots de passe hachés avec bcrypt, tokens JWT limités à l'espace actif (PATIENT ou AIDANT), limitation de débit sur les routes sensibles, en-têtes helmet. Ne jamais publier de secret : `.env` est ignoré par git et gitleaks analyse l'historique. Détails dans [`docs/securite.md`](docs/securite.md).