# 4. Risques techniques et parades

| # | Risque | Probabilité | Impact | Parade |
| --- | --- | --- | --- | --- |
| R1 | **Licence Ultralytics AGPL-3.0.** Selon Ultralytics, elle couvre aussi les poids entraînés, ainsi que les outils internes et les services en réseau. Sans licence Enterprise, tout Smart Vision devrait être publié sous AGPL. | Certaine | Élevé (juridique) | Interface `Detector` remplaçable ; RF-DETR (Apache-2.0, modèles Nano à Large hors `[plus]`) préparé comme alternative ; **arbitrage juridique avant la production** : publication sous AGPL ou achat d'une licence Enterprise |
| R2 | Modèles COCO peu performants en **vue aérienne** et sur les motos et tricycles locaux (zémidjans, véhicules surchargés) | Élevée | Élevé | Mesure sur des vidéos locales dès la phase 3 ; fine-tuning sur un jeu de données annoté localement (à prévoir, avec effort d'annotation) ; seuil de confiance et classes réglables par caméra |
| R3 | **Instabilité des identifiants** (changements d'ID) en cas d'occultation ou de véhicules collés | Élevée | Moyen | `lost_track_buffer` ajusté à la cadence d'analyse, sessions UUID distinctes des `tracker_id`, réassociation géométrique des véhicules stationnés, mesure du nombre de changements d'ID sur des vidéos de référence |
| R4 | **Boîtes qui tremblent**, prises pour du mouvement (faux DRIVING) | Élevée | Moyen | Point bas-centre lissé, normalisation par la hauteur de boîte, hystérésis entre `move_speed` et `still_speed`, durées de confirmation |
| R5 | Confusion entre STOPPED et PARKED (feu long, embouteillage) | Moyenne | Moyen | `park_time` élevé hors zone de stationnement, `park_time_in_zone` réservé aux zones de stationnement, réglage par caméra, tests de non-régression sur des trajectoires enregistrées |
| R6 | **Performance CPU insuffisante** (pas de GPU sur le poste de développement) | Certaine en développement | Moyen | YOLO11n en 640 px, 5 images analysées par seconde, lecture sans file d'attente (dernière image seulement) ; serveur GPU dimensionné pour la production ; mesures en phase 11 |
| R7 | Latence et décrochage de **WebRTC** (codec, réseau, NAT) | Moyenne | Moyen | H.264 sans images B (profil baseline), réseau local sans NAT, repli en HLS, Nginx en proxy WHEP |
| R8 | Coupures RTSP et caméras instables | Élevée | Moyen | Reconnexion avec attente exponentielle, heartbeats et statut CONNECTING ou ERROR, un processus par caméra, alerte CAMERA_OFFLINE |
| R9 | **Volume de `tracking_positions`** | Élevée | Moyen | Échantillonnage à 1 par seconde (1 par minute pour PARKED), partitionnement mensuel, purge par partition, index BRIN |
| R10 | Fuite des identifiants RTSP (API, journaux, configuration MediaMTX) | Moyenne | Élevé | Chiffrement AES-256-GCM, filtre de journalisation, chemins MediaMTX créés via son API et non dans un fichier versionné, revue `/security` |
| R11 | Non-conformité vie privée (APDP, Code du numérique) | Moyenne | Élevé | On-premises strict, conservation courte par défaut, floutage optionnel, accès par rôle et audit, formalités APDP avant production |
| R12 | Perte d'événements si le backend est arrêté | Moyenne | Moyen | Redis Streams avec groupe de consommateurs et acquittement après écriture ; le moteur continue d'émettre et le backend rattrape au redémarrage |
| R13 | Mémoire GPU saturée avec beaucoup de caméras (un modèle chargé par processus) | Moyenne | Moyen | Mesure en phase 11 ; si nécessaire, un serveur d'inférence partagé par lots (évolution) |
| R14 | Bibliothèques jeunes ou mouvantes (`trackers` 2.x, `supervision` 0.x, Python 3.14 récent pour certaines dépendances) | Moyenne | Faible | Versions figées dans les fichiers de verrouillage (`requirements.lock`, `package-lock.json`), mises à jour planifiées, tests de non-régression |
| R15 | Recyclage des `tracker_id` donnant de faux doublons dans l'historique | Moyenne | Faible | `SessionRegistry` crée une nouvelle session UUID à chaque nouvelle piste ; le `tracker_id` n'est jamais une clé |

## Points à trancher hors technique

1. **Licence du détecteur** (R1) : publication sous AGPL ou licence Enterprise Ultralytics. Le choix est juridique et budgétaire, et doit être fait avant la production.
2. **Formalités APDP** (R11) : à engager par le responsable de traitement.
3. **Vidéos de référence locales** (R2, R3, R5) : il faut quelques vidéos réelles (parking, carrefour, jour et nuit) pour valider les phases 3 à 5. La vidéo de référence mentionnée dans le cahier des charges ne m'a pas été transmise.
