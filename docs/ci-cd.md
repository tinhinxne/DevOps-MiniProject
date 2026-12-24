# CI/CD

## Branches et environnements
| Branche | Rôle | Déploiement |
|---|---|---|
| `feature/*`, `fix/*` | Une branche par tâche | Aucun, vérifiée par la CI en Pull Request |
| `develop` | Intégration | Image publiée, déploiement sur **staging** |
| `main` | Version stable | Image publiée, déploiement sur **production** |

Aucun push direct : tout passe par une Pull Request vers `develop`. Les vérifications « CI backend / backend » et « CI mobile / mobile » sont **obligatoires** avant fusion (protection de branche GitHub).

## Pipeline d'intégration continue (CI)
Déclenchée sur chaque Pull Request et chaque push vers `develop` et `main`.

**CI backend** (`.github/workflows/ci.yml`)
1. `npm ci` : installation reproductible
2. `npm run lint` : ESLint
3. `npm test` : Jest + Supertest (13 suites, 207 tests : authentification, isolation des rôles, rendez-vous, prises, rapport, export, validation, santé de l'API)
4. `npm audit --audit-level=high` : dépendances vulnérables
5. `docker build` : l'image se construit (job `docker`, uniquement si les tests passent)

**CI mobile** (`.github/workflows/mobile.yml`) : `npm ci`, lint, `tsc --noEmit` (types), tests Jest.

**Scan de secrets** (`.github/workflows/gitleaks.yml`) : gitleaks analyse tout l'historique à la recherche de mots de passe, clés et tokens.

**Mises à jour** (`.github/dependabot.yml`) : chaque semaine, Dependabot ouvre des PR vers `develop` pour les dépendances npm (backend, mobile), l'image Docker et les GitHub Actions.

## Pipeline de livraison continue (CD)
`.github/workflows/cd.yml`, déclenché par un push sur `develop` ou `main` qui touche `backend/`, ou manuellement.

1. **publish** : construit l'image du backend et la publie sur GitHub Container Registry (`ghcr.io/tinhinxne/devops-miniproject-backend`) avec le `GITHUB_TOKEN` du dépôt, sans secret à créer. Tags : `sha-<commit>` toujours, `develop` pour la branche develop, `latest` pour main.
2. **deploy** : environnement GitHub `staging` (branche develop) ou `production` (branche main). Le déploiement appelle l'URL du secret `DEPLOY_HOOK_URL` de l'environnement. Sans ce secret, l'étape est ignorée sans erreur.

## Build mobile
Dans `mobile.yml`, le job `eas-build` produit un APK de test (profil `preview` de `mobile/eas.json`) avec Expo Application Services. Il s'exécute sur `main` ou à la demande (onglet Actions, « Run workflow »), après la réussite du job de tests, et uniquement si le secret `EXPO_TOKEN` existe.

## Données sensibles
- `.env` n'est jamais versionné ; seuls les fichiers `.env.example` (valeurs factices) le sont.
- Les photos d'ordonnances (`backend/uploads/`) sont ignorées par git. Huit photos de test qui avaient été commitées ont été retirées du dépôt, mais elles restent dans l'historique git.
- Mesures de sécurité de l'API : voir `docs/securite.md`.

## Prérequis de configuration (propriétaire du dépôt)
- [ ] Secret `EXPO_TOKEN` (Settings → Secrets and variables → Actions)
- [ ] Environnements `staging` et `production` (Settings → Environments), avec le secret `DEPLOY_HOOK_URL` de chacun
- [ ] Premier build EAS en local pour générer la clé de signature Android
- [ ] Paquet GHCR rendu public si l'hébergeur doit le télécharger sans identifiants
- [ ] Protection de `main` (identique à `develop`)

## Limites connues (à compléter)
- Hébergeur de staging/production : à choisir, le déploiement est prêt à recevoir un deploy hook.
- Couverture de tests : seuils minimaux définis dans `backend/jest.config.js` (50 % instructions et lignes, 34 % branches, 41 % fonctions). `npm test` échoue en dessous de ces seuils, donc la CI aussi. Les routes `traitements`, `ordonnances`, `medical`, `notes` et `aidants` restent peu testées.


- Couverture de tests : les seuils sont définis dans `backend/jest.config.js` (instructions 50 %, branches 34 %, fonctions 41 %, lignes 50 %) et la CI échoue s'ils ne sont pas atteints. La couverture reste faible sur plusieurs routes (`traitements`, `ordonnances`, `medical`, `notes`, `aidants`).

- Sauvegardes PostgreSQL et outil de migrations : traités hors de ce lot.
