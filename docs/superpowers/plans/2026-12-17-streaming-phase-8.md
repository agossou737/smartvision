# Phase 8 : chaîne vidéo MediaMTX, plan d'implémentation

> **Pour l'exécution :** sous-skill requis, `superpowers:executing-plans` (ou `superpowers:subagent-driven-development`). Les étapes utilisent des cases à cocher (`- [ ]`).

**Objectif :** une vidéo publiée en boucle dans MediaMTX (`cam_1`) est lue en direct par `ai-engine`, analysée, et republiée annotée en H.264 (`cam_1_ai`), lisible en WebRTC dans un navigateur.

**Architecture :** MediaMTX tourne dans Compose. Un script FFmpeg publie un MP4 en boucle. Dans `ai-engine`, un lecteur RTSP garde la dernière image dans un thread et se reconnecte avec attente exponentielle ; un publieur envoie les images annotées à un sous-processus FFmpeg. La boucle d'analyse de `process_video` est extraite et partagée entre le mode fichier et le mode direct.

**Stack :** MediaMTX 1.22.1 (`bluenviron/mediamtx:1.22.1`), FFmpeg 6 ou plus récent sur le `PATH` (9.1 en local), OpenCV (backend FFmpeg) pour la lecture, Python 3.14.

**Spécification :** `docs/02-architecture.md` (§2.3 `ai-engine` `video/` et `publishing/`, §2.4 flux temps réel), `docs/01-analyse-fonctionnelle.md` (§1.4 reconnexion, §1.5 MVP). Cadrage validé le 2026-12-17 :
- chaîne vidéo seule ; la création des chemins MediaMTX par le backend et l'autorisation des lecteurs (`authMethod: http`) passent en phase 9 avec le frontend ;
- une caméra par commande ; le superviseur multi-caméras passe en phase 10 ;
- le flux annoté ne contient que les images analysées, à la cadence d'analyse (écart documenté) ;
- le script de publication réduit les vidéos 4K en 720p.

## Contraintes globales

- Chemins MediaMTX : `cam_<id>` pour le flux brut, `cam_<id>_ai` pour le flux annoté.
- Ports publiés sur `127.0.0.1` uniquement : 8554/tcp (RTSP), 8889/tcp (WebRTC, WHEP et page de test), 8189/udp (ICE WebRTC). Aucune authentification MediaMTX en développement (phase 9).
- Reconnexion : attentes 1, 2, 4, 8, 16, puis 30 s au plus ; le compteur repart à zéro après une image lue.
- Encodage : `libx264 -preset veryfast -tune zerolatency -pix_fmt yuv420p`, GOP de 2 s (`-g` = 2 × cadence) ; `h264_nvenc -preset p1 -tune ll` quand le détecteur tourne sur `cuda`.
- Horodatage en direct : `time.time()` au moment où l'image est lue (secondes epoch). Les `occurred_at` des événements deviennent donc absolus en direct ; le mode fichier ne change pas.
- Une URL RTSP peut contenir des identifiants : elle n'apparaît jamais dans un journal, seuls l'hôte, le port et le chemin sont écrits.
- `requirements.lock` reste inchangé (aucune nouvelle dépendance Python).
- Identifiants, journaux et messages en anglais ; documentation en français ; pas de tiret cadratin ni d'emoji ; commits Conventional Commits sans attribution.

## Review Focus

1. La résolution de la source change après une reconnexion : l'image est redimensionnée à la taille de la première image, et le publieur ne reçoit jamais une taille différente (test en tâche 3).
2. MediaMTX redémarre pendant l'analyse : le lecteur se reconnecte et le publieur relance FFmpeg avec attente, sans planter (tests en tâches 1 et 2, contrôle en tâche 4).
3. Une URL `rtsp://user:pass@hote/...` n'apparaît dans aucun journal (test en tâche 1).
4. FFmpeg est absent : la commande s'arrête tout de suite avec `error: ffmpeg not found on PATH` et le code 1, sans boucle de relance (tests en tâches 2 et 3).
5. Ctrl+C ou SIGTERM : la boucle s'arrête proprement, le journal d'événements est complet et les sessions sont closes (test en tâche 3).

## Structure des fichiers

```
docker-compose.yml                              # + service mediamtx
scripts/publish-loop.sh                         # MP4 en boucle vers cam_1, réduit en 720p
ai-engine/smart_vision_ai/video/camera_reader.py      # + backoff_delay, describe_source, read_live
ai-engine/smart_vision_ai/publishing/rtsp_publisher.py  # ffmpeg_command, FramePublisher
ai-engine/smart_vision_ai/process_video.py      # analyze() extraite, options CLI partagées
ai-engine/smart_vision_ai/live.py               # run_live(), python -m smart_vision_ai.live
ai-engine/tests/test_live_reader.py, test_rtsp_publisher.py, test_live.py
README.md, ai-engine/README.md, docs/02-architecture.md
```

---

### Task 1: lecteur RTSP en direct

**Fichiers :** modifier `ai-engine/smart_vision_ai/video/camera_reader.py` ; créer `ai-engine/tests/test_live_reader.py`.

**Interfaces produites :**
- `backoff_delay(attempt: int) -> float` : `min(30.0, 2.0 ** attempt)`.
- `describe_source(url: str) -> str` : `hôte[:port]/chemin`, sans identifiants ni requête.
- `read_live(source: str, *, analysis_fps: float, open_capture: Callable[[str], Any] = cv2.VideoCapture, delays: Callable[[int], float] = backoff_delay, clock: Callable[[], float] = time.time) -> Iterator[Frame]`. Un thread démon lit sans arrêt et garde la dernière `(index, timestamp, image)` ; le générateur rend au plus une image par `1 / analysis_fps`, jamais deux fois la même. `index` est le numéro de lecture croissant depuis le démarrage. En cas d'échec d'ouverture ou de lecture : `release()`, journal `WARNING` `"lost %s, retrying in %.0f s"` avec `describe_source`, attente `stop.wait(delays(attempt))`, puis `attempt += 1` ; une image lue remet `attempt` à 0 et la première après une ouverture écrit `INFO` `"connected to %s"`. Fermer le générateur arrête le thread et libère la capture. `ValueError` si `analysis_fps <= 0`.

Les tests utilisent une `FakeCapture` (dans le fichier de test) : `isOpened()`, `read()` qui sert une liste scriptée de `(ok, image)`, `release()`, avec une image 4 × 4 dont la valeur du pixel est le numéro de lecture.

- [ ] **Étape 1 : écrire les tests qui échouent**
  - `test_backoff_doubles_up_to_thirty_seconds` : `[backoff_delay(a) for a in range(7)] == [1, 2, 4, 8, 16, 30, 30]`.
  - `test_describe_source_drops_credentials` : `describe_source("rtsp://user:secret@10.0.0.5:554/stream1?token=x") == "10.0.0.5:554/stream1"`.
  - `test_reconnects_after_a_failed_open_and_a_dropped_stream` : une fabrique dont la 1re capture ne s'ouvre pas, la 2e sert 3 images puis `(False, None)`, la 3e sert des images sans fin ; `delays` enregistre les `attempt` reçus et renvoie 0. En lisant jusqu'à une image venue de la 3e capture : au moins 3 ouvertures, et `attempts == [0, 0]` (remise à zéro après la 2e capture).
  - `test_keeps_only_the_latest_frame` : capture rapide sans fin, `analysis_fps=20`, 3 images prises : index strictement croissants avec au moins un écart supérieur à 1.
  - `test_never_yields_the_same_frame_twice` : capture lente (`time.sleep(0.05)` par lecture), `analysis_fps=200`, 5 images prises : 5 index distincts.
  - `test_logs_hide_source_credentials` (`caplog`) : source `rtsp://user:secret@cam.local/s`, 1re ouverture en échec ; aucun enregistrement ne contient `secret`, un enregistrement contient `cam.local/s`.
  - `test_closing_the_generator_releases_the_capture` : après `frames.close()`, la capture a reçu `release()` et le thread n'est plus vivant (`join` de 1 s).
- [ ] **Étape 2 :** `cd ai-engine && .venv/bin/pytest tests/test_live_reader.py -v` : échec (`ImportError`).
- [ ] **Étape 3 :** implémenter les trois fonctions dans `camera_reader.py`, et retirer le commentaire `shortcut:` de `read_frames`, qui reste le lecteur des fichiers.
- [ ] **Étape 4 :** `.venv/bin/pytest -q` : tout passe, y compris `test_camera_reader.py`.
- [ ] **Étape 5 :** commit `feat(ai-engine): read live rtsp sources with reconnection`.

### Task 2: publieur H.264 par FFmpeg

**Fichiers :** créer `ai-engine/smart_vision_ai/publishing/rtsp_publisher.py` et `ai-engine/tests/test_rtsp_publisher.py`.

**Interfaces consommées :** `backoff_delay`, `describe_source` (tâche 1).

**Interfaces produites :**
- `ffmpeg_command(target: str, *, width: int, height: int, fps: float, encoder: str = "libx264") -> list[str]` : entrée `-f rawvideo -pix_fmt bgr24 -s {w}x{h} -r {fps} -i -`, puis `-an`, l'encodeur et ses options (contraintes globales), `-g` = `round(2 * fps)`, `-loglevel error`, et `-f rtsp -rtsp_transport tcp` quand `target` commence par `rtsp://` ; sinon FFmpeg déduit le format du nom de fichier.
- `class FramePublisher(target: str, *, width: int, height: int, fps: float, encoder: str = "libx264", spawn=subprocess.Popen, delays=backoff_delay, clock=time.monotonic)` avec `write(image: np.ndarray) -> None`, `close() -> None`, et `__enter__` / `__exit__`. FFmpeg est lancé au premier `write` (`stdin=PIPE`). `write` lève `ValueError` si `image.shape != (height, width, 3)`. Un `BrokenPipeError` ferme le processus, écrit `WARNING` `"publisher to %s stopped, retrying in %.0f s"` et jette les images jusqu'à `clock() + delays(attempt)`, puis relance. Une écriture réussie remet `attempt` à 0. `FileNotFoundError` (FFmpeg absent) n'est pas attrapée. `close()` ferme `stdin` et attend la fin du processus (5 s au plus, puis `kill`).

- [ ] **Étape 1 : écrire les tests qui échouent**
  - `test_command_for_rtsp_uses_libx264_zero_latency` : pour `ffmpeg_command("rtsp://127.0.0.1:8554/cam_1_ai", width=1280, height=720, fps=10)`, les sous-suites `["-s", "1280x720"]`, `["-r", "10"]`, `["-c:v", "libx264"]`, `["-tune", "zerolatency"]`, `["-g", "20"]`, `["-f", "rtsp"]` et `["-rtsp_transport", "tcp"]` sont présentes.
  - `test_command_for_nvenc` : `encoder="h264_nvenc"` donne `["-c:v", "h264_nvenc"]` et `["-tune", "ll"]`.
  - `test_writes_a_playable_h264_file` (vrai FFmpeg) : 20 images 64 × 48 écrites vers `tmp_path / "out.mp4"` à 10 i/s ; à la relecture par `cv2.VideoCapture`, 20 images en 64 × 48, et `ffprobe -v error -select_streams v:0 -show_entries stream=codec_name -of csv=p=0` affiche `h264`.
  - `test_rejects_a_frame_of_another_size` : `ValueError`.
  - `test_restarts_ffmpeg_after_a_broken_pipe` : une fausse `spawn` dont le 1er `stdin.write` lève `BrokenPipeError`, une fausse horloge et `delays=lambda a: 2`. Écritures à t = 0 (cassée), t = 1 (jetée, pas de nouveau `spawn`), t = 2,5 (2e `spawn`, image écrite).
  - `test_missing_ffmpeg_is_not_swallowed` : `spawn` qui lève `FileNotFoundError`, et `write` la propage.
- [ ] **Étape 2 :** `.venv/bin/pytest tests/test_rtsp_publisher.py -v` : échec (`ImportError`).
- [ ] **Étape 3 :** implémenter `rtsp_publisher.py`.
- [ ] **Étape 4 :** `.venv/bin/pytest -q` : tout passe.
- [ ] **Étape 5 :** commit `feat(ai-engine): publish annotated frames as h264 through ffmpeg`.

### Task 3: boucle d'analyse partagée et commande `live`

**Fichiers :** modifier `ai-engine/smart_vision_ai/process_video.py` ; créer `ai-engine/smart_vision_ai/live.py` et `ai-engine/tests/test_live.py`.

**Interfaces consommées :** `read_live`, `describe_source` (tâche 1), `FramePublisher` (tâche 2).

**Interfaces produites :**
- `analyze(frames: Iterable[Frame], write: Callable[[np.ndarray], None], detector: Detector, *, size: tuple[int, int], tracker=None, behavior=None, analysis_fps=10, lost_tolerance=3.0, show_confidence=True, layout=None, events_path=None) -> VideoSummary` : le corps actuel de la boucle de `process_video`. Un `KeyboardInterrupt` levé pendant l'itération arrête la boucle comme une fin de flux : les sessions sont closes, le journal est fermé et le bilan est rendu. `process_video` garde sa signature et appelle `analyze` avec `cv2.VideoWriter.write`.
- `add_analysis_arguments(parser) -> None`, `build_detector(args) -> UltralyticsDetector`, `print_summary(summary, detector, args) -> None` : extraits de `process_video.main` sans changer les options ni la sortie.
- `run_live(frames: Iterable[Frame], target: str, detector: Detector, *, encoder: str = "libx264", publisher_factory=FramePublisher, analysis_fps=10, **options) -> VideoSummary` : lit la première image pour connaître `(largeur, hauteur)`, crée le publieur à cette taille et à `analysis_fps`, redimensionne (`cv2.resize`) toute image d'une autre taille avant l'analyse, appelle `analyze`, puis ferme le publieur.
- `live.main()` : `python -m smart_vision_ai.live SOURCE TARGET [options de process_video sauf source/output]`. `logging.basicConfig(level=INFO)`, SIGTERM converti en `KeyboardInterrupt`, encodeur `h264_nvenc` si `detector.device == "cuda"`. `FileNotFoundError` venant du publieur donne `error: ffmpeg not found on PATH` et le code 1. Le bilan est affiché à l'arrêt.

- [ ] **Étape 1 : écrire les tests qui échouent**
  - `test_live_publishes_each_analysed_frame_at_the_first_frame_size` : 3 `Frame` 640 × 480 noires, fausse fabrique de publieur et `StillCarDetector` (de `test_process_video.py`) ; le publieur est créé avec `width=640, height=480, fps=10, encoder="libx264"`, il reçoit 3 images et il est fermé.
  - `test_live_resizes_frames_after_a_resolution_change` : images 640 × 480 puis 1280 × 720 ; le publieur ne reçoit que des formes `(480, 640, 3)` et `summary.frames_analyzed == 2`.
  - `test_interrupt_closes_sessions_and_the_event_log` : un générateur qui rend 40 images (2 i/s, voiture immobile dans une place, comme `test_a_car_standing_in_a_space_parks_fills_it_and_logs_events`) puis lève `KeyboardInterrupt` ; `analyze` rend un bilan avec `frames_analyzed == 40`, `summary.sessions` non vide, et `events.jsonl` qui contient `PARKING_OCCUPIED`.
  - `test_main_reports_missing_ffmpeg` : `run_live` patché pour lever `FileNotFoundError` ; `main()` rend 1 et `capsys` contient `ffmpeg not found on PATH`.
- [ ] **Étape 2 :** `.venv/bin/pytest tests/test_live.py -v` : échec (`ImportError`).
- [ ] **Étape 3 :** extraire `analyze` et les fonctions CLI de `process_video.py`, puis écrire `live.py`.
- [ ] **Étape 4 :** `.venv/bin/pytest -q` : tout passe, `test_process_video.py` compris, sans modification.
- [ ] **Étape 5 :** commit `feat(ai-engine): analyse live camera streams`.

### Task 4: MediaMTX, script de publication, documentation et contrôle de bout en bout

**Fichiers :** modifier `docker-compose.yml`, `README.md`, `ai-engine/README.md` et `docs/02-architecture.md` ; créer `scripts/publish-loop.sh` (exécutable).

- [ ] **Étape 1 :** service `mediamtx` dans `docker-compose.yml`, image `bluenviron/mediamtx:1.22.1`, ports des contraintes globales, `MTX_WEBRTCADDITIONALHOSTS: 127.0.0.1` (le navigateur du Mac ne joint pas l'IP du conteneur), sans fichier de configuration.
- [ ] **Étape 2 :** `scripts/publish-loop.sh VIDEO [PATH]` (chemin `cam_1` par défaut), `set -euo pipefail`, aide si aucun argument. Commande : `ffmpeg -re -stream_loop -1 -i "$VIDEO" -an -vf scale=-2:720 -c:v libx264 -preset veryfast -tune zerolatency -pix_fmt yuv420p -g 50 -f rtsp -rtsp_transport tcp "rtsp://127.0.0.1:8554/$PATH"`. Contrôle : `bash -n scripts/publish-loop.sh` ne renvoie rien.
- [ ] **Étape 3 :** documentation.
  - Dans `ai-engine/README.md`, une section « Flux en direct » : démarrage de MediaMTX, publication en boucle, `python -m smart_vision_ai.live rtsp://127.0.0.1:8554/cam_1 rtsp://127.0.0.1:8554/cam_1_ai --zones ...`, lecture sur `http://127.0.0.1:8889/cam_1_ai`, reconnexion, horodatage absolu des événements. Ajouter aussi une note pour l'installation sur macOS : le lock épingle `torch==2.15.0+cpu`, une version introuvable sur macOS arm64, donc il faut installer la même version sans le suffixe.
  - Dans `docs/02-architecture.md`, à la section des écarts : la cadence du flux annoté, et le report de l'autorisation MediaMTX à la phase 9.
  - Dans `README.md`, l'état : phase 8 livrée.
- [ ] **Étape 4 : contrôle de bout en bout** (Docker Desktop démarré) :
  1. `docker compose up -d mediamtx` ;
  2. `scripts/publish-loop.sh ~/Downloads/8224513-uhd_3840_2160_25fps.mp4` en arrière-plan ;
  3. `cd ai-engine && .venv/bin/python -m smart_vision_ai.live rtsp://127.0.0.1:8554/cam_1 rtsp://127.0.0.1:8554/cam_1_ai` en arrière-plan ;
  4. ouvrir `http://127.0.0.1:8889/cam_1_ai` dans le navigateur intégré : les véhicules annotés s'affichent (capture d'écran) ;
  5. `docker compose restart mediamtx` : le journal montre `lost ... retrying` puis `connected to 127.0.0.1:8554/cam_1`, et la page revient après rechargement ;
  6. Ctrl+C sur `live` : le bilan s'affiche ;
  7. tout arrêter.
- [ ] **Étape 5 :** commit `build: add mediamtx and a looping video publisher` (compose et script), puis `docs: document live streaming (phase 8)`.

## Après les tâches

Vérification avec la sortie réelle des commandes, revue de code, `/ponytail-review`, `/security` (MediaMTX sans authentification, même limité à `127.0.0.1`), puis `superpowers:finishing-a-development-branch` et une PR après accord.
