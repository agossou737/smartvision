# Phase 8 : gestion des caméras, plan d'implémentation

> **Pour l'exécution :** sous-skill requis, `superpowers:executing-plans`. Les étapes utilisent des cases à cocher (`- [ ]`).

**Objectif :** une caméra RTSP ou un fichier MP4 déclaré dans l'API devient un flux `cam_ID` dans MediaMTX. Un worker `ai-engine` lit ce flux, l'analyse et republie `cam_ID_ai` en H.264. Le worker se reconnecte seul quand la source tombe. Toute lecture et toute publication sont autorisées par le backend.

**Architecture :**
- Le backend pilote MediaMTX par son API de contrôle (`/v3/config/paths/...`) à chaque changement de caméra, et resynchronise tous les chemins au démarrage.
- MediaMTX délègue l'autorisation au backend (`authMethod: http`, `POST /internal/mediamtx/auth`).
- Le worker reprend la logique image par image de `process_video`, extraite dans une classe réutilisable, entre un lecteur RTSP qui ne garde que la dernière image et un publieur FFmpeg.

**Stack :** MediaMTX 1.22.1 (image `bluenviron/mediamtx:1.22.1-ffmpeg`), FFmpeg 8 (hôte), OpenCV 5.1 (backend FFmpeg), httpx (backend et worker), le reste comme en phase 7.

**Spécification :** `docs/02-architecture.md` (§2.3 `ai-engine` et `backend`, §2.4 flux temps réel, §2.7 flux vidéo), `docs/01-analyse-fonctionnelle.md` (F6), `docs/04-risques.md` (R10). Cadrage validé le 2026-12-07 (Q1 à Q5).

## Contraintes globales

- Le chemin brut s'appelle `cam_{id}`, le chemin annoté `cam_{id}_ai`. Aucun autre chemin n'est servi.
- MediaMTX en développement : `network_mode: host`, toutes les adresses liées à `127.0.0.1`, RTSP en TCP seul (`rtspTransports: [tcp]`), RTMP et SRT désactivés, API sur `127.0.0.1:9997` exclue de l'autorisation déléguée (`authHTTPExclude: [{action: api}]`), métriques désactivées.
- Ports : RTSP 8554, HLS 8888, WebRTC 8889 (UDP 8189). Caméra simulée : 8654.
- L'endpoint d'autorisation répond **401** quand `user`, `password` et `token` sont tous vides, pour que MediaMTX réclame des identifiants (mesuré : sinon le client passe sans en fournir). Le jeton est lu dans le champ `token` (mot de passe RTSP ou en-tête `Bearer`).
- Règles d'autorisation :
  - un humain ne peut que lire `cam_{id}_ai`, en `webrtc` ou en `hls`, s'il a le droit sur la caméra ;
  - `AI_ENGINE` peut lire `cam_{id}` et publier `cam_{id}_ai` ;
  - la source FILE publie `cam_{id}` avec l'utilisateur `file-source` et le secret `SV_MEDIAMTX_PUBLISH_SECRET` ;
  - tout le reste reçoit 403, y compris `playback` et un humain qui lit `cam_{id}`.
- Caméra FILE : `source_url` est un chemin relatif au dossier `media/videos`, sans `..`, sans chemin absolu, avec l'extension `.mp4`, et le fichier doit exister dans `SV_MEDIA_DIR`. MediaMTX le lit sous `/media/videos` (montage en lecture seule).
- Caméra WEBCAM : refusée en 422 (`webcam sources are not supported yet`), report noté dans la doc.
- Identifiants et jetons : jamais dans un journal. Les URL passées à OpenCV et à FFmpeg sont masquées dans tout message d'erreur (`rtsp://***@hôte/chemin`).
- Python 3.14, venv par composant, identifiants en anglais, documentation en français, pas de tiret cadratin, commits uniquement sur demande.

## Points d'attention pour la relecture

1. Une demande d'autorisation sans identifiant doit recevoir 401, jamais 200 (test de la tâche 2).
2. Un jeton humain valide qui lit `cam_{id}` (le flux brut) doit être refusé, même avec le droit sur la caméra (test de la tâche 2).
3. MediaMTX arrêté pendant une création de caméra : la caméra est enregistrée, passe en statut `ERROR` avec un détail lisible, et le prochain démarrage du backend recrée le chemin (tests de la tâche 3).
4. Une source qui disparaît puis revient : le worker se reconnecte sans redémarrer et republie `cam_{id}_ai` (test de la tâche 5 et vérification de la tâche 8).
5. Un chemin FILE `../../etc/passwd` ou `/etc/passwd` doit être refusé en 422 (test de la tâche 3).

---

### Task 1: MediaMTX et caméra simulée dans Docker Compose

**Fichiers :** `docker-compose.yml` (services `mediamtx` et `camera-sim`, ce dernier dans le profil `sim`), `infra/mediamtx/mediamtx.yml`, `infra/camera-sim/mediamtx.yml`, `.env.example` (`MEDIAMTX_PUBLISH_SECRET`, `CAMERA_SIM_PASSWORD`), `media/videos/.gitkeep`, `.gitignore` (`media/videos/*`, sauf `.gitkeep`).

- `mediamtx` : image `bluenviron/mediamtx:1.22.1-ffmpeg`, `network_mode: host`, volume `./media/videos:/media/videos:ro`, configuration ci-dessus, `authHTTPAddress: http://127.0.0.1:8001/internal/mediamtx/auth`, `paths: {}` (tous les chemins viennent de l'API).
- `camera-sim` : seconde instance MediaMTX jouant une caméra IP, avec l'authentification interne `sim` / `${CAMERA_SIM_PASSWORD}`, RTSP sur `127.0.0.1:8654`, un chemin `parking` alimenté par `runOnInit` (FFmpeg en boucle sur `media/videos/parking.mp4`, `-c copy`).
- [ ] Vérifier : `docker compose --profile sim up -d`, puis `ffprobe -rtsp_transport tcp rtsp://sim:<mot de passe>@127.0.0.1:8654/parking` liste une piste h264 1280x720, et le même appel sans mot de passe échoue.

### Task 2: autorisation déléguée par MediaMTX

**Fichiers :** `backend/app/api/internal/mediamtx.py`, `backend/app/core/settings.py` (`mediamtx_publish_secret: SecretStr`), `backend/tests/test_mediamtx_auth.py`.

**Interfaces :** `POST /internal/mediamtx/auth`, avec un corps `{ip, user, password, token, action, path, protocol, id, query}` (champs supplémentaires ignorés). Réponse 204 si l'accès est autorisé, 401 si aucun identifiant n'est fourni ou si le jeton est invalide, 403 sinon. Route hors de `/api/v1` : elle ne doit pas être publiée par Nginx. Chaque refus d'un jeton valide est inscrit dans `system_logs` avec le résultat `DENIED`, l'action et le chemin, sans le jeton.

- [ ] **Étape 1 : tests en échec**
  - `test_no_credentials_is_challenged` : 401.
  - `test_an_operator_with_access_reads_the_annotated_stream` : `read` de `cam_{id}_ai` en `webrtc`, puis en `hls`, donne 204.
  - `test_an_operator_cannot_read_the_raw_stream` : `read` de `cam_{id}` donne 403, et une ligne `DENIED` est journalisée.
  - `test_an_operator_without_access_is_refused` : 403.
  - `test_humans_cannot_publish_or_play_back` : `publish` de `cam_{id}_ai` et `playback` donnent 403.
  - `test_the_ai_engine_reads_raw_and_publishes_annotated` : `read` de `cam_{id}` en `rtsp` et `publish` de `cam_{id}_ai` donnent 204, et `publish` de `cam_{id}` donne 403.
  - `test_the_file_source_publishes_with_the_shared_secret` : `user=file-source` avec le bon secret, `publish` de `cam_{id}`, donne 204 ; avec un mauvais secret, 401 ; sur `cam_{id}_ai`, 403.
  - `test_unknown_paths_are_refused` : `other`, `cam_x` et `cam_1_raw` donnent 403.
  - `test_an_invalid_token_is_unauthorized` : 401.
- [ ] **Étapes 2 à 4 :** rouge, implémentation, vert. Le secret est comparé avec `hmac.compare_digest`.

### Task 3: synchronisation des chemins, sources FILE, test de connexion

**Fichiers :** `backend/app/services/mediamtx.py`, `backend/app/api/v1/cameras.py`, `backend/app/schemas/cameras.py`, `backend/app/main.py` (lifespan), `backend/app/core/settings.py` (`mediamtx_api_url = "http://127.0.0.1:9997"`, `media_dir: Path`, `mediamtx_media_dir = "/media/videos"`, `mediamtx_rtsp_url = "rtsp://127.0.0.1:8554"`), `backend/tests/test_camera_streams.py`.

**Interfaces :**
- `MediaMTXClient(api_url, *, transport=None)`, avec `async put_path(name: str, conf: dict)` (création, ou remplacement si le chemin existe), `async delete_path(name: str)` (un 404 est ignoré) et `async path_state(name: str) -> dict | None`. Ces méthodes lèvent `MediaServerError` en cas d'erreur réseau ou de réponse 5xx.
- `path_conf(camera, settings) -> dict` :
  - RTSP : `{"source": <url déchiffrée>, "rtspTransport": "tcp", "sourceOnDemand": false}` ;
  - FILE : `{"runOnInit": "ffmpeg -re -stream_loop -1 -i /media/videos/<fichier> -c copy -f rtsp -rtsp_transport tcp rtsp://file-source:<secret>@127.0.0.1:$RTSP_PORT/$MTX_PATH", "runOnInitRestart": true}`.
- `async sync_camera(camera, app) -> None` : `put_path` si la caméra est active, `delete_path` sinon. En cas de `MediaServerError` : `status = "ERROR"` et `status_detail = "media server unreachable"`. En cas de succès : `status = "CONNECTING"` et `status_detail = None`.
- Lifespan : au démarrage, `sync_camera` de toutes les caméras ; une erreur ne bloque pas le démarrage.
- Routes : la création, la modification, la désactivation et la suppression appellent `sync_camera`, ou `delete_path` pour une suppression définitive. `POST /cameras/{id}/test` (SUPER_ADMIN, ADMIN) renvoie `{"ready": bool, "tracks": [...], "detail": str | null}` à partir de `path_state`, et 503 en problem+json si MediaMTX est injoignable.

- [ ] **Étape 1 : tests en échec** (MediaMTX simulé par un `httpx.MockTransport` qui enregistre les appels)
  - La création d'une caméra RTSP envoie `POST /v3/config/paths/add/cam_{id}` avec la source déchiffrée et `rtspTransport: tcp` ; la caméra est en `CONNECTING`.
  - La désactivation envoie `DELETE /v3/config/paths/delete/cam_{id}` ; la suppression définitive aussi.
  - Une modification de `source_url` remplace le chemin.
  - Avec MediaMTX injoignable, la création donne quand même 201, avec `status == "ERROR"` et `status_detail == "media server unreachable"` ; au redémarrage de l'application (lifespan) avec MediaMTX revenu, le chemin est recréé et la caméra repasse en `CONNECTING`.
  - FILE : `parking.mp4` présent dans un `media_dir` temporaire donne 201 et un `runOnInit` qui contient `/media/videos/parking.mp4` ; `../../etc/passwd`, `/etc/passwd`, `absent.mp4` et `video.avi` donnent 422.
  - WEBCAM donne 422.
  - `POST /test` renvoie `ready` et `tracks` lus dans `GET /v3/paths/get/cam_{id}` ; un OPERATOR reçoit 403 ; MediaMTX injoignable donne 503.
- [ ] **Étapes 2 à 4 :** rouge, implémentation, vert. Les tests existants des caméras continuent de passer (MediaMTX simulé injecté par la fixture `app`).

### Task 4: extraction de la logique image par image d'`ai-engine`

**Fichiers :** `ai-engine/smart_vision_ai/pipeline.py`, `ai-engine/smart_vision_ai/process_video.py`, `ai-engine/tests/test_pipeline.py`.

**Interfaces :** `FramePipeline(detector, *, tracker, behavior, lost_tolerance, show_confidence, layout, width, height)`, avec `process(image, timestamp) -> FrameResult(annotated, events: list[dict], inference_ms: float)`, `close(timestamp) -> list[TrackSession]` et l'attribut `parking` (pour les compteurs). `process_video` devient une boucle de lecture et d'écriture autour de `FramePipeline`.

- [ ] Refactoring à comportement constant : les 75 tests d'`ai-engine` passent avant et après.
- [ ] Nouveau test `test_pipeline_emits_the_same_events_as_process_video` : le détecteur à voiture immobile de `test_process_video`, 50 images, et les mêmes événements que le fichier JSONL.

### Task 5: lecteur RTSP avec dernière image et reconnexion

**Fichiers :** `ai-engine/smart_vision_ai/video/live_reader.py`, `ai-engine/tests/test_live_reader.py`.

**Interfaces :** `LiveReader(url_factory: Callable[[], str], *, open_capture=cv2.VideoCapture, backoff=(1, 2, 4, 8, 16, 30), clock=time.monotonic)`, utilisable comme gestionnaire de contexte. Un thread lit en continu et garde la dernière image. `latest(timeout: float) -> Frame | None` ne renvoie que des images nouvelles, avec des index croissants. L'attribut `connected` est un booléen, `reconnections` un entier. `url_factory` est rappelée à chaque connexion, ce qui renouvelle le jeton. `mask_url(url) -> str` masque les identifiants.

- [ ] **Étape 1 : tests en échec** (une fausse capture scriptée, sans réseau)
  - Une capture qui produit 100 images plus vite que le consommateur : `latest()` saute des images et ne renvoie jamais deux fois la même.
  - Une capture qui échoue au bout de 5 images, puis une nouvelle capture qui réussit : `reconnections == 1`, les images reprennent, et `url_factory` a été appelée deux fois.
  - Des échecs d'ouverture successifs suivent les attentes 1, 2, 4 (horloge et sommeil injectés).
  - `mask_url("rtsp://ai-engine:eyJ...@127.0.0.1:8554/cam_1")` donne `"rtsp://***@127.0.0.1:8554/cam_1"`, et aucun message de journal ne contient le jeton (`caplog`).
- [ ] **Étapes 2 à 4 :** rouge, implémentation, vert.

### Task 6: publieur FFmpeg H.264

**Fichiers :** `ai-engine/smart_vision_ai/publishing/rtsp_publisher.py`, `ai-engine/tests/test_rtsp_publisher.py`.

**Interfaces :** `RtspPublisher(url_factory, *, width, height, fps, encoder="libx264")`, avec `publish(image) -> None` et `close()`. FFmpeg est lancé en sous-processus : `-f rawvideo -pix_fmt bgr24 -s WxH -r fps -i - -c:v libx264 -preset veryfast -tune zerolatency -pix_fmt yuv420p -g <2*fps> -f rtsp -rtsp_transport tcp <url>`. Un tube cassé relance FFmpeg à l'image suivante, au plus une fois par seconde. `stderr` est lu et masqué avant d'être journalisé.

- [ ] **Étape 1 : test en échec** `test_publishes_a_readable_h264_stream` : un MediaMTX temporaire, lancé par la fixture avec Docker (sauté si Docker est absent) et sans autorisation, reçoit 30 images, et `ffprobe` lit une piste `h264` 320x240.
- [ ] `test_the_command_never_logs_the_url` : la commande journalisée ne contient pas le jeton.
- [ ] **Étapes 2 à 4 :** rouge, implémentation, vert.

### Task 7: worker caméra

**Fichiers :** `ai-engine/smart_vision_ai/camera_worker.py`, `ai-engine/smart_vision_ai/backend_client.py`, `ai-engine/tests/test_backend_client.py`, `ai-engine/README.md`.

**Interfaces :**
- `BackendClient(api_url, token_url, client_id, client_secret, *, transport=None)`, avec `token() -> str` (client credentials, mis en cache jusqu'à 30 s avant `exp`), `camera(id) -> dict`, `layout(id) -> ParkingLayout` (à travers `load_layout` sur le JSON reçu) et `ai_configuration(id) -> dict`.
- CLI : `python -m smart_vision_ai.camera_worker --camera-id N [--api http://127.0.0.1:8001] [--rtsp rtsp://127.0.0.1:8554] [--events runs/cam_N.jsonl]`. Le secret vient de `SV_AI_CLIENT_SECRET` (`ai-engine/.env`, ignoré par git). Le worker lit `cam_N` avec l'utilisateur `ai-engine` et le jeton comme mot de passe, traite à la cadence `analysis_fps` de la configuration, publie `cam_N_ai` à cette cadence, écrit les événements, et s'arrête proprement sur SIGINT ou SIGTERM.
- [ ] **Étape 1 : tests en échec** (transport httpx simulé)
  - Le jeton est demandé une seule fois tant qu'il est valide, puis redemandé après expiration.
  - Le JSON de `/layout` devient un `ParkingLayout`.
  - La configuration IA alimente `BehaviorConfig` et `UltralyticsDetector` (`confidence`, `image_size`, `classes`, `park_time`).
  - Un 401 du backend lève une erreur claire qui ne contient pas le secret.
- [ ] **Étapes 2 à 4 :** rouge, implémentation, vert.

### Task 8: vérification de bout en bout et documentation

- [ ] Lancer `docker compose --profile sim up -d`, démarrer l'API, puis créer en ADMIN une caméra RTSP `rtsp://sim:<mot de passe>@127.0.0.1:8654/parking` avec les zones de `ai-engine/examples/parking_layout.json`.
- [ ] `POST /cameras/{id}/test` renvoie `ready: true` et `tracks: ["H264"]`.
- [ ] Lancer le worker, puis lire `cam_{id}_ai` avec un jeton `operator` autorisé (`ffprobe` ou un enregistrement de 10 s avec `ffmpeg`) : la piste est h264, et une image extraite montre les annotations. Sans jeton, ou avec un jeton `operator` sans droit : refus. Lire `cam_{id}` avec un jeton humain : refus.
- [ ] Reconnexion : arrêter `camera-sim` 10 s puis le relancer. Le worker journalise la perte, se reconnecte et republie, sans redémarrage.
- [ ] Caméra FILE : `parking.mp4` dans `media/videos`, puis `POST /test` renvoie `ready: true`.
- [ ] Documentation : `backend/README.md` (MediaMTX, autorisation, sources), `ai-engine/README.md` (worker), `docs/01` (F6, webcam reportée), `docs/02` (§2.10 développement : MediaMTX en réseau host), `README.md` racine (état).
- [ ] Suites complètes des deux composants, relecture du code et audit de sécurité (le changement touche l'autorisation et l'exposition des flux), correction des constats importants, puis proposer le commit.
