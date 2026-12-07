# ai-engine

Moteur IA de Smart Vision : détection (YOLO11), tracking (ByteTrack) et classification PARKED / DRIVING / STOPPED / UNKNOWN ; les zones et le parking arrivent en phase 6.

## Installation (Python 3.14, CPU)

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.lock
.venv/bin/pip install --no-deps -e .
```

`requirements.lock` fige les versions exactes et utilise l'index CPU de PyTorch. Sur un serveur GPU NVIDIA, remplace l'index `cpu` par l'index CUDA correspondant au pilote (par exemple `https://download.pytorch.org/whl/cu128`) : le code choisit CUDA automatiquement s'il est disponible.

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

## Tests

```bash
.venv/bin/pytest
```

## Licence

Ultralytics et les poids YOLO11 sont sous AGPL-3.0 (voir le risque R1 dans `docs/04-risques.md`). Le reste du code passe par l'interface `Detector` (`smart_vision_ai/detection/detector.py`), qui permet de remplacer le modèle.
