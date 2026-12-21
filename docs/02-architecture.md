# 2. Architecture technique

## 2.1 Principes

1. **La vidéo et les métadonnées suivent deux chemins séparés.** Les images transitent uniquement par MediaMTX (RTSP en entrée, WebRTC vers le navigateur). Le backend ne reçoit que des métadonnées : événements, états, compteurs.
2. **Les annotations sont incrustées côté serveur.** Le moteur IA dessine les boîtes sur l'image qu'il vient d'analyser et republie un flux annoté. La synchronisation entre image et détection est donc exacte par construction. Le choix « avec ou sans annotations » revient à choisir le flux brut ou le flux annoté.
3. **Un processus d'analyse par caméra.** Chaque processus a son propre contexte (tracking, classification, zones) : pas de mélange d'identifiants entre flux, et la panne d'une caméra reste isolée.
4. **Des modules séparés plutôt que des microservices.** Détection, tracking, comportement et parking sont des modules Python distincts avec des interfaces explicites, chaînés dans un même pipeline en mémoire. En faire des services réseau obligerait à faire circuler chaque image entre eux, pour une latence plus élevée et aucun bénéfice.
5. **Le moteur IA ne dépend pas du frontend.** Il fonctionne seul : il lit sa configuration et publie ses événements via le backend et Redis.
6. **Un modèle remplaçable.** Une interface `Detector` isole Ultralytics ; un autre détecteur (RF-DETR, D-FINE) se branche sans toucher au reste.

## 2.2 Diagramme d'architecture global

```mermaid
flowchart LR
    subgraph Sources
        IPCAM[Caméras IP / CCTV<br/>RTSP]
        WEBCAM[Webcam<br/>publisher FFmpeg]
        MP4[Fichier MP4<br/>publisher FFmpeg en boucle]
    end

    subgraph Streaming
        MTX[MediaMTX<br/>cam_ID : flux brut<br/>cam_ID_ai : flux annoté]
    end

    subgraph AI["ai-engine (Python 3.14)"]
        SUP[Superviseur]
        W1[Worker caméra 1<br/>Detector, Tracker,<br/>Behavior, Parking,<br/>Counting, Annotator]
        W2[Worker caméra N]
        SUP --> W1
        SUP --> W2
    end

    subgraph Data
        REDIS[(Redis<br/>Streams, pub/sub,<br/>heartbeats, état live)]
        PG[(PostgreSQL)]
        FS[(Volume médias<br/>captures, extraits)]
    end

    subgraph Backend["backend (FastAPI)"]
        API[API REST /api/v1]
        WS[WebSocket /ws]
        CONS[Consommateur<br/>d'événements]
        JOBS[Tâches planifiées<br/>agrégats, purge]
    end

    KC[Keycloak<br/>OIDC, JWT]
    NGINX[Nginx<br/>TLS, reverse proxy]
    FE[Frontend React<br/>dashboard]

    IPCAM -->|RTSP pull| MTX
    WEBCAM -->|RTSP publish| MTX
    MP4 -->|RTSP publish| MTX
    MTX -->|RTSP cam_ID| W1
    W1 -->|RTSP publish cam_ID_ai| MTX
    W1 -->|événements, états| REDIS
    W1 -->|JPEG, MP4| FS
    SUP -->|config caméras| API
    REDIS --> CONS
    CONS --> PG
    CONS --> WS
    API --> PG
    API -->|API de contrôle : chemins| MTX
    MTX -->|auth HTTP du lecteur| API
    JOBS --> PG
    JOBS --> FS
    FE --> NGINX
    NGINX --> API
    NGINX --> WS
    NGINX -->|WebRTC WHEP| MTX
    FE -->|login OIDC| KC
    API -->|JWKS| KC
```

## 2.3 Description des composants

Le cahier des charges liste 7 services. Ils se répartissent ainsi en composants déployables :

| Service du cahier des charges | Composant déployable | Module |
| --- | --- | --- |
| 1. AI Detection Engine | `ai-engine` | `detection/` |
| 2. Tracking Engine | `ai-engine` | `tracking/` |
| 3. Vehicle Behavior Engine | `ai-engine` | `behavior/` |
| 4. Parking Analysis Engine | `ai-engine` | `parking/`, `counting/` |
| 5. Video Streaming Engine | MediaMTX + `ai-engine` | `video/` (lecture, republication) |
| 6. Backend API | `backend` | `app/` |
| 7. Frontend Dashboard | `frontend` | `src/` |

### `ai-engine`

- **Superviseur** (`main.py`) : récupère la liste des caméras actives auprès du backend, lance un processus worker par caméra (`multiprocessing`, démarrage `spawn` pour la compatibilité CUDA), le redémarre en cas de plantage et applique les changements de configuration reçus par Redis pub/sub.
- **Worker caméra** : une boucle `lecture → détection → tracking → comportement → zones et comptage → annotation → publication`.
  - `video/` : lecture RTSP depuis MediaMTX avec OpenCV (backend FFmpeg), un thread de lecture qui ne garde que la dernière image (pas de retard accumulé), reconnexion avec attente exponentielle, sous-échantillonnage à la cadence d'analyse.
  - `detection/` : interface `Detector.detect(frame) -> Detections`, implémentation `UltralyticsDetector` (YOLO11 n/s/m, choix automatique CUDA ou CPU, demi-précision sur GPU), filtres de classes, de confiance et de surface minimale.
  - `tracking/` : `trackers.ByteTrackTracker` (algorithme ByteTrack), correspondance entre identifiant de tracker et session (UUID plus numéro d'affichage), historique de positions en mémoire (tampon circulaire), réassociation des véhicules stationnés.
  - `behavior/` : machine à états PARKED / DRIVING / STOPPED / UNKNOWN (section 2.6), estimation de vitesse.
  - `parking/` : zones et places (`supervision.PolygonZone`), occupation, stationnement interdit ou hors place.
  - `counting/` : lignes orientées (`supervision.LineZone`) avec déduplication par session.
  - `publishing/` : annotation (`supervision` : boîtes, libellés, couleurs par état), encodage H.264 par un sous-processus FFmpeg (`libx264` en `zerolatency` sur CPU, `h264_nvenc` sur GPU), publication RTSP vers `cam_ID_ai`, émission des événements vers Redis Streams, écriture des captures.
- Il n'expose aucune API publique. Son seul point d'entrée réseau est un endpoint `/metrics` interne (FPS, temps d'inférence, file d'attente) pour la supervision.

### `backend`

- FastAPI, Pydantic v2, SQLAlchemy 2 en asynchrone (`asyncpg`), Alembic, Uvicorn.
- Authentification : validation des JWT Keycloak (signature par JWKS mis en cache, `iss`, `aud`, `exp`), rôles lus dans le jeton, filtrage par caméra via `user_camera_access`.
- API REST `/api/v1` : caméras, zones, places, lignes, configurations IA, sessions de suivi, événements, alertes, statistiques, utilisateurs (miroir Keycloak et droits par caméra), journal d'audit. Erreurs au format RFC 9457 (`application/problem+json`), pagination par curseur.
- WebSocket `/ws` : authentifié par un jeton passé au premier message (pas dans l'URL), abonnement par caméra, diffusion des événements, alertes, compteurs et statuts. Protocole détaillé dans `backend/README.md` (codes de fermeture 4401 et 4403).
- Consommateur Redis Streams (groupe de consommateurs, acquittement après écriture en base) : persiste sessions, positions échantillonnées et événements, crée les alertes, diffuse sur WebSocket.
- Intégration MediaMTX :
  - à la création ou la modification d'une caméra, le backend crée le chemin `cam_ID` via l'API de contrôle de MediaMTX, avec l'URL RTSP déchiffrée ;
  - MediaMTX délègue l'autorisation des lecteurs au backend (`authMethod: http`), qui vérifie le jeton et le droit sur la caméra.
- Tâches planifiées : agrégats `camera_statistics` toutes les 5 minutes, calcul des statuts de caméra à partir des heartbeats, purge selon la politique de conservation. Elles tournent dans un processus `backend-worker` séparé de l'API.

### `frontend`

- React, TypeScript strict, Vite, Tailwind CSS, shadcn/ui, Lucide, React Router, TanStack Query (données REST), client typé openapi-fetch généré depuis le contrat `docs/architecture/openapi.json`, Recharts ; Zustand seulement si un état partagé hors TanStack Query l'exige (état live poussé par WebSocket).
- Lecteur vidéo : WebRTC via WHEP (`RTCPeerConnection` natif, une trentaine de lignes, sans bibliothèque), sans repli HLS en phase 9a.
- Éditeur de zones : canvas posé sur une capture de la caméra ; les coordonnées sont stockées **normalisées entre 0 et 1**, donc indépendantes de la résolution.
- Authentification : OIDC Authorization Code avec PKCE auprès de Keycloak, jeton conservé en mémoire, renouvellement silencieux.

### Infrastructure

- **MediaMTX** : ingestion RTSP et RTMP, distribution WebRTC (WHEP), API de contrôle, authentification HTTP déléguée.
- **PostgreSQL** : données persistantes (section 3).
- **Redis** : transport des événements (Streams), configuration (pub/sub), heartbeats (clés avec TTL), dernier état live par caméra pour les nouveaux clients WebSocket.
- **Keycloak** : realm `smart-vision`, client public `smart-vision-frontend` (PKCE), client confidentiel `smart-vision-ai-engine` (compte de service), 4 rôles.
- **Nginx** : TLS, en-têtes de sécurité, reverse proxy de `/api`, `/ws` et `/stream` (WHEP), service des fichiers statiques du frontend, limitation de débit sur `/api`.

## 2.4 Diagramme des flux de données

### Flux temps réel

```mermaid
sequenceDiagram
    autonumber
    participant CAM as Caméra / MP4
    participant MTX as MediaMTX
    participant AI as ai-engine (worker)
    participant R as Redis
    participant BE as backend
    participant PG as PostgreSQL
    participant FE as Navigateur

    CAM->>MTX: flux RTSP (cam_7)
    MTX->>AI: RTSP cam_7 (images natives)
    loop chaque image analysée (5 à 10 par seconde)
        AI->>AI: detect, track, classify, zones, lignes
        AI->>MTX: image annotée (RTSP cam_7_ai)
    end
    AI->>R: XADD events {VEHICLE_PARKED, session, zone}
    AI->>R: SET heartbeat:cam_7 (TTL 10 s)
    AI->>R: SET live:cam_7 (compteurs, toutes les secondes)
    R->>BE: XREADGROUP events
    BE->>PG: INSERT vehicle_events, UPDATE tracking_sessions
    BE->>FE: WebSocket {event, counters}
    BE->>R: XACK
    FE->>MTX: WHEP cam_7_ai (via Nginx)
    MTX->>BE: auth HTTP (jeton, caméra 7)
    BE-->>MTX: 200
    MTX-->>FE: WebRTC H.264
```

### Flux de configuration

```mermaid
sequenceDiagram
    participant ADM as Administrateur
    participant BE as backend
    participant PG as PostgreSQL
    participant R as Redis
    participant SUP as ai-engine (superviseur)
    participant W as worker caméra

    ADM->>BE: PUT /api/v1/cameras/7/ai-configuration
    BE->>BE: validation Pydantic, audit
    BE->>PG: nouvelle version ai_configurations
    BE->>R: PUBLISH config {camera_id: 7, version}
    R->>SUP: message
    SUP->>BE: GET /internal/cameras/7/runtime-config (compte de service)
    SUP->>W: nouvelle configuration (ou redémarrage si le modèle change)
```

### Événements émis par le moteur

Un événement n'est émis qu'à un **changement** (nouvelle session, changement d'état, franchissement, entrée ou sortie de zone, place libérée ou occupée), jamais à chaque image. Format (JSON dans Redis Streams) :

```json
{
  "schema_version": 1,
  "type": "VEHICLE_PARKED",
  "camera_id": 7,
  "session_id": "0b8f3c1e-5d2a-4b8e-9f71-2c4e8a9d6b10",
  "display_number": 12,
  "category": "car",
  "state": "PARKED",
  "previous_state": "STOPPED",
  "confidence": 0.94,
  "bbox": [0.412, 0.287, 0.468, 0.351],
  "zone_id": 3,
  "parking_space_id": 41,
  "occurred_at": "2026-12-04T17:42:10.250Z",
  "snapshot_path": "cam_7/2026/12/04/0b8f3c1e_parked.jpg"
}
```

Positions : le worker envoie un point par seconde et par session active, groupé en un message par caméra (`positions` stream), plus un point à chaque changement d'état.

## 2.5 Interactions YOLO11, ByteTrack, FastAPI, React, PostgreSQL

```mermaid
flowchart TB
    F[Image BGR<br/>OpenCV] --> D[Detector YOLO11<br/>boîtes, classes, confiances]
    D --> T[ByteTrackTracker<br/>tracker_id par boîte]
    T --> S[SessionRegistry<br/>tracker_id vers session UUID<br/>et numéro d'affichage]
    S --> H[Historique de positions<br/>fenêtre glissante]
    H --> B[BehaviorClassifier<br/>état par session]
    B --> Z[ZoneManager et LineCounter<br/>zone, place, franchissement]
    Z --> A[Annotator<br/>image annotée vers MediaMTX]
    Z --> E[EventEmitter<br/>changements vers Redis]
    E --> API[FastAPI<br/>consommateur]
    API --> DB[(PostgreSQL)]
    API --> WSK[WebSocket]
    WSK --> UI[React<br/>compteurs, événements, alertes]
    DB --> REST[REST /api/v1]
    REST --> UI
```

- **YOLO11** produit, par image, des boîtes, des classes et des scores. Il ne connaît ni le temps ni l'identité.
- **ByteTrack** associe les boîtes d'une image à l'autre (filtre de Kalman et association en deux passes, détections à haute puis à faible confiance) et rend un `tracker_id`. Un `tracker_id` peut être recyclé après la perte d'un véhicule : c'est pourquoi `SessionRegistry` crée sa propre session UUID.
- **Le classifieur** ne dépend que de l'historique des positions : il fonctionne avec n'importe quel détecteur ou tracker.
- **FastAPI** ne voit jamais d'image. Il persiste, agrège, autorise et diffuse.
- **React** affiche la vidéo depuis MediaMTX et les données depuis FastAPI (REST pour l'historique, WebSocket pour le direct).
- **PostgreSQL** conserve l'historique, la configuration et les agrégats.

## 2.6 Algorithme de classification comportementale

Il est indépendant de YOLO. Pour chaque session, à chaque image analysée :

1. **Point de référence** : le point bas-centre de la boîte, lissé par moyenne mobile exponentielle (alpha 0,5), pour absorber l'instabilité des boîtes d'une image à l'autre.
2. **Normalisation** : les déplacements sont divisés par la hauteur moyenne de la boîte. Ainsi, « 1,0 » vaut « une hauteur de véhicule », quelle que soit la distance à la caméra (la perspective est absorbée sans calibration).
3. **Vitesse** : sur une fenêtre glissante `W` (2 s par défaut), combinaison du déplacement normalisé du point lissé et de la variation relative de taille de la boîte, `hypot(déplacement / hauteur, |ln(h_fin / h_début)|) / durée`, avec la durée réelle écoulée (horodatages des images, pas leur nombre). Le second terme capte le mouvement en profondeur : un véhicule qui s'éloigne dans l'axe de la caméra bouge peu dans l'image mais sa boîte rétrécit (constaté en phase 5 sur une vidéo d'autoroute en téléobjectif).
4. **Immobilité** : un véhicule est immobile si sa vitesse reste sous `still_speed` **et** si son point reste dans un rayon `still_radius` autour de son point d'ancrage d'immobilité. Ce second critère évite qu'une dérive lente soit prise pour de l'immobilité. `still_since` est l'instant où l'immobilité a commencé.
5. **Qualité** : taux de détection sur la fenêtre (images où la session a été vue, divisées par les images analysées).

```mermaid
stateDiagram-v2
    [*] --> UNKNOWN
    UNKNOWN --> DRIVING: âge >= min_observation et vitesse > move_speed pendant move_confirm
    UNKNOWN --> PARKED: âge >= min_observation et immobile depuis park_time
    DRIVING --> STOPPED: immobile depuis stop_confirm
    STOPPED --> DRIVING: vitesse > move_speed pendant move_confirm
    STOPPED --> PARKED: immobile depuis park_time (park_time_in_zone dans une place ou zone de stationnement)
    PARKED --> DRIVING: vitesse > move_speed pendant move_confirm
    DRIVING --> UNKNOWN: qualité < min_quality
    STOPPED --> UNKNOWN: qualité < min_quality
```

Paramètres par défaut, ajustables par caméra (`ai_configurations`) :

| Paramètre | Défaut | Rôle |
| --- | --- | --- |
| `min_observation` | 1,5 s | Âge minimal d'une session avant toute classification |
| `move_speed` | 0,25 hauteur/s | Seuil de mouvement |
| `still_speed` | 0,08 hauteur/s | Seuil d'immobilité (inférieur à `move_speed` : hystérésis) |
| `still_radius` | 0,15 hauteur | Rayon de tolérance autour de l'ancrage d'immobilité |
| `move_confirm` | 1,0 s | Durée de confirmation du mouvement |
| `stop_confirm` | 1,0 s | Durée de confirmation de l'arrêt |
| `park_time` | 60 s | Temps d'immobilisation pour PARKED hors place |
| `park_time_in_zone` | 20 s | Temps d'immobilisation pour PARKED dans une place ou une zone de stationnement |
| `lost_tolerance` | 3 s | Durée pendant laquelle une session perdue garde son état |
| `reid_window` | 60 s | Fenêtre de réassociation d'un véhicule PARKED disparu |
| `reid_radius` | 0,3 hauteur | Distance maximale entre une nouvelle piste et le point de stationnement d'une session en attente |
| `min_quality` | 0,4 | Taux de détection minimal sur la fenêtre |

**Distinction entre STOPPED et PARKED** : un véhicule arrêté à un feu ou dans un embouteillage reste STOPPED tant que son immobilité dure moins que `park_time`, généralement bien plus long qu'un cycle de feu. Dans une zone de circulation, `park_time_in_zone` ne s'applique pas. Un véhicule déjà immobile à son apparition (vidéo démarrée sur un parking plein) passe directement de UNKNOWN à PARKED au bout de `park_time`.

**Occultation et réidentification** :

- ByteTrack garde une piste perdue pendant `lost_tolerance` (tampon `lost_track_buffer`) et la reprend si le véhicule réapparaît.
- Au-delà, une session PARKED perdue est mise en attente pendant `reid_window`. Si une nouvelle piste de même catégorie apparaît à moins de `reid_radius` de son point de stationnement, elle reprend la session existante au lieu d'en créer une. C'est le cas typique d'un piéton ou d'un camion qui masque une voiture garée.
- Une session DRIVING perdue au-delà de `lost_tolerance` est close (VEHICLE_EXITED si elle était près d'un bord ou d'une zone de sortie).

Cette réassociation reste **géométrique**. Une réidentification par apparence (embeddings) est une évolution prévue via l'interface `Reidentifier`.

**Vitesse réelle** : la vitesse en km/h nécessite une calibration de la caméra (homographie à partir de 4 points au sol de dimensions connues). C'est prévu comme évolution : le champ `calibration` existe sur `cameras`, et `SpeedEstimator` utilise l'homographie si elle est présente, sinon la vitesse normalisée.

## 2.7 Sécurité

| Sujet | Mesure |
| --- | --- |
| Authentification | Keycloak (OIDC, PKCE), JWT RS256 validés par l'API, durée de vie courte (5 min) et jeton de renouvellement |
| Mots de passe | Gérés par Keycloak (Argon2), jamais par l'application |
| Tentatives de connexion | Détection de force brute de Keycloak ; limitation de débit Nginx sur `/api` |
| Autorisation | Rôle et accès par caméra vérifiés **dans chaque endpoint**, 404 sur une caméra non autorisée |
| Identifiants RTSP | Chiffrés en AES-256-GCM, clé fournie par OpenBao (variable d'environnement en développement), jamais renvoyés par l'API, masqués dans les journaux par un filtre de logging |
| Flux vidéo | Lecture WebRTC autorisée par le backend (jeton et droit sur la caméra), publication et API de contrôle réservées au secret de service ; ports RTSP de MediaMTX non exposés hors du réseau interne |
| Injection SQL | SQLAlchemy avec paramètres liés uniquement ; colonnes de tri en liste blanche |
| Transport | TLS sur Nginx ; réseau interne Docker ou NetworkPolicy Kubernetes entre services |
| Audit | `system_logs` : acteur, action, cible, résultat, adresse IP, sans données personnelles dans le message |
| Secrets | `.env` hors du dépôt, `.env.example` sans valeurs ; OpenBao en production |

## 2.8 Structure définitive des dossiers

```
smart-vision/
├── ai-engine/
│   ├── pyproject.toml
│   ├── smart_vision_ai/
│   │   ├── main.py                 # superviseur
│   │   ├── worker.py               # pipeline d'une caméra
│   │   ├── config/                 # modèles Pydantic de configuration, chargement
│   │   ├── video/                  # camera_reader.py, reconnect.py
│   │   ├── detection/              # detector.py (interface), ultralytics_detector.py
│   │   ├── tracking/               # tracker.py, sessions.py, trajectory.py
│   │   ├── behavior/               # classifier.py, movement.py, speed.py
│   │   ├── parking/                # zones.py, occupancy.py
│   │   ├── counting/               # lines.py
│   │   └── publishing/             # annotator.py, stream_writer.py, events.py, snapshots.py
│   └── tests/
│       ├── fixtures/               # courtes vidéos et trajectoires de référence
│       └── ...
├── backend/
│   ├── pyproject.toml
│   ├── alembic.ini
│   ├── migrations/
│   ├── app/
│   │   ├── main.py
│   │   ├── core/                   # settings, sécurité JWT, chiffrement, logging
│   │   ├── db.py                   # engine et session SQLAlchemy
│   │   ├── models/                 # modèles SQLAlchemy
│   │   ├── schemas/                # schémas Pydantic
│   │   ├── api/v1/                 # routeurs par ressource
│   │   ├── services/               # logique métier (alertes, statistiques, mediamtx)
│   │   ├── websocket/
│   │   └── workers/                # consommateur Redis, agrégats, purge
│   └── tests/
├── frontend/
│   ├── package.json
│   └── src/
│       ├── api/                    # client openapi-fetch généré, mappers, WHEP
│       ├── auth/                   # session keycloak-js
│       ├── components/             # ui/ (shadcn, non modifié) et composants partagés
│       ├── features/<feature>/     # écrans, hooks et tests par fonctionnalité (shell, cameras)
│       ├── hooks/
│       ├── lib/                    # types de champs, utilitaires
│       ├── locales/                # fr (source), en
│       └── styles/                 # thème (jetons de couleur et polices)
├── infrastructure/
│   ├── docker/                     # Dockerfiles et variantes CPU / GPU
│   ├── nginx/
│   ├── mediamtx/
│   ├── keycloak/                   # export du realm de développement
│   └── k8s/                        # manifestes Kustomize (phase 11)
├── scripts/                        # démarrage local, publication d'un MP4 en boucle
├── docker-compose.yml
├── docker-compose.gpu.yml          # surcharge GPU NVIDIA
├── .gitlab-ci.yml                  # phase 11
├── .env.example
├── README.md
└── docs/
```

Écart avec l'exemple du cahier des charges : pas de dossier `backend/app/repositories/`. La session SQLAlchemy 2 joue déjà ce rôle, et une couche supplémentaire n'apporterait que de l'indirection. On l'ajoutera si une seconde source de données apparaît.

## 2.9 Prérequis matériels et logiciels

### Logiciels

| Composant | Version |
| --- | --- |
| OS serveur | Ubuntu Server 24.04 LTS |
| Python | 3.14 (Python système en local, image `python:3.14-slim` dans les conteneurs) |
| PyTorch | 2.15 (CPU ou CUDA 12.x) |
| Ultralytics | 8.4.x (YOLO11) |
| supervision / trackers | 0.32.x / 2.7.x |
| OpenCV | 4.x (`opencv-python-headless`) |
| FFmpeg | 6 ou plus récent |
| Node.js | 22 LTS |
| PostgreSQL | 16 ou 17 |
| Redis | 7 |
| MediaMTX | 1.22.x |
| Keycloak | 26.x |
| Docker / Compose | 27 ou plus récent / v2 |
| GPU (optionnel) | Pilote NVIDIA 550 ou plus récent, NVIDIA Container Toolkit |

### Matériel

Les cadences ci-dessous sont des **estimations à mesurer en phase 11** (tests de performance), pas des engagements.

| Profil | Configuration | Capacité visée |
| --- | --- | --- |
| Développement (ta machine) | 8 cœurs, 22 Go de RAM, sans GPU | 1 à 2 caméras, YOLO11n en 640 px, environ 5 images analysées par seconde |
| Petit site, CPU | 16 cœurs, 32 Go de RAM, SSD 1 To | 2 à 4 caméras, YOLO11n |
| Production, GPU | 16 à 32 cœurs, 64 Go de RAM, NVIDIA L4 24 Go ou RTX 4000 Ada 20 Go, SSD 2 To ou plus | 15 à 25 caméras en 1080p, YOLO11s à 10 images analysées par seconde, décodage et encodage matériels NVDEC et NVENC |

Stockage des médias : le volume dépend de la conservation. Il faut compter environ 50 à 200 Ko par capture, et environ 1 à 2 Mo par extrait de 10 s.

## 2.10 Déploiement

- **Développement local sans Docker** : PostgreSQL, Redis, MediaMTX et Keycloak via `docker compose up` (dépendances seules), puis `ai-engine`, `backend` et `frontend` lancés en natif (environnement virtuel Python `.venv`, `npm run dev`).
- **Serveur Ubuntu unique** : `docker compose up -d`, avec `docker-compose.gpu.yml` si un GPU est présent.
- **Production** (phase 11) : Kubernetes on-premises, images construites par GitLab CI et poussées dans Harbor, volumes Longhorn pour PostgreSQL et les médias, placement sur le cluster mutualisé (services standards) avec isolation par namespace, nœuds GPU étiquetés pour `ai-engine`.

## 2.11 Écarts assumés avec le cahier des charges

| Cahier des charges | Retenu | Raison |
| --- | --- | --- |
| Python 3.11 | Python 3.14 | Décision du porteur de projet ; toutes les dépendances publient des wheels 3.14, et NumPy 2.5 exige déjà Python 3.12 ou plus |
| Git et GitHub | GitLab et GitLab CI | Standard de l'infrastructure cible |
| Docker Compose comme déploiement | Compose pour le développement et un site unique ; Kubernetes, Harbor et Longhorn pour la production | Standard de l'infrastructure on-premises cible |
| JWT et mots de passe Argon2id gérés par l'application | Keycloak émet les JWT et hache les mots de passe ; l'API les valide | Pile de référence de l'infrastructure cible ; pas de gestion de mots de passe maison |
| Tables `users` et `roles` portant l'authentification | Miroir léger de Keycloak, sans secrets, plus `user_camera_access` | Keycloak est la source de vérité des identités |
| ByteTrack via Supervision | `trackers.ByteTrackTracker` (même algorithme, même éditeur) | `sv.ByteTrack` a été retiré de Supervision à partir de la 0.31 |
| 7 services indépendants | 4 composants déployables, modules séparés dans `ai-engine` | Éviter de faire transiter les images entre services |
| Table `vehicle_detections` image par image | Pas de stockage par image ; `tracking_sessions` (un véhicule suivi) et `tracking_positions` (échantillonnée à 1 par seconde) | Environ 43 millions de lignes par jour et par caméra sinon |
| YOLO11 comme seul modèle | YOLO11 par défaut, derrière une interface `Detector` ; RF-DETR (Apache-2.0) prêt en alternative | Licence AGPL-3.0 d'Ultralytics (risque R1) |

Écarts de la phase 8 avec la conception ci-dessus :

- **Cadence du flux annoté** : `cam_ID_ai` ne contient que les images analysées, à la cadence d'analyse (10 images par seconde par défaut), et non la cadence native prévue en 1.4. Redessiner les dernières boîtes sur les images intermédiaires les décalerait des véhicules en mouvement. Le flux brut `cam_ID` reste disponible à la cadence native.
- **Autorisation des lecteurs** : en phase 8, MediaMTX n'exigeait aucune authentification et n'écoutait que sur `127.0.0.1`. La phase 9a a levé cet écart : le backend crée les chemins et MediaMTX lui délègue chaque autorisation (`authMethod: http`).
- **Coupure de caméra** (limite connue, à traiter en phase 10 avant l'envoi des événements au backend) : pendant une coupure, le temps continue de courir. À la reprise, les véhicules perdus depuis plus de 3 s ferment leur session et leurs places émettent `PARKING_FREED`, puis `PARKING_OCCUPIED` une vingtaine de secondes plus tard, alors que rien n'a bougé. Il faudra traiter une coupure plus longue que la tolérance de perte comme une pause.

Points de sécurité reportés :

- **Phase 9** : contrôle du schéma et de l'hôte des URL fournies par le backend. MediaMTX en est désormais aussi consommateur (chemins `cam_<id>` des caméras RTSP) : la liste d'hôtes autorisés reste à faire.
- **Phase 10** : nouvelle vérification périodique des sessions de lecture établies (expiration du jeton, rôle retiré dans Keycloak, compte désactivé) ; aujourd'hui seuls la désactivation, la suppression d'une caméra et le retrait d'un droit coupent une lecture en cours.
- **Phase 11** : image MediaMTX depuis Harbor, épinglée par empreinte ; protocoles inutiles désactivés (RTMP, HLS, SRT) ; configuration ICE réelle au lieu de `webrtcAdditionalHosts` ; NetworkPolicy limitant l'accès à MediaMTX au backend et à `ai-engine` ; TLS sur RTSP et WebRTC ; poids YOLO fournis hors ligne dans l'image ; identifiants RTSP et secret de service hors de la ligne de commande de FFmpeg (visible par `ps`) et filtrage de sa sortie d'erreur.
- **Phase 11** : `/internal/*` jamais relayé par Nginx, port du backend joignable seulement depuis MediaMTX ; `limit_req` sur `/stream` ; dans le hook, lecture seule de l'utilisateur au lieu de sa création ou mise à jour à chaque appel.
