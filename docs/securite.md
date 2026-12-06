# Sécurité du backend

## Authentification
- Mots de passe hachés avec bcrypt (coût 10), jamais stockés en clair.
- JWT signé avec `JWT_SECRET`. Il contient l'identifiant (`sub`), l'espace actif (`role` : PATIENT ou AIDANT) et expire au bout de 30 jours.
- Le middleware `requireAuth` répond `401 TOKEN_INVALIDE` si le token est absent, invalide, expiré ou sans rôle (anciens tokens).
- `requireRole('AIDANT')` ou `requireRole('PATIENT')` répond `403 ROLE_MANQUANT` si le token n'appartient pas au bon espace.
- Un token ne donne accès qu'aux données de son propriétaire : ses propres fiches en espace patient, les patients qu'il suit en espace proche.

## En-têtes HTTP et CORS
- `helmet` ajoute les en-têtes de sécurité usuels (CSP, HSTS, `X-Content-Type-Options`, `X-Frame-Options`...).
- CORS est fermé par défaut. L'app mobile n'envoie pas d'en-tête `Origin`, donc elle n'est pas concernée. Un client web doit être listé dans la variable `CORS_ORIGINS` (séparée par des virgules).

## Limitation de débit
Appliquée par adresse IP (`express-rate-limit`), désactivée uniquement pendant les tests automatisés.

| Route | Limite |
|---|---|
| `POST /auth/login` | 10 requêtes / 15 min |
| `POST /auth/register` | 20 requêtes / heure |
| `POST /auth/forgot-password` | 5 requêtes / heure |
| `POST /auth/reset-password` | 10 requêtes / 15 min |

Au-delà, l'API répond `429` avec un code explicite. `trust proxy` est activé pour lire la vraie IP derrière un serveur de déploiement.

## Journalisation
- Logs JSON structurés (`pino-http`) : niveau (info, warn pour les 4xx, error pour les 5xx), méthode, route, statut, durée.
- Chaque requête porte un identifiant (`X-Request-Id`), renvoyé au client et présent dans la ligne de log, ce qui permet de retrouver une requête précise.
- Les en-têtes `Authorization` et `Cookie` sont masqués : aucun token n'est écrit dans les logs.
- Niveau réglable avec `LOG_LEVEL`. Les sondes `/health` et `/metrics` ne sont pas journalisées.

## Métriques
- `GET /metrics` (format Prometheus) : mémoire, CPU, délai de la boucle d'événements, nombre et durée des requêtes HTTP par route et par statut.
- En production, définir `METRICS_TOKEN` : la route exige alors `Authorization: Bearer <token>`.

## Choix : JWT de 30 jours sans refresh token
**Décision.** Nous gardons un token unique de 30 jours, sans refresh token.

**Raisons.**
- Les utilisateurs suivent des prises de médicaments au quotidien, souvent malades ou âgés, ou aident un proche. Leur redemander un mot de passe toutes les quelques minutes ou heures dégraderait l'usage et ferait oublier des prises.
- Sur mobile, le token est conservé dans `expo-secure-store` (Keychain iOS / Keystore Android), pas dans un stockage lisible par d'autres applications.
- Un refresh token demande une table de stockage, une rotation et un mécanisme de révocation, ce qui dépasse le périmètre du projet.

**Risques acceptés.** Un token volé reste valide jusqu'à 30 jours, et le serveur ne peut pas révoquer un token individuel.

**Mesures compensatoires.**
- Limitation de débit sur toutes les routes d'authentification.
- Stockage sécurisé côté téléphone.
- Changer `JWT_SECRET` invalide immédiatement tous les tokens en cas d'incident.

**Évolution prévue.** Token d'accès court (15 min) avec refresh token à rotation, ou colonne `token_version` sur l'utilisateur comparée à une valeur du token, ce qui permet une révocation individuelle à faible coût.

## Limites connues
- Les compteurs de limitation de débit sont en mémoire : ils sont propres à chaque instance du backend.
- Les photos d'ordonnances sont stockées sur disque : le chiffrement et les droits d'accès restent à définir pour la production.
- `/metrics` est public tant que `METRICS_TOKEN` n'est pas défini.
- `npm audit` signale 19 vulnérabilités de gravité modérée, à traiter avec Dependabot.
