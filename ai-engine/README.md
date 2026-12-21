# ai-engine

Moteur IA de Smart Vision : détection (YOLO11), tracking (ByteTrack), classification PARKED / DRIVING / STOPPED / UNKNOWN, zones et occupation des places de parking.

## Installation (Python 3.14, CPU)

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.lock
.venv/bin/pip install --no-deps -e .
```

`requirements.lock` fige les versions exactes et utilise l'index CPU de PyTorch. Sur un serveur GPU NVIDIA, remplace l'index `cpu` par l'index CUDA correspondant au pilote (par exemple `https://download.pytorch.org/whl/cu128`) : le code choisit CUDA automatiquement s'il est disponible.

Sur macOS (arm64), PyTorch ne publie pas de version `+cpu` : installe le lock en retirant ce suffixe, par exemple `sed 's/+cpu$//' requirements.lock > /tmp/requirements-macos.txt` puis `pip install -r /tmp/requirements-macos.txt`. Les versions restent identiques.

Les poids `models/yolo11n.pt` sont téléchargés automatiquement au premier usage (environ 5,6 Mo, depuis les releases GitHub d'Ultralytics) et ne sont pas versionnés.

## Vérifier l'environnement

```bash
.venv/bin/python -m smart_vision_ai.check_env
```

Le script affiche les versions, le matériel (CUDA ou CPU), le temps médian d'inférence, les détections, et écrit l'image annotée dans `runs/`. Il accepte une image en argument, ainsi que `--model`, `--device` (`auto`, `cpu`, `cuda`) et `--runs`.

## Détecter et suivre les véhicules d'une vidéo

```bash
.venv/bin/python -m smart_vision_ai.process_video entree.mp4 runs/sortie.mp4
```

Chaque véhicule reçoit un numéro de session stable (`Car #012 87%`) et sa trajectoire récente est tracée. La catégorie affichée est le vote, pondéré par la confiance, de toutes les détections de la session, ce qui évite qu'un camion oscille entre *Bus* et *Truck*. Le bilan compte les véhicules suivis, pas les boîtes.

L'état de chaque véhicule s'affiche dans son libellé (`Car #012 [Parked] 87%`) et dans sa couleur : vert PARKED, violet DRIVING, orange STOPPED, gris UNKNOWN. L'algorithme et ses paramètres sont décrits dans `docs/02-architecture.md`, section 2.6. Un véhicule reste UNKNOWN environ 2 s après son apparition, le temps de mesurer sa vitesse et de confirmer le mouvement. Un véhicule garé masqué puis revu au même endroit dans les 60 s reprend son numéro.

Limite : la caméra doit être fixe. Sur une vidéo de drone en mouvement, tous les véhicules paraissent rouler (compensation du mouvement de caméra non implémentée).

Options : `--analysis-fps` (10 par défaut), `--confidence` (0,35 : confiance minimale pour démarrer le suivi d'un véhicule ; le détecteur transmet au tracker toutes les boîtes dès 0,1 pour garder les véhicules partiellement masqués), `--lost-tolerance` (3 s pendant lesquelles un véhicule perdu garde son numéro), `--park-time` (60 s d'immobilité avant PARKED), `--image-size` (640), `--min-area-ratio` (part minimale de l'image occupée par une boîte), `--classes car truck`, `--hide-confidence`, `--model`, `--device`.

La vidéo produite ne contient que les images analysées, à la cadence d'analyse : chaque boîte correspond exactement à son image. Elle est encodée en MPEG-4 Part 2 (`mp4v`), lisible par VLC ou mpv mais pas par tous les navigateurs ; la diffusion web H.264 arrive avec MediaMTX (phase 8).

## Zones et places de parking

Les zones et les places d'une caméra se décrivent dans un fichier JSON, en coordonnées normalisées entre 0 et 1 (indépendantes de la résolution). Exemple complet : `examples/parking_layout.json`.

```json
{
  "restricted_grace_seconds": 10,
  "zones": [{"id": 1, "name": "Rang sud", "type": "PARKING", "polygon": [[0.0, 0.79], [1.0, 0.79], [1.0, 0.95], [0.0, 0.95]]}],
  "spaces": [{"id": 101, "label": "S01", "zone_id": 1, "polygon": [[0.32, 0.8], [0.36, 0.8], [0.36, 0.94], [0.32, 0.94]], "unavailable": false}]
}
```

Types de zone : `PARKING`, `TRAFFIC`, `ENTRY`, `EXIT`, `RESTRICTED`, `LOADING`. Le fichier est validé au chargement (type, au moins 3 points, coordonnées entre 0 et 1, identifiants uniques, zone référencée existante).

Pour dessiner les polygones, extraire la première image avec une grille 0..1, puis vérifier le fichier en le superposant :

```bash
.venv/bin/python -m smart_vision_ai.parking.snapshot entree.mp4 runs/grille.jpg
.venv/bin/python -m smart_vision_ai.parking.snapshot entree.mp4 runs/controle.jpg --zones examples/parking_layout.json
```

Analyse avec zones et journal d'événements :

```bash
.venv/bin/python -m smart_vision_ai.process_video entree.mp4 runs/sortie.mp4 --zones examples/parking_layout.json --events runs/evenements.jsonl
```

Règles appliquées :

- une place est OCCUPIED quand le point bas-centre de la boîte d'un véhicule PARKED ou STOPPED est dedans, FREE sinon ; une place `unavailable` reste UNAVAILABLE ;
- un véhicule passe PARKED après 20 s d'immobilité dans une zone PARKING (60 s ailleurs) ;
- un véhicule garé masqué brièvement par la circulation garde sa place ;
- compteurs : total, occupées, libres, indisponibles, taux d'occupation (calculé sur les places disponibles), affichés en haut de la vidéo ;
- événements, une ligne JSON par changement : `VEHICLE_MOVING`, `VEHICLE_STOPPED`, `VEHICLE_PARKED`, `PARKING_OCCUPIED`, `PARKING_FREED`, `RESTRICTED_ZONE_VIOLATION` (véhicule arrêté ou garé au moins `restricted_grace_seconds` dans une zone RESTRICTED), `PARKED_OUTSIDE_SPACE` (véhicule garé en zone PARKING hors de toute place). `occurred_at` est en secondes depuis le début de la vidéo ; l'horodatage absolu et Redis arrivent avec le flux caméra.

Couleurs des places : vert libre, rouge occupée, gris indisponible ; zones RESTRICTED en rouge, LOADING en jaune, les autres en blanc.

Limite en vue aérienne verticale : le point bas-centre d'une boîte vue de dessus est l'arrière (ou l'avant) du véhicule, pas son centre ; les polygones des places doivent couvrir le bord inférieur des véhicules (voir l'exemple).

## Flux en direct (MediaMTX)

Prérequis : FFmpeg 6 ou plus récent sur le `PATH` (`brew install ffmpeg` sur macOS) et Docker. MediaMTX reçoit les flux en RTSP et les diffuse en WebRTC ; en développement il n'écoute que sur `127.0.0.1` et confie chaque autorisation à l'API du backend, qui doit tourner (voir `backend/README.md`). Publier et lire en RTSP demandent l'utilisateur `smart-vision` et `SV_MEDIAMTX_SECRET`.

```bash
docker compose up -d mediamtx                                   # depuis la racine
set -a; . ./.env; set +a                                         # charge SV_MEDIAMTX_SECRET sans l'afficher
scripts/publish-loop.sh ~/Videos/parking.mp4                     # MP4 en boucle vers cam_1, réduit en 720p
.venv/bin/python -m smart_vision_ai.live "rtsp://smart-vision:${SV_MEDIAMTX_SECRET}@127.0.0.1:8554/cam_1" \
  "rtsp://smart-vision:${SV_MEDIAMTX_SECRET}@127.0.0.1:8554/cam_1_ai" --zones examples/parking_layout.json
```

Le flux annoté se regarde dans le tableau de bord, page « Direct » de la caméra 1 (<http://localhost:5181/cameras/1/live>, voir `frontend/README.md`), avec un compte qui a droit à cette caméra ; « Brut » y affiche `cam_1`. Ne pas saisir l'utilisateur de service et son secret dans la page WebRTC de MediaMTX : ils donnent tous les droits. Le flux annoté ne contient que les images analysées, à la cadence d'analyse.

- Le lecteur ne garde que la dernière image reçue : si l'analyse est plus lente que la caméra, des images sont sautées au lieu de s'accumuler.
- Si la caméra ou MediaMTX tombe ou cesse de répondre (délai de 5 s), le lecteur se reconnecte seul, avec des attentes de 1, 2, 4, 8, 16 puis 30 s au plus ; le publieur relance FFmpeg de la même façon.
- Seules les URL `rtsp://` et `rtsps://` sont acceptées, en source comme en cible.
- FFmpeg est vérifié au démarrage : `error: ffmpeg not found on PATH` et code 1 s'il manque.
- Si l'analyse tourne à moins de la moitié de `--analysis-fps` (CPU trop lent, image trop grande), un avertissement le signale : les seuils de comportement supposent cette cadence et les véhicules resteraient UNKNOWN. Baisse alors `--analysis-fps`.
- Les journaux n'affichent que l'hôte, le port et le chemin d'une URL, jamais ses identifiants.
- Si la résolution de la caméra change après une reconnexion, les images sont remises à la taille de la première.
- Les `occurred_at` des événements (`--events`) sont des horodatages absolus (secondes epoch), et non des secondes depuis le début comme pour un fichier.
- Ctrl+C ou SIGTERM arrête proprement et affiche le bilan.
- `publish-loop.sh` imite une caméra mais ne se reconnecte pas : relance-le si MediaMTX redémarre.
- Limite constatée : YOLO11n (COCO) ne détecte pas les véhicules vus en vue de drone strictement verticale ; il faut une caméra en plongée oblique, ou un modèle entraîné sur des vues aériennes.
- L'encodage utilise `libx264` sur CPU et `h264_nvenc` quand le modèle tourne sur CUDA.

Toutes les options d'analyse de `process_video` sont acceptées.

## Tests

```bash
.venv/bin/pytest
```

## Licence

Ultralytics et les poids YOLO11 sont sous AGPL-3.0 (voir le risque R1 dans `docs/04-risques.md`). Le reste du code passe par l'interface `Detector` (`smart_vision_ai/detection/detector.py`), qui permet de remplacer le modèle.
