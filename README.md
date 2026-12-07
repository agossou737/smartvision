# Smart Vision

Plateforme on-premises de détection, classification (PARKED / DRIVING / STOPPED / UNKNOWN), suivi et comptage de véhicules à partir de flux vidéo, par Computer Vision.

État : phases 1 à 7 validées ; **phase 8 (gestion des caméras) livrée** : MediaMTX, sources RTSP et fichier, autorisation des flux, worker caméra en direct. Voir [backend/README.md](backend/README.md) et [ai-engine/README.md](ai-engine/README.md).

## Documentation de la phase 1

| Document | Contenu |
| --- | --- |
| [docs/01-analyse-fonctionnelle.md](docs/01-analyse-fonctionnelle.md) | Acteurs, besoins, règles métier, périmètre MVP, conformité |
| [docs/02-architecture.md](docs/02-architecture.md) | Architecture, diagrammes, services, flux, interactions, algorithme de classification, arborescence, prérequis, écarts au cahier des charges |
| [docs/03-modele-donnees.md](docs/03-modele-donnees.md) | Schéma relationnel PostgreSQL, index, volumétrie, conservation |
| [docs/04-risques.md](docs/04-risques.md) | Risques techniques, juridiques et parades |

Les diagrammes sont en Mermaid et s'affichent dans GitLab.
