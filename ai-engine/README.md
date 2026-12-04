# ai-engine

Moteur IA de Smart Vision : détection (YOLO11), puis tracking, comportement et parking dans les phases suivantes.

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

## Tests

```bash
.venv/bin/pytest
```

## Licence

Ultralytics et les poids YOLO11 sont sous AGPL-3.0 (voir le risque R1 dans `docs/04-risques.md`). Le reste du code passe par l'interface `Detector` (`smart_vision_ai/detection/detector.py`), qui permet de remplacer le modèle.
