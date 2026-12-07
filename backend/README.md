# backend

API de Smart Vision (FastAPI, PostgreSQL) : caméras, zones et places, configurations IA, historique des véhicules, alertes, droits par caméra et WebSocket temps réel. Les comptes et les rôles viennent de Keycloak.

## Prérequis

- Python 3.14 (Python système), Docker Compose.
- PostgreSQL 17 et Keycloak 26.4 démarrés depuis la racine du dépôt :

```bash
cp .env.example .env   # puis renseigner les deux mots de passe
docker compose up -d
```

## Installation

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.lock
.venv/bin/pip install -e ".[dev]" --no-deps
cp .env.example .env   # reprendre POSTGRES_PASSWORD et générer SV_ENCRYPTION_KEY
.venv/bin/alembic upgrade head
```

`SV_ENCRYPTION_KEY` chiffre les URL RTSP (AES-256-GCM) : 32 octets en base64 (`openssl rand -base64 32`). La perdre rend illisibles les URL déjà enregistrées. En production, elle vient d'OpenBao.

## Lancer l'API

```bash
.venv/bin/uvicorn app.main:app_factory --factory --host 127.0.0.1 --port 8001
```

Documentation interactive : <http://127.0.0.1:8001/docs>.

## Comptes de développement

Le realm `smart-vision` (fichier `infra/keycloak/smart-vision-realm.json`) est importé au premier démarrage de Keycloak. Il contient un utilisateur par rôle : `super-admin`, `admin`, `supervisor`, `operator`. Le mot de passe de chacun est `dev-` suivi de son nom. Ces comptes et le secret du client `smart-vision-ai-engine` sont réservés au développement.

Obtenir un jeton en ligne de commande (client `smart-vision-dev-cli`, développement uniquement) :

```bash
curl -s -d client_id=smart-vision-dev-cli -d grant_type=password -d username=admin -d password=dev-admin \
  http://127.0.0.1:8180/realms/smart-vision/protocol/openid-connect/token
```

## Règles appliquées

- Toutes les routes sont sous `/api/v1` et exigent un jeton `Authorization: Bearer` émis par Keycloak : signature RS256, `iss`, `aud=smart-vision-api` et expiration vérifiés.
- Un utilisateur autre que SUPER_ADMIN ne voit que les caméras qui lui sont attribuées ; une caméra non autorisée répond 404.
- Les erreurs suivent la RFC 9457 (`application/problem+json`).
- Les listes sont paginées par curseur : `?limit=` (50 par défaut, 200 au maximum) et `?cursor=` (valeur `next_cursor` de la page précédente).
- L'URL RTSP n'est jamais renvoyée ; l'API n'expose que l'hôte et le port (`host`).
- Chaque création, modification, suppression, attribution et traitement d'alerte est inscrit dans `system_logs` (`GET /api/v1/audit`, SUPER_ADMIN).
- `GET /api/v1/cameras/{id}/layout` renvoie les zones et les places au format lu par `ai-engine --zones`.

## Flux vidéo (MediaMTX)

`docker compose up -d` lance MediaMTX 1.22.1 en réseau `host`, sur 127.0.0.1 uniquement : RTSP 8554 (TCP), HLS 8888, WebRTC 8889, API de contrôle 9997. L'API de contrôle exécute des commandes et renvoie les mots de passe des caméras : elle n'est jamais exposée, et MediaMTX ne l'ouvre qu'au backend (utilisateur `backend-api`, secret `SV_MEDIAMTX_API_SECRET`).

- **Chemins.** Chaque caméra active a un chemin `cam_{id}` (flux brut), créé, remplacé ou supprimé par l'API à chaque création, modification, activation, désactivation et suppression, puis recréé au démarrage de l'API. Le moteur publie `cam_{id}_ai` (flux annoté), déclaré une fois pour toutes dans `infra/mediamtx/mediamtx.yml`. Si MediaMTX redémarre, il faut redémarrer l'API pour recréer les chemins `cam_{id}` (resynchronisation périodique prévue en phase 10).
- **Sources.** `RTSP` : URL `rtsp://` ou `rtsps://`, lue par MediaMTX en TCP. `FILE` : nom relatif d'un `.mp4` du dossier `media/videos` (sans `..`, sans espace), diffusé en boucle par FFmpeg. `WEBCAM` est refusé (422) en attendant le moteur local.
- **Test de connexion.** `POST /api/v1/cameras/{id}/test` (ADMIN, SUPER_ADMIN) renvoie `{"ready", "tracks", "detail"}` d'après ce que MediaMTX reçoit réellement.
- **Autorisation.** MediaMTX demande l'accord de `POST /internal/mediamtx/auth` pour chaque lecture, publication et appel de l'API de contrôle. Cette route interne ne répond qu'aux adresses de `SV_MEDIAMTX_HOOK_CLIENTS` (127.0.0.1 et ::1 par défaut) ; le proxy ne doit pas la publier.
  - une personne ne lit que `cam_{id}_ai`, en WebRTC ou HLS, avec son jeton Keycloak et un droit sur la caméra ; le flux brut lui est toujours refusé, et chaque refus est inscrit dans `system_logs` (`STREAM_ACCESS`) ;
  - le moteur (rôle AI_ENGINE) lit `cam_{id}` et publie `cam_{id}_ai` avec l'utilisateur RTSP `ai-engine` et un **ticket** : FFmpeg tronque les identifiants RTSP à 127 caractères, bien moins qu'un JWT. Le moteur échange son jeton contre un ticket par `POST /api/v1/cameras/{id}/stream-ticket` (`{"action": "read"}` ou `"publish"`) : signé HMAC-SHA256 avec `SV_STREAM_TICKET_SECRET` (qui ne quitte jamais le backend), lié à une caméra et à un sens, valable 60 s ;
  - la source `FILE` publie `cam_{id}` avec l'utilisateur `file-source` et un mot de passe propre à la caméra, dérivé de `SV_MEDIAMTX_PUBLISH_SECRET` ;
  - un refus répété est inscrit au plus une fois par minute et par chemin.

Les trois secrets sont distincts, d'au moins 32 caractères parmi `A-Z a-z 0-9 _ -` (`openssl rand -hex 24`) ; l'API refuse de démarrer sinon.

Caméra simulée pour les essais : `docker compose --profile sim up -d camera-sim` sert `media/videos/parking.mp4` en boucle sur `rtsp://sim:<CAMERA_SIM_PASSWORD>@127.0.0.1:8654/parking` (mot de passe dans le `.env` racine).

## WebSocket `/ws`

1. Le client envoie d'abord `{"type": "auth", "token": "<jeton>"}` (jamais dans l'URL). Sans ce message valide dans les 5 s, la connexion est fermée avec le code 4401 (4403 si le jeton n'a aucun rôle Smart Vision).
2. Le serveur répond `{"type": "ready"}`.
3. Le client envoie `{"type": "subscribe", "camera_ids": [1, 2]}`. Le serveur répond `{"type": "subscribed", "camera_ids": [...]}` avec les seules caméras autorisées ; un nouvel abonnement remplace le précédent.
4. Le serveur pousse ensuite les messages des caméras suivies, pour l'instant `ALERT_UPDATED`. Les événements du moteur arriveront en phase 10. `{"type": "ping"}` reçoit `{"type": "pong"}`.

## Tests

```bash
.venv/bin/pytest
```

Les tests utilisent la vraie base PostgreSQL `smart_vision_test` (créée par Compose), recréée à chaque session. Les jetons sont signés par une clé RSA de test : Keycloak n'est pas nécessaire. Un test vérifie que l'export `/layout` est accepté par `ai-engine` ; il est sauté si `ai-engine/.venv` n'existe pas.
