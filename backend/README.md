# backend

API de Smart Vision (FastAPI, PostgreSQL) : caméras, zones et places, configurations IA, historique des véhicules, alertes, droits par caméra et WebSocket temps réel. Les comptes et les rôles viennent de Keycloak.

## Prérequis

- Python 3.14 (Python système), Docker Compose.
- PostgreSQL 17, Keycloak 26.4 et MediaMTX 1.22 démarrés depuis la racine du dépôt :

```bash
cp .env.example .env   # puis renseigner les deux mots de passe et SV_MEDIAMTX_SECRET
docker compose up -d
```

## Installation

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.lock
.venv/bin/pip install -e ".[dev]" --no-deps
cp .env.example .env   # reprendre POSTGRES_PASSWORD et SV_MEDIAMTX_SECRET, générer SV_ENCRYPTION_KEY
.venv/bin/alembic upgrade head
```

`SV_ENCRYPTION_KEY` chiffre les URL RTSP (AES-256-GCM) : 32 octets en base64 (`openssl rand -base64 32`). La perdre rend illisibles les URL déjà enregistrées. En production, elle vient d'OpenBao.

## Lancer l'API

```bash
.venv/bin/uvicorn app.main:app_factory --factory --host 127.0.0.1 --port 8001
```

Documentation interactive : <http://127.0.0.1:8001/docs>.

## Contrat OpenAPI

`docs/architecture/openapi.json` est le contrat dont le frontend génère son client. Après toute modification de l'API, le régénérer avec `.venv/bin/python scripts/export_openapi.py` : un test échoue tant qu'il n'est pas à jour.

## MediaMTX

MediaMTX délègue chaque action (publication, lecture, API de contrôle) à `POST /internal/mediamtx/auth`, appelé sur `http://host.docker.internal:8001`. L'API doit donc tourner pour que MediaMTX accepte quoi que ce soit.

- `SV_MEDIAMTX_SECRET` : même valeur dans `.env` à la racine et dans `backend/.env`, au moins 24 caractères. Il entre dans des URL RTSP : le générer avec `openssl rand -hex 32` (pas de `/`, `+` ni `=`). L'utilisateur `smart-vision` avec ce secret a tous les droits.
- Lecture de `cam_<id>` ou `cam_<id>_ai` (WHEP, `Authorization: Bearer <jeton>`) : un rôle Smart Vision, un droit sur la caméra et une caméra activée.
- Tout le reste répond 401, y compris l'API de contrôle (`127.0.0.1:9997`) sans identifiants : `MTX_AUTHHTTPEXCLUDE` est vidé dans `docker-compose.yml`.
- `/internal/mediamtx/auth` n'est pas sous `/api/v1`, n'apparaît pas dans le contrat et ne doit jamais être exposé hors du réseau interne.
- Chaque écriture d'une caméra RTSP activée crée ou retire son chemin `cam_<id>` par l'API de contrôle, et le démarrage de l'API resynchronise tous les chemins. Un redémarrage de MediaMTX seul les laisse absents jusqu'au prochain démarrage de l'API. Les caméras FILE et WEBCAM et les chemins `_ai` attendent un publieur.

Sous Linux, `extra_hosts` fait pointer `host.docker.internal` vers l'hôte, mais l'appel arrive par le pont Docker et non par `127.0.0.1` : l'API doit écouter sur la passerelle de ce pont, jamais sur `0.0.0.0` (elle exposerait `/internal/mediamtx/auth` au réseau). Par exemple `--host 172.17.0.1` pour le pont par défaut, ou la passerelle du réseau compose : `docker network inspect smart-vision_default --format '{{(index .IPAM.Config 0).Gateway}}'`.

Chaque désactivation ou suppression d'une caméra, et chaque retrait d'un droit (`PUT /api/v1/users/{id}/cameras`), ferme aussi par l'API de contrôle les lectures en cours de `cam_<id>` et `cam_<id>_ai` : le hook n'est consulté qu'à l'ouverture d'une session. Les publieurs et le compte de service ne sont pas coupés. Un refus du hook est journalisé (action, chemin, protocole, IP, motif), jamais l'utilisateur, le mot de passe ni le jeton.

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
