# Phase 7 : backend, plan d'implémentation

> **Pour l'exécution :** sous-skill requis, `superpowers:executing-plans` (ou `superpowers:subagent-driven-development`). Les étapes utilisent des cases à cocher (`- [ ]`).

**Objectif :** une API FastAPI `/api/v1` et un WebSocket `/ws`, adossés à PostgreSQL, qui gèrent caméras, zones, places, lignes et configurations IA, exposent sessions, événements et alertes, et appliquent les rôles Keycloak et l'accès par caméra.

**Architecture :** FastAPI avec SQLAlchemy 2 asynchrone (asyncpg). Le schéma vient d'une seule migration Alembic écrite à la main (partitions, index partiels). Les JWT Keycloak sont validés via le JWKS mis en cache, et l'utilisateur local est créé ou mis à jour à chaque requête. La diffusion WebSocket reste dans le processus de l'API jusqu'à la phase 10.

**Stack :** Python 3.14, FastAPI 0.165, SQLAlchemy 2.1, asyncpg 0.32, Alembic 1.20, pydantic-settings 2.16, PyJWT 2.15 (crypto), cryptography 51, pytest 9 et pytest-asyncio 1.5, httpx 0.29.

**Spécification :** `docs/02-architecture.md` (§2.3 backend, §2.4 événements, §2.7 sécurité), `docs/03-modele-donnees.md`, `docs/01-analyse-fonctionnelle.md` (§1.2 rôles). Cadrage validé le 2026-12-07 (Q1 à Q6).

## Contraintes globales

- Python 3.14 du système, venv `backend/.venv`, sans uv ; `requirements.lock` produit par `pip freeze`.
- PostgreSQL 17 (Compose, port 5433), base de test `smart_vision_test` ; aucun SQLite.
- Keycloak 26.4 (Compose, port 8180), realm `smart-vision`, audience `smart-vision-api`, rôles du realm `SUPER_ADMIN`, `ADMIN`, `SUPERVISOR`, `OPERATOR`, `AI_ENGINE` lus dans `realm_access.roles`.
- Toutes les routes sous `/api/v1`, sauf `/ws`. Erreurs au format RFC 9457 (`application/problem+json` avec `type`, `title`, `status`, `detail`).
- Une caméra non autorisée renvoie **404**, jamais 403.
- Identifiants RTSP chiffrés en AES-256-GCM avec la clé `SV_ENCRYPTION_KEY` (32 octets, base64) ; jamais renvoyés, jamais journalisés.
- Pagination par curseur opaque (`?cursor=&limit=`, `limit` 50 par défaut, 200 au maximum), réponse `{"items": [...], "next_cursor": str | null}`.
- Coordonnées des polygones normalisées dans [0, 1], au moins 3 points (mêmes règles que `ai-engine/smart_vision_ai/parking/layout.py`).
- Identifiants, journaux et messages d'erreur en anglais ; documentation en français ; pas de tiret cadratin ni d'emoji.
- Commits Conventional Commits, sans attribution, uniquement sur demande de l'utilisateur.

## Matrice des droits

| Action | SUPER_ADMIN | ADMIN | SUPERVISOR | OPERATOR | AI_ENGINE |
| --- | --- | --- | --- | --- | --- |
| Lire caméras, zones, places, lignes, config IA | toutes | ses caméras | ses caméras | ses caméras | toutes |
| Créer une caméra | oui | oui (accès accordé au créateur) | non | non | non |
| Modifier ou désactiver une caméra, écrire zones, places, lignes, config IA | toutes | ses caméras | non | non | non |
| Supprimer définitivement une caméra | oui | non | non | non | non |
| Lire sessions, positions, événements, alertes | toutes | ses caméras | ses caméras | ses caméras | non |
| Acquitter ou résoudre une alerte | toutes | ses caméras | ses caméras | non | non |
| Attribuer des caméras à un utilisateur, lire le journal d'audit | oui | non | non | non | non |

Une action interdite sur une caméra accessible renvoie 403 ; sur une caméra inaccessible, 404.

## Structure des fichiers

```
backend/
├── pyproject.toml, requirements.lock, alembic.ini, README.md
├── migrations/env.py, migrations/versions/0001_initial_schema.py
├── app/
│   ├── main.py              # create_app(), gestionnaires d'erreurs RFC 9457
│   ├── core/settings.py     # Settings (pydantic-settings, préfixe SV_)
│   ├── core/security.py     # TokenVerifier (JWKS), Principal
│   ├── core/crypto.py       # encrypt_secret / decrypt_secret
│   ├── core/problems.py     # ProblemError et ses sous-classes
│   ├── core/pagination.py   # encode_cursor / decode_cursor, Page
│   ├── db.py                # engine, session_factory, get_session
│   ├── models/              # un module par agrégat
│   ├── schemas/             # schémas Pydantic par ressource
│   ├── api/deps.py          # current_user, require_roles, camera_for
│   ├── api/v1/              # health, me, cameras, layout, ai_configurations, history, alerts, users, audit
│   ├── services/audit.py    # record(session, actor, action, target, outcome, ip, details)
│   └── websocket/hub.py, websocket/route.py
└── tests/                   # conftest (base de test, clé RSA de test, client), un fichier par routeur
```

## Points d'attention pour la relecture

1. Un jeton signé par une autre clé, expiré, avec un autre `iss` ou un autre `aud` doit renvoyer 401 avec un corps problem+json (tests de la tâche 3).
2. Un `kid` inconnu doit forcer **un seul** rechargement du JWKS (rotation de clés Keycloak), pas un rechargement par requête (test de la tâche 3).
3. Un curseur falsifié ou illisible doit renvoyer 400, pas 500 (test de la tâche 7).
4. Une URL RTSP avec identifiants ne doit apparaître ni dans une réponse ni dans un journal (tests de la tâche 4, qui inspectent la réponse et `caplog`).
5. Un abonnement WebSocket à une caméra non autorisée doit être refusé sans révéler si la caméra existe (test de la tâche 9).

---

### Tâche 1 : squelette, configuration, santé, erreurs RFC 9457

**Fichiers :** créer `backend/pyproject.toml`, `app/main.py`, `app/core/settings.py`, `app/core/problems.py`, `app/db.py`, `app/api/v1/health.py`, `tests/conftest.py`, `tests/test_health.py`, `backend/README.md`, `.gitignore` du backend (`.venv/`, `__pycache__/`, `.pytest_cache/`).

**Interfaces produites :**
- `Settings` : `database_url: str`, `keycloak_issuer: str`, `keycloak_audience: str = "smart-vision-api"`, `jwks_url: str | None = None` (par défaut `{issuer}/protocol/openid-connect/certs`), `encryption_key: SecretStr`, `cors_origins: list[str] = ["http://localhost:5173"]` ; préfixe d'environnement `SV_`, lecture de `backend/.env`.
- `create_app(settings: Settings | None = None) -> FastAPI`.
- `get_session() -> AsyncIterator[AsyncSession]` (dépendance FastAPI).
- `ProblemError(status: int, title: str, detail: str | None = None)` avec `NotFound`, `Forbidden`, `Unauthorized`, `BadRequest`, `Conflict` ; un gestionnaire qui les sérialise en problem+json, plus les gestionnaires de `RequestValidationError` (422) et `HTTPException`.

- [ ] **Étape 1 : tests en échec**
  - `test_health_reports_database_up` : `GET /api/v1/health` donne 200 et `{"status": "ok", "database": "up"}`.
  - `test_unknown_route_is_a_problem_document` : `GET /api/v1/nope` donne 404, `content-type` qui commence par `application/problem+json`, `body["status"] == 404`.
  - `conftest.py` : `SV_DATABASE_URL` pointe sur `smart_vision_test` ; une fixture de session lance `alembic upgrade head` (à partir de la tâche 2) puis vide les tables entre les tests (`TRUNCATE ... RESTART IDENTITY CASCADE`) ; client `httpx.AsyncClient(transport=ASGITransport(app))`.
- [ ] **Étape 2 :** `.venv/bin/pytest -q` échoue (module `app` absent).
- [ ] **Étape 3 :** implémenter. Le contrôle de santé exécute `SELECT 1`.
- [ ] **Étape 4 :** `.venv/bin/pytest -q`, 2 tests verts.

### Tâche 2 : schéma PostgreSQL (migration 0001) et modèles

**Fichiers :** `alembic.ini`, `migrations/env.py` (asynchrone, URL lue dans `Settings`), `migrations/versions/0001_initial_schema.py`, `app/models/*.py`, `tests/test_schema.py`.

Les tables et les index sont ceux de `docs/03-modele-donnees.md`, plus `retention_policies`. Décisions que la doc ne tranche pas :
- `roles` est alimentée par la migration avec les 4 rôles humains et `AI_ENGINE` ; `users.role_id` reflète le rôle principal du jeton (priorité SUPER_ADMIN, ADMIN, SUPERVISOR, OPERATOR, AI_ENGINE).
- `tracking_positions` et `vehicle_events` sont partitionnées `BY RANGE` (`recorded_at`, `occurred_at`), avec la clé primaire `(id, recorded_at)` ou `(id, occurred_at)`. La fonction SQL `create_monthly_partition(parent regclass, month date)` crée `<parent>_yYYYYmMM` si elle n'existe pas ; la migration l'appelle pour le mois courant et les deux suivants, et crée une partition `DEFAULT` pour ne jamais perdre une insertion.
- `alerts.event_id` est une référence logique, sans clé étrangère, parce que PostgreSQL exige la clé de partition dans la cible ; même principe que `parking_spaces.occupied_by_session_id`.
- `retention_policies` est alimentée avec les durées par défaut de §3.6.
- Contraintes `CHECK` sur toutes les colonnes à liste fermée (statuts, types).

- [ ] **Étape 1 : tests en échec**
  - `test_migration_creates_all_tables` : l'ensemble des tables de `information_schema.tables` contient les 15 tables.
  - `test_positions_go_to_their_monthly_partition` : une position insérée à la date du jour se retrouve dans `tracking_positions_y{YYYY}m{MM}` (requête sur `tableoid::regclass`).
  - `test_only_one_current_ai_configuration_per_camera` : une deuxième ligne `is_current` pour la même caméra lève `IntegrityError`.
  - `test_downgrade_then_upgrade` : `alembic downgrade base` puis `upgrade head` passe.
- [ ] **Étape 2 :** les tests échouent.
- [ ] **Étape 3 :** écrire la migration en `op.execute` et `op.create_table`, puis les modèles déclaratifs (`Mapped[...]`) qui la reflètent ; pas d'autogénération.
- [ ] **Étape 4 :** les tests passent.

### Tâche 3 : authentification JWT Keycloak et utilisateur courant

**Fichiers :** `app/core/security.py`, `app/api/deps.py`, `app/api/v1/me.py`, `tests/test_auth.py`, `tests/conftest.py` (clé de test).

**Interfaces produites :**
- `Principal(subject: UUID, username: str, display_name: str, roles: frozenset[str])`, avec `is_super_admin` et `is_service`.
- `TokenVerifier(jwks_url, issuer, audience)` et `async verify(token: str) -> Principal`, qui lève `Unauthorized`. JWKS en cache ; un `kid` inconnu déclenche au plus un rechargement toutes les 30 s. Algorithme RS256 uniquement.
- `current_user` (dépendance) donne `CurrentUser(principal, user: User)` : lit `Authorization: Bearer`, crée ou met à jour la ligne `users` (`keycloak_id`, `username`, `display_name`, `role_id`, `last_seen_at`).
- `require_roles(*roles) -> Depends`, qui renvoie 403 si aucun rôle ne correspond.
- `async accessible_camera_ids(session, user) -> set[int] | None`, où `None` signifie toutes les caméras (SUPER_ADMIN et AI_ENGINE).
- `async camera_for(camera_id, user, session) -> Camera`, qui renvoie 404 si la caméra est absente ou non accessible.
- Fixtures de test : `rsa_key`, `make_token(roles, sub=..., **claims)`, un JWKS servi par un `TokenVerifier` dont la récupération HTTP est remplacée.

- [ ] **Étape 1 : tests en échec**
  - `GET /api/v1/me` sans jeton donne 401 en problem+json.
  - Un jeton valide `OPERATOR` donne 200 avec `{"username", "display_name", "roles": ["OPERATOR"], "camera_ids": []}` et crée une ligne `users`. Un second appel avec un autre `name` met à jour `display_name` sans dupliquer la ligne.
  - Paramétrés, avec 401 attendu : jeton expiré, `iss` différent, `aud` différent, signé par une autre clé, `alg: none`, jeton illisible.
  - Rotation de clés : un jeton signé par une nouvelle clé de `kid` inconnu passe après un seul rechargement ; deux jetons de `kid` inconnu à la suite ne déclenchent qu'un seul appel JWKS.
- [ ] **Étape 2 :** les tests échouent.
- [ ] **Étape 3 :** implémenter avec `jwt.PyJWKClient` ou un cache maison sur `httpx` (le plus court qui satisfait le test de rotation).
- [ ] **Étape 4 :** les tests passent.

### Tâche 4 : caméras, chiffrement RTSP, audit

**Fichiers :** `app/core/crypto.py`, `app/services/audit.py`, `app/schemas/cameras.py`, `app/api/v1/cameras.py`, `tests/test_crypto.py`, `tests/test_cameras.py`.

**Interfaces produites :**
- `encrypt_secret(plain: str, key: bytes) -> bytes` (nonce de 12 octets et texte chiffré AES-GCM) et `decrypt_secret(blob: bytes, key: bytes) -> str`.
- `CameraCreate(code, name, source_type: Literal["RTSP","FILE","WEBCAM"], source_url: str, location=None, description=None, camera_type=None, width=None, height=None, fps=None)`. `CameraUpdate` reprend les mêmes champs, tous optionnels, plus `is_enabled`. `CameraRead` ne contient **pas** `source_url`, mais `host`, c'est-à-dire l'hôte et le port extraits de l'URL sans identifiants.
- Routes : `GET /cameras` (paginée, filtrée par accès), `POST /cameras` (201, accès accordé au créateur s'il est ADMIN), `GET/PATCH /cameras/{id}`, `DELETE /cameras/{id}` (désactivation, 204), `DELETE /cameras/{id}?permanent=true` (SUPER_ADMIN, suppression en cascade).
- `async record(session, *, actor: User | None, action: str, target_type: str, target_id: str, outcome: str, ip: str | None, details: dict | None = None)`.

- [ ] **Étape 1 : tests en échec**
  - Le chiffrement aller-retour rend la valeur d'origine ; deux chiffrements de la même valeur diffèrent ; un octet modifié lève une erreur.
  - Un ADMIN crée `rtsp://user:secret@10.0.0.5:554/stream` : 201, `host == "10.0.0.5:554"`, `"secret"` absent du corps et de `caplog.text`, une ligne `system_logs` `CAMERA_CREATED` avec le résultat `SUCCESS`.
  - Un OPERATOR qui `POST` reçoit 403. Un OPERATOR sans accès qui `GET /cameras/{id}` reçoit 404. Un OPERATOR avec accès reçoit 200.
  - `GET /cameras` d'un ADMIN ne liste que ses caméras ; celui d'un SUPER_ADMIN les liste toutes.
  - `DELETE` donne 204, la caméra est toujours lue avec `is_enabled == false`. `?permanent=true` par un ADMIN donne 403, par un SUPER_ADMIN donne 204 et la caméra disparaît avec ses zones.
  - Un code en doublon donne 409.
- [ ] **Étapes 2 à 4 :** rouge, implémentation, vert.

### Tâche 5 : zones, places, lignes de comptage

**Fichiers :** `app/schemas/layout.py`, `app/api/v1/layout.py`, `tests/test_layout_api.py`.

**Interfaces :** `Polygon = list[tuple[float, float]]` validé (au moins 3 points, valeurs dans [0, 1]). Routes sous `/cameras/{camera_id}/` : `zones`, `spaces`, `lines`, avec `GET` (liste), `POST`, `PATCH /{id}`, `DELETE /{id}`. Lecture pour tout rôle ayant accès à la caméra ; écriture pour SUPER_ADMIN et ADMIN. Une place qui référence une zone d'une autre caméra donne 422. Le statut d'une place n'est modifiable que vers ou depuis `UNAVAILABLE` (les autres valeurs viendront du moteur en phase 10). `GET /cameras/{id}/layout` renvoie `{"zones", "spaces", "restricted_grace_seconds": 10}` au format exact lu par `ai-engine` (`load_layout`).

- [ ] **Étape 1 : tests en échec**
  - Création d'une zone PARKING, puis d'une place dans cette zone : 201 pour les deux.
  - Un polygone de 2 points donne 422 ; une coordonnée de 1,2 donne 422.
  - Une place rattachée à la zone d'une autre caméra donne 422.
  - `PATCH` d'une place vers `OCCUPIED` donne 422 ; vers `UNAVAILABLE`, 200.
  - Un SUPERVISOR qui `POST` une zone reçoit 403.
  - `GET /layout` : le JSON, écrit dans un fichier, est accepté par `smart_vision_ai.parking.layout.load_layout`. Le test importe le paquet `ai-engine` s'il est installé, sinon il compare au schéma de `ai-engine/examples/parking_layout.json`.
- [ ] **Étapes 2 à 4 :** rouge, implémentation, vert.

### Tâche 6 : configurations IA versionnées

**Fichiers :** `app/schemas/ai_configurations.py`, `app/api/v1/ai_configurations.py`, `tests/test_ai_configurations.py`.

**Interfaces :** `AiConfigurationWrite(model_name: Literal["yolo11n","yolo11s","yolo11m"], detection: DetectionSettings, behavior: BehaviorSettings, display: DisplaySettings)`, avec les champs et les bornes repris de `UltralyticsDetector` et `BehaviorConfig` dans `ai-engine` (par exemple `confidence` dans ]0, 1[, `still_speed < move_speed`). Routes : `GET /cameras/{id}/ai-configuration` (configuration courante de la caméra, sinon la configuration globale, sinon les valeurs par défaut, avec `source: "camera" | "global" | "default"`), `PUT /cameras/{id}/ai-configuration` (nouvelle version, l'ancienne passe `is_current = false`), `GET /cameras/{id}/ai-configuration/history`, `GET/PUT /ai-configuration` (configuration globale, SUPER_ADMIN).

- [ ] **Étape 1 : tests en échec**
  - Sans configuration, `GET` donne `source == "default"` et les valeurs par défaut d'`ai-engine` (`confidence` 0,35, `park_time` 60, `park_time_in_zone` 20).
  - Deux `PUT` à la suite donnent `version` 1 puis 2 ; l'historique liste 2 versions et une seule est courante.
  - `still_speed >= move_speed` donne 422.
  - Un OPERATOR qui `PUT` reçoit 403.
- [ ] **Étapes 2 à 4 :** rouge, implémentation, vert.

### Tâche 7 : historique (sessions, positions, événements) et pagination

**Fichiers :** `app/core/pagination.py`, `app/schemas/history.py`, `app/api/v1/history.py`, `tests/test_pagination.py`, `tests/test_history.py`.

**Interfaces :** `encode_cursor(values: tuple) -> str` (JSON en base64 url-safe) et `decode_cursor(cursor: str) -> tuple`, qui lève `BadRequest`. Routes : `GET /sessions?camera_id=&state=&category=&from=&to=&open=` (tri `first_seen_at DESC, id`), `GET /sessions/{id}`, `GET /sessions/{id}/positions`, `GET /events?camera_id=&event_type=&session_id=&from=&to=` (tri `occurred_at DESC, id`). Tout est filtré par `accessible_camera_ids`. Les tests insèrent leurs lignes directement en base, avec des données de test et non une démonstration.

- [ ] **Étape 1 : tests en échec**
  - 120 sessions sur une caméra : trois pages de 50, 50 et 20 en suivant `next_cursor`, sans doublon ni trou, et `next_cursor` nul sur la dernière.
  - `cursor=garbage` donne 400 en problem+json ; `limit=500` donne 422.
  - Un OPERATOR ne voit que les sessions de ses caméras ; `GET /sessions/{id}` d'une autre caméra donne 404.
  - Les filtres `state=PARKED` et `from`/`to` réduisent bien le résultat.
  - Les positions d'une session sont triées par `recorded_at`.
- [ ] **Étapes 2 à 4 :** rouge, implémentation, vert.

### Tâche 8 : alertes, attribution des caméras, journal d'audit

**Fichiers :** `app/api/v1/alerts.py`, `app/api/v1/users.py`, `app/api/v1/audit.py`, les schémas associés, `tests/test_alerts.py`, `tests/test_users.py`.

**Interfaces :** `GET /alerts?status=&camera_id=` (paginée), `POST /alerts/{id}/acknowledge` (seulement depuis NEW), `POST /alerts/{id}/resolve` (depuis NEW ou ACKNOWLEDGED), avec `acknowledged_by/at` et `resolved_by/at`, 409 sur une transition invalide. `GET /users` et `PUT /users/{id}/cameras` (`{"camera_ids": [...]}`, remplacement complet) pour SUPER_ADMIN ; `GET /audit` (paginé, SUPER_ADMIN). Chaque transition d'alerte et chaque attribution sont journalisées. Chaque transition d'alerte appelle `hub.publish(camera_id, {"type": "ALERT_UPDATED", ...})` (tâche 9).

- [ ] **Étape 1 : tests en échec**
  - Un SUPERVISOR acquitte puis résout : 200 deux fois, avec les horodatages et les auteurs renseignés. Un second acquittement donne 409.
  - Un OPERATOR qui acquitte reçoit 403 ; une alerte d'une caméra inaccessible donne 404.
  - Un SUPER_ADMIN attribue `[c1]` à un opérateur, qui voit ensuite `c1` dans `GET /cameras` ; une attribution vers `[]` lui retire l'accès.
  - Un ADMIN qui appelle `GET /audit` reçoit 403.
- [ ] **Étapes 2 à 4 :** rouge, implémentation, vert.

### Tâche 9 : WebSocket `/ws`

**Fichiers :** `app/websocket/hub.py`, `app/websocket/route.py`, `tests/test_websocket.py`.

**Interfaces :** `Hub` avec `async publish(camera_id: int, message: dict)`, `register(socket, camera_ids)` et `unregister(socket)`, une seule instance par application (`app.state.hub`). Protocole :
- le client envoie d'abord `{"type": "auth", "token": "..."}`, faute de quoi la connexion est fermée avec le code 4401 au bout de 5 s ;
- le serveur répond `{"type": "ready"}` ;
- le client envoie `{"type": "subscribe", "camera_ids": [...]}`, et le serveur répond `{"type": "subscribed", "camera_ids": [ids autorisés]}` : les identifiants non autorisés ou inexistants sont silencieusement retirés de la liste ;
- les messages publiés pour une caméra ne vont qu'à ses abonnés.

- [ ] **Étape 1 : tests en échec** (avec `starlette.testclient.TestClient.websocket_connect`)
  - Un jeton invalide au premier message ferme la connexion avec le code 4401.
  - Un OPERATOR abonné à `[c1, c2, 999]` avec accès à `c1` seulement reçoit `subscribed` `[c1]`.
  - Un acquittement d'alerte sur `c1` produit `ALERT_UPDATED` chez l'abonné de `c1`, et rien chez un abonné de `c2`.
- [ ] **Étapes 2 à 4 :** rouge, implémentation, vert.

### Tâche 10 : vérification de bout en bout et documentation

- [ ] Lancer `uvicorn app.main:app --port 8001` avec la base `smart_vision` migrée.
- [ ] Obtenir un vrai jeton Keycloak pour `admin` (client `smart-vision-dev-cli`), créer une caméra, une zone et une place, lire `/layout`, puis vérifier qu'un jeton `operator` sans accès reçoit 404 sur cette caméra.
- [ ] Ouvrir `/docs` (OpenAPI) et vérifier que toutes les routes y figurent.
- [ ] Rédiger `backend/README.md` en français (installation, `.env`, migration, tests, comptes de développement), mettre à jour le `README.md` racine (état) et `docs/02-architecture.md` (référence logique `alerts.event_id`, partition `DEFAULT`, protocole WebSocket).
- [ ] Lancer `.venv/bin/pytest -q` en entier, puis faire une relecture du code (`asin-harness:python-reviewer`) et `/security` (le backend touche à l'authentification et à l'exposition d'API) ; proposer le commit.
