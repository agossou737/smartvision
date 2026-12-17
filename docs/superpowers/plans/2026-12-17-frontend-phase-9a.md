# Phase 9a : intégration MediaMTX et coque du tableau de bord, plan d'implémentation

> **Pour l'exécution :** sous-skill requis, `superpowers:executing-plans` (ou `superpowers:subagent-driven-development`). Les étapes utilisent des cases à cocher (`- [ ]`).

**Objectif :** un opérateur se connecte par Keycloak, voit les caméras auxquelles il a droit, les gère selon son rôle et regarde le direct annoté ou brut d'une caméra en WebRTC ; MediaMTX ne laisse lire un flux qu'à un jeton autorisé sur cette caméra et ne laisse publier que les services.

**Architecture :** MediaMTX délègue chaque action à `POST /internal/mediamtx/auth` du backend : lecture par jeton Keycloak et droit sur la caméra, publication et API par un secret de service. Le backend crée les chemins des caméras RTSP par l'API de contrôle de MediaMTX à chaque écriture et au démarrage. Le frontend (`frontend/`) est une application React qui suit `docs/architecture/ui.md` ; son client API est généré depuis le contrat OpenAPI exporté du backend ; le lecteur WHEP parle directement à MediaMTX.

**Stack :** backend existant (FastAPI, httpx déjà installé pour les tests) ; frontend Vite, React, TypeScript strict, Tailwind v4, shadcn/ui (radix-nova), React Router, TanStack Query, openapi-typescript et openapi-fetch, keycloak-js, react-i18next, zod et react-hook-form, Vitest et Testing Library, Playwright et axe ; pnpm.

**Spécification :** `docs/architecture/ui.md` (validé le 2026-12-17, ECR-001 à ECR-005, RM-001 à RM-012), `docs/02-architecture.md` (§2.3, §2.7, §2.11), `backend/README.md`. Cadrage validé le 2026-12-17 :
- phase 9 découpée : 9a (ce plan) et 9b (grille, zones, alertes, historique, utilisateurs, configuration IA) ;
- branche empilée sur `feat/streaming-phase-8`, rebasée sur `main` après sa fusion ;
- publication et API MediaMTX par un secret de service unique `SV_MEDIAMTX_SECRET`, utilisateur `smart-vision` ;
- chemins synchronisés à chaque écriture de caméra et au démarrage de l'API ; un redémarrage de MediaMTX seul laisse les chemins RTSP absents jusqu'au prochain démarrage de l'API (resynchronisation périodique en phase 10) ;
- spec UI validée avec les choix de sa section 7, URL source masquée avec bouton « Afficher », pas de maquettes : revue sur captures d'écran.

## Faits vérifiés le 2026-12-17 (MediaMTX 1.22.1, sonde locale)

- Corps reçu par `authHTTPAddress` : `{"ip", "user", "password", "token", "action", "path", "protocol", "id", "query", "userAgent"}`. `action` vaut `publish`, `read`, `playback`, `api`, `metrics` ou `pprof`.
- WHEP avec `Authorization: Bearer <jeton>` : `token` porte le jeton, `user` et `password` sont vides, `protocol` vaut `webrtc`.
- API de contrôle en Basic : `user` et `password` portent les identifiants, `path` est vide.
- Publication RTSP : un premier appel arrive **sans** identifiants. Une réponse non 2xx fait renvoyer à MediaMTX un défi au client, qui revient avec `user` et `password`. Il faut donc refuser par 401, et jamais accepter un appel anonyme.
- Depuis un conteneur, Docker Desktop joint un service de l'hôte lié à `127.0.0.1` via `host.docker.internal`. Sous Linux, il faut `extra_hosts: host.docker.internal:host-gateway` et un backend joignable depuis le pont Docker ; c'est noté dans le README.
- Les tokens du client `smart-vision-frontend` portent déjà l'audience `smart-vision-api`. Le jeton d'accès dure 300 s.

## Contraintes globales

- `dev-port` du frontend : **5181** (`strictPort`). Le realm (`redirectUris`, `webOrigins`), `SV_CORS_ORIGINS` et `MTX_WEBRTCALLOWORIGINS` passent de 5173 à `http://localhost:5181`.
- Chemins MediaMTX : `cam_<id>` (brut), `cam_<id>_ai` (annoté). Seules les caméras RTSP activées ont un chemin configuré, avec `source` égale à l'URL déchiffrée. Les sources FILE et WEBCAM et les chemins `_ai` passent par le chemin par défaut de MediaMTX, avec un publieur.
- Autorisation MediaMTX :
  - `user == "smart-vision"` et mot de passe égal à `SV_MEDIAMTX_SECRET`, comparé en temps constant : toutes les actions sont permises ;
  - sinon, `read` ou `playback` avec un jeton : le jeton est valide, l'utilisateur a un rôle humain Smart Vision, il a accès à la caméra et la caméra est activée ;
  - tout le reste : 401. Le backend ne journalise ni jeton ni mot de passe.
- `/internal/mediamtx/auth` n'est pas sous `/api/v1` ; Nginx ne l'exposera pas (phase 11).
- Le secret de service apparaît dans l'URL RTSP d'`ai-engine` et du script de publication. `describe_source` le masque dans les journaux. Son affichage dans `ps` est le point reporté en phase 11.
- Frontend : les règles FE-1 à FE-7 de `rules/frontend.md` et le skill `asin-harness:ui`, avec ses cinq preuves par écran. Les textes sont en français par i18n, les identifiants en anglais. Le jeton reste en mémoire seulement.
- Aucun appel hors du périmètre : polices auto-hébergées (`@fontsource`), aucun CDN.
- Les fichiers `.env` locaux (racine et `backend/`) reçoivent des secrets de développement aléatoires générés sur la machine. Ils ne sont jamais versionnés ni affichés.
- Identifiants, journaux et messages d'erreur en anglais ; documentation en français ; pas de tiret cadratin ni d'emoji ; commits Conventional Commits sans attribution.

## Review Focus

1. Une publication RTSP anonyme (premier appel sans identifiants) est refusée par 401, puis acceptée avec le secret (test en tâche 1, contrôle réel en tâche 3).
2. Un jeton valide d'OPERATOR sur une caméra non attribuée, désactivée ou inexistante ne peut lire ni `cam_<id>` ni `cam_<id>_ai`. Un chemin hors du motif (`cam_1x`, `../`, vide) est refusé (tests en tâche 1).
3. MediaMTX injoignable au moment d'écrire une caméra : l'écriture réussit, un avertissement sans URL est journalisé, et le démarrage suivant resynchronise (tests en tâche 2).
4. Le jeton expire pendant le direct ou pendant une saisie : keycloak-js le renouvelle avant chaque requête ; si le renouvellement échoue, ECR-002 « session expirée » s'affiche, sans boucle de requêtes (test en tâche 4).
5. Le flux est absent (404 WHEP) ou l'accès est refusé (401/403) : le lecteur affiche l'état prévu par ECR-005 et ne relance que selon RM et la visibilité de l'onglet (tests en tâche 7).

## Structure des fichiers

```
docker-compose.yml, .env.example, scripts/publish-loop.sh, infra/keycloak/smart-vision-realm.json
backend/app/core/settings.py                 # + mediamtx_api_url, mediamtx_user, mediamtx_secret
backend/app/api/internal/mediamtx.py         # POST /internal/mediamtx/auth
backend/app/services/mediamtx.py             # MediaMtxClient : sync_camera, resync_all
backend/app/api/v1/cameras.py                # appels de synchronisation après commit
backend/app/main.py                          # lifespan : resync au démarrage
backend/scripts/export_openapi.py            # écrit docs/architecture/openapi.json
docs/architecture/openapi.json
frontend/                                    # Vite, src/api, src/features/{shell,cameras}, src/components/ui, src/locales
```

---

### Task 1: endpoint d'autorisation MediaMTX

**Fichiers :** modifier `backend/app/core/settings.py`, `backend/app/main.py`, `backend/.env.example` et `backend/tests/conftest.py` (réglages de test) ; créer `backend/app/api/internal/__init__.py`, `backend/app/api/internal/mediamtx.py` et `backend/tests/test_mediamtx_auth.py`.

**Interfaces produites :**
- `Settings.mediamtx_api_url: str = "http://127.0.0.1:9997"`, `mediamtx_user: str = "smart-vision"`, `mediamtx_secret: SecretStr` (obligatoire, au moins 24 caractères).
- `POST /internal/mediamtx/auth`, corps `MediaMtxAuthRequest(user: str = "", password: str = "", token: str = "", action: str, path: str = "", protocol: str = "", ip: str | None = None)`. Le champ `extra` est ignoré. Réponse 204 si l'action est permise ; 401 sinon, même pour un jeton invalide, un rôle manquant, une caméra inconnue ou interdite, sans détail.
- `CAMERA_PATH = re.compile(r"^cam_(\d+)(_ai)?$")`.

- [ ] **Étape 1 : tests qui échouent** (client ASGI et fabrique de jetons de `conftest.py`) :
  - `test_service_secret_allows_publish_read_and_api` : `smart-vision` avec le bon secret donne 204 pour `publish`, `read` et `api` ;
  - `test_wrong_service_secret_is_refused` donne 401 ;
  - `test_anonymous_publish_is_refused` (champs vides, `publish`, `cam_1_ai`) donne 401 ;
  - `test_operator_reads_an_assigned_enabled_camera` : `read` de `cam_<id>` et de `cam_<id>_ai` avec le jeton d'un OPERATOR attribué donne 204 ;
  - `test_operator_cannot_read_an_unassigned_camera` donne 401 ;
  - `test_nobody_reads_a_disabled_camera` (même un SUPER_ADMIN) donne 401 ;
  - `test_a_token_cannot_publish` (jeton de SUPER_ADMIN, `publish`) donne 401 ;
  - `test_paths_outside_the_pattern_are_refused` : `cam_1x`, `cam_`, `x/cam_1`, vide et `cam_999999` (inexistante) donnent 401 ;
  - `test_an_invalid_token_is_refused` donne 401 ;
  - `test_auth_never_logs_secrets` (`caplog`) : ni le secret ni le jeton n'apparaissent.
- [ ] **Étape 2 :** `backend/.venv/bin/pytest tests/test_mediamtx_auth.py -q` : échec (404 sur la route).
- [ ] **Étape 3 :** implémenter. Réutiliser `authenticate` et `camera_for` de `app/api/deps.py`, transformer toute `ProblemError` en 401, et refuser le compte de service AI_ENGINE en lecture par jeton (`principal.is_service`).
- [ ] **Étape 4 :** `backend/.venv/bin/pytest -q` : tout passe.
- [ ] **Étape 5 :** commit `feat(backend): authorize mediamtx actions per camera`.

### Task 2: synchronisation des chemins MediaMTX

**Fichiers :** créer `backend/app/services/mediamtx.py` et `backend/tests/test_mediamtx_sync.py` ; modifier `backend/app/api/v1/cameras.py` et `backend/app/main.py`.

**Interfaces produites :**
- `class MediaMtxClient(base_url: str, user: str, secret: str, *, transport: httpx.AsyncBaseTransport | None = None)` avec les méthodes suivantes :
  - `async sync_camera(camera: Camera, encryption_key: bytes) -> None` : pour une caméra RTSP activée, `POST /v3/config/paths/replace/cam_<id>` avec `{"source": <url déchiffrée>, "sourceOnDemand": true}`, ou `add` si `replace` répond 404 ; sinon `POST /v3/config/paths/delete/cam_<id>`, un 404 étant ignoré ;
  - `async resync_all(cameras: list[Camera], encryption_key: bytes) -> None` : supprime les chemins configurés `cam_<n>` qui ne correspondent à aucune caméra RTSP activée, puis synchronise chaque caméra RTSP activée.
  
  Toute erreur réseau ou réponse 5xx donne un `WARNING` `"mediamtx sync of camera %s failed (%s)"` avec l'identifiant et le type d'erreur seulement, sans lever d'exception.
- `app.state.mediamtx`, créé dans `create_app`. Le `lifespan` appelle `resync_all` sur les caméras au démarrage. `create_camera`, `update_camera` et `delete_camera` appellent `sync_camera` **après** le commit.

Les tests utilisent `httpx.MockTransport`, qui enregistre les requêtes. Avant d'écrire le code, vérifier sur le vrai conteneur les noms des routes `replace`, `add`, `delete` et `list` (`/v3/config/paths/list`) de MediaMTX 1.22.1, et noter l'écart dans le registre s'il y en a un.

- [ ] **Étape 1 : tests qui échouent :**
  - `test_an_enabled_rtsp_camera_gets_a_path_with_its_decrypted_url` ;
  - `test_a_missing_path_is_added_after_replace_returns_404` ;
  - `test_disabling_or_switching_to_file_deletes_the_path` ;
  - `test_mediamtx_down_does_not_fail_the_camera_write` : `POST /api/v1/cameras` donne 201 avec un transport qui lève `httpx.ConnectError`, et `caplog` contient l'avertissement sans l'URL ;
  - `test_resync_removes_stale_paths_and_restores_missing_ones` ;
  - `test_basic_auth_uses_the_service_secret`.
- [ ] **Étape 2 :** `backend/.venv/bin/pytest tests/test_mediamtx_sync.py -q` : échec.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** `backend/.venv/bin/pytest -q` : tout passe.
- [ ] **Étape 5 :** commit `feat(backend): sync mediamtx paths with rtsp cameras`.

### Task 3: configuration MediaMTX, contrat OpenAPI et contrôle réel

**Fichiers :** modifier `docker-compose.yml`, `.env.example`, `infra/keycloak/smart-vision-realm.json`, `scripts/publish-loop.sh`, `backend/README.md`, `ai-engine/README.md` et `backend/app/core/settings.py` (CORS 5181) ; créer `backend/scripts/export_openapi.py`, `docs/architecture/openapi.json` et `backend/tests/test_openapi_contract.py`.

- [ ] **Étape 1 :** `test_committed_contract_matches_the_app` : `docs/architecture/openapi.json` est égal à `create_app(settings).openapi()`. L'export trie les clés et termine par un saut de ligne. Le test échoue, puis passe après `backend/.venv/bin/python scripts/export_openapi.py`.
- [ ] **Étape 2 :** compose, service `mediamtx` : `MTX_AUTHMETHOD: http`, `MTX_AUTHHTTPADDRESS: http://host.docker.internal:8001/internal/mediamtx/auth`, `MTX_API: "yes"`, port `127.0.0.1:9997:9997`, `MTX_WEBRTCALLOWORIGINS: http://localhost:5181`. `SV_MEDIAMTX_SECRET` va dans `.env.example`, à la racine et dans le backend. Le realm passe en 5181. `publish-loop.sh` lit `SV_MEDIAMTX_SECRET` (erreur claire s'il manque) et publie avec `smart-vision:$SV_MEDIAMTX_SECRET`.
- [ ] **Étape 3 : contrôle réel** (Docker, PostgreSQL, Keycloak, MediaMTX, API sur 8001) :
  1. générer les `.env` de développement ;
  2. `alembic upgrade head` ;
  3. créer une caméra RTSP par l'API ; `GET :9997/v3/config/paths/list` (Basic) montre `cam_<id>` ;
  4. publier sans identifiants (`ffmpeg ... rtsp://127.0.0.1:8554/cam_2`) : refusé ; avec le secret : accepté ;
  5. WHEP sur `cam_2` avec le jeton d'`operator` non attribué : 401 ; attribué : autre réponse que 401/403 ;
  6. redémarrer l'API : le chemin RTSP est recréé.
  
  Chaque résultat est noté dans le registre.
- [ ] **Étape 4 :** documentation. Dans le README du backend : MediaMTX, secret, endpoint interne, note Linux. Dans le README d'`ai-engine` : URL avec le secret. Dans `02-architecture.md` : corriger le nom du client `smart-vision-frontend`, remplacer Axios et Zustand par openapi-fetch (Zustand seulement si nécessaire) et retirer HLS en 9a.
- [ ] **Étape 5 :** commits `build: delegate mediamtx authorization to the backend`, `feat(backend): export the openapi contract`, `docs: document mediamtx authorization (phase 9a)`.

### Task 4: socle du frontend, session et coque (ECR-001, ECR-002)

**Fichiers :** créer `frontend/` en suivant la liste « Setup, once per project » du skill `asin-harness:ui`, cochée ligne par ligne dans le registre (Vite React TS, alias `@`, port 5181, Tailwind v4, shadcn radix-nova, thème ASIN et polices auto-hébergées, i18n fr/en, `src/lib/inputs.ts` et son test, TanStack Query, client généré depuis `../docs/architecture/openapi.json`, Playwright et axe, scripts de contrôle). Puis `src/api/client.ts`, `src/api/mappers.ts`, `src/auth/keycloak.ts` et `src/features/shell/`.

**Interfaces produites :**
- `src/auth/keycloak.ts` : `initAuth(): Promise<Keycloak>` (`onLoad: "login-required"`, `pkceMethod: "S256"`, sans `checkLoginIframe`) et `getToken(): Promise<string>` (`updateToken(30)` ; un échec signale l'expiration de session au store d'état de session).
- `src/api/client.ts` : client `openapi-fetch` typé par `src/api/schema.d.ts`, avec un middleware qui ajoute `Authorization: Bearer` et transforme une erreur `problem+json` en `ApiError { status, title, detail, fieldErrors }`.
- `src/api/mappers.ts` : `toMe(payload) -> MeView` (nom affiché, libellé du rôle en français par i18n, capacités `canManageCameras`).
- `src/features/shell/` : `AppLayout` (barre latérale et `Sheet` sous 768 px, entrées de navigation par rôle, rôle écrit dans l'en-tête, déconnexion), `SessionGate` (les états de ECR-002), `NotFoundPage`, et un `ErrorBoundary` par route.

- [ ] **Étape 1 : tests qui échouent** (Vitest) :
  - `toMe` pour chaque rôle, y compris « aucun rôle » ;
  - `ApiError` construit depuis un `problem+json` 422 avec `errors[].field` ;
  - `SessionGate` affiche « accès non autorisé » sur un 403 de `/me`, « service de connexion injoignable » quand `initAuth` échoue et « session expirée » quand `getToken` échoue ;
  - `getToken` n'appelle `updateToken` qu'une fois pour deux requêtes simultanées (pas de boucle).
- [ ] **Étape 2 :** `pnpm test` : échec.
- [ ] **Étape 3 :** implémenter selon ECR-001 et ECR-002.
- [ ] **Étape 4 :** les cinq preuves du skill `ui` pour ECR-001 et ECR-002, sorties collées. Les specs axe se connectent par le vrai Keycloak local avec les comptes de développement du realm. Revue des captures contre la section 0 de `ui.md`.
- [ ] **Étape 5 :** commits `build(frontend): scaffold the dashboard with the asin ui stack`, puis `feat(frontend): add keycloak session and app shell`.

### Task 5: liste des caméras (ECR-003)

**Fichiers :** `frontend/src/features/cameras/` (`CameraListPage`, `useCameras`, mappers et tests).

**Interfaces produites :** `cameraKeys = { list: (cursor) => ["cameras", "list", cursor], detail: (id) => ["cameras", "detail", id] }` ; `toCameraRow(payload) -> CameraRow` ; le curseur est dans l'URL (`?cursor=`).

- [ ] **Étape 1 : tests qui échouent :**
  - le mapper ne réexpose jamais une URL source ;
  - le bouton « Page suivante » porte le curseur dans l'URL ;
  - les actions d'écriture n'apparaissent que si `canManageCameras` ;
  - la désactivation passe par la confirmation (`AlertDialog`) puis par `DELETE`, la réactivation par `PATCH {is_enabled: true}`, et les deux invalident `cameraKeys.list`.
- [ ] **Étapes 2 à 4 :** RED, implémentation selon ECR-003 (table au-dessus de 768 px, cartes en dessous, quatre états), puis les cinq preuves et la revue des captures.
- [ ] **Étape 5 :** commit `feat(frontend): list and manage cameras`.

### Task 6: formulaire caméra (ECR-004)

**Fichiers :** `frontend/src/features/cameras/` (`CameraFormPage`, `cameraSchema.ts`, tests) ; `frontend/src/lib/inputs.ts`, enrichi des types projet `cameraCode`, `sourceUrl`, `integer` et `decimal` (section 7 de `ui.md`).

- [ ] **Étape 1 : tests qui échouent :**
  - le schéma zod porte chaque règle RM de ECR-004 en commentaire `RM-NNN` ;
  - une URL RTSP sans hôte est refusée ;
  - en édition, une URL vide n'envoie pas `source_url` ; un changement de type de source sans nouvelle URL est refusé côté client, comme côté serveur ;
  - le champ URL est masqué par défaut et le bouton « Afficher » le révèle ;
  - un 409 sur le code et un 422 avec `errors[].field` sont rattachés à leur champ ;
  - une seule soumission à la fois ;
  - après une création, la navigation mène au direct brut.
- [ ] **Étapes 2 à 4 :** RED, implémentation selon ECR-004, puis les cinq preuves et la revue des captures.
- [ ] **Étape 5 :** commit `feat(frontend): create and edit cameras`.

### Task 7: direct d'une caméra (ECR-005)

**Fichiers :** `frontend/src/features/cameras/live/` (`whep.ts`, `WhepPlayer.tsx`, `CameraLivePage.tsx`, tests) ; `VITE_MEDIAMTX_URL` (défaut `http://127.0.0.1:8889`, sans secret).

**Interfaces produites :**
- `whepConnect(url: string, token: string, pc: RTCPeerConnection, fetchImpl = fetch): Promise<WhepSession>` : transceiver vidéo `recvonly`, offre, attente de la fin de la collecte ICE (pas de trickle), `POST` `application/sdp` avec `Authorization: Bearer`, réponse appliquée. Une erreur `WhepError(kind: "unavailable" | "denied" | "network")` est levée pour 404, 401/403 ou toute autre erreur. `WhepSession.close()` envoie `DELETE` sur l'URL `Location` quand elle existe.
- `usePlayerState` : la machine à états des six états de ECR-005. Elle relance après une perte de connexion (1, 2, 4, 8, 16 puis 30 s) et après un flux indisponible (toutes les 15 s), seulement quand l'onglet est visible. Sur un refus, elle force un seul renouvellement du jeton, puis affiche « accès refusé ».

- [ ] **Étape 1 : tests qui échouent :**
  - `whepConnect` envoie le bon en-tête et le bon type, et classe 404, 401/403 et 500 ;
  - la machine à états ne relance pas quand l'onglet est caché, espace les relances comme prévu et ne fait qu'un renouvellement de jeton sur un refus ;
  - une caméra désactivée n'appelle jamais WHEP ;
  - le basculement annoté/brut change de chemin et met à jour `?stream=` ;
  - le texte de mode est celui de `ui.md`.
- [ ] **Étapes 2 à 4 :** RED, implémentation selon ECR-005, puis les cinq preuves et la revue des captures.
- [ ] **Étape 5 : contrôle de bout en bout** :
  1. pile complète, `publish-loop.sh` vers `cam_<id>` d'une caméra FILE, `ai-engine live` avec le secret ;
  2. connexion en `operator` attribué : le direct annoté s'affiche, le direct brut aussi ;
  3. connexion en `operator` non attribué : « caméra introuvable » ;
  4. arrêt d'`ai-engine` : « flux indisponible », puis reprise seule ;
  5. captures jointes.
- [ ] **Étape 6 :** commit `feat(frontend): watch a camera live over webrtc`, puis la documentation : `frontend/README.md` (installation pnpm, port 5181, comptes de développement, commandes de preuve) et l'état dans `README.md` ; commit `docs: document the dashboard (phase 9a)`.

## Après les tâches

Vérification avec la sortie réelle des commandes, revue de code (relecteur neuf, avec `react-reviewer` pour le frontend et le relecteur Python pour le backend), `/ponytail-review`, `/security` (authentification MediaMTX, endpoint interne, jeton dans le navigateur), puis `superpowers:finishing-a-development-branch` et une PR après accord.
