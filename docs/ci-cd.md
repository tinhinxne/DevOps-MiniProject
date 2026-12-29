# CI/CD

## Branches et environnements
| Branche | Rôle | Déploiement |
|---|---|---|
| `feature/*`, `fix/*` | Une branche par tâche | Aucun, vérifiée par la CI en Pull Request |
| `develop` | Intégration | Image publiée, déploiement sur **staging** |
| `main` | Version stable | Image publiée, déploiement sur **production** |

Aucun push direct : tout passe par une Pull Request vers `develop`. Les vérifications « CI backend / backend » et « CI mobile / mobile » sont **obligatoires** avant fusion (protection de branche GitHub).

## Hébergement

| Environnement | Backend (Render, plan Free) | Base de données (Neon) | Adresse |
|---|---|---|---|
| Staging | `medtrack-staging` (image `:develop`) | `medtrack-staging` | https://medtrack-staging-cpww.onrender.com |
| Production | `medtrack-production` (image `:latest`) | `medtrack-production` | https://medtrack-production.onrender.com |

La route `/health` vérifie que l'API répond et que la base est joignable.

### Migrations
Les changements de schéma sont dans `backend/migrations` (outil `node-pg-migrate`). Ils ne sont **pas** appliqués automatiquement au déploiement : les lancer avant de fusionner, depuis `backend/`, avec `DATABASE_URL` pointant vers la base voulue :

```
npx node-pg-migrate up
```

## Pipeline d'intégration continue (CI)
Déclenchée sur chaque Pull Request et chaque push vers `develop` et `main`.

**CI backend** (`.github/workflows/ci.yml`)
1. `npm ci` : installation reproductible
2. `npm run lint` : ESLint
3. `npm test` : Jest + Supertest (22 suites, 506 tests, détails dans `docs/tests.md`)
4. `npm audit --audit-level=high` : dépendances vulnérables
5. `docker build` : l'image se construit (job `docker`, uniquement si les tests passent)

**CI mobile** (`.github/workflows/mobile.yml`) : `npm ci`, lint, `tsc --noEmit` (types), tests Jest.

**Scan de secrets** (`.github/workflows/gitleaks.yml`) : gitleaks analyse tout l'historique à la recherche de mots de passe, clés et tokens.

**Mises à jour** (`.github/dependabot.yml`) : chaque semaine, Dependabot ouvre des PR vers `develop` pour les dépendances npm (backend, mobile), l'image Docker et les GitHub Actions.

## Pipeline de livraison continue (CD)
`.github/workflows/cd.yml`, déclenché par un push sur `develop` ou `main` qui touche `backend/`, ou manuellement.

1. **publish** : construit l'image du backend et la publie sur GitHub Container Registry (`ghcr.io/tinhinxne/devops-miniproject-backend`) avec le `GITHUB_TOKEN` du dépôt, sans secret à créer. Tags : `sha-<commit>` toujours, `develop` pour la branche develop, `latest` pour main.
2. **deploy** : environnement GitHub `staging` (branche develop) ou `production` (branche main). Le déploiement appelle l'URL du secret `DEPLOY_HOOK_URL` de l'environnement. Sans ce secret, l'étape est ignorée sans erreur. Le déploiement en production demande une validation manuelle (*Review deployments*).

L'image est aussi publiée sur Docker Hub (`tchinane/devops-miniproject`). Un tag Git `v*` (ex. `v1.0`) publie une image versionnée, sans déploiement.

## Build mobile
Dans `mobile.yml`, le job `eas-build` produit un APK de test (profil `preview` de `mobile/eas.json`) avec Expo Application Services. Il s'exécute sur `main` ou à la demande (onglet Actions, « Run workflow »), après la réussite du job de tests, et uniquement si le secret `EXPO_TOKEN` existe.

L'APK de production est construit à la demande, depuis `mobile/` :

```
npx eas-cli build --platform android --profile production
```

Le profil `preview` pointe vers le staging, le profil `production` vers la production.

## Données sensibles
- `.env` n'est jamais versionné ; seuls les fichiers `.env.example` (valeurs factices) le sont.
- Les photos d'ordonnances (`backend/uploads/`) sont ignorées par git. Huit photos de test qui avaient été commitées ont été retirées du dépôt, mais elles restent dans l'historique git.
- Mesures de sécurité de l'API : voir `docs/securite.md`.

## Prérequis de configuration (propriétaire du dépôt)
- [ ] Secret `EXPO_TOKEN` (Settings → Secrets and variables → Actions)
- [x] Environnements `staging` et `production` (Settings → Environments), avec le secret `DEPLOY_HOOK_URL` de chacun
- [x] Premier build EAS en local pour générer la clé de signature Android
- [x] Paquet GHCR rendu public si l'hébergeur doit le télécharger sans identifiants
- [x] Protection de `main` (identique à `develop`)

## Limites connues
- Render Free bloque les ports SMTP (25, 465, 587) : les e-mails (mot de passe oublié, invitations) ne partent pas en ligne.
- Render Free met le service en veille après inactivité : la première requête peut prendre environ une minute.
- Les photos envoyées (`backend/uploads/`) sont stockées sur le disque du service et perdues à chaque redéploiement.
- Sauvegardes PostgreSQL : manuelles, avec `scripts/backup-postgres.sh`.
- Couverture de tests : seuils dans `backend/jest.config.js`. La base est simulée dans les tests.