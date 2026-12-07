# 1. Analyse fonctionnelle

## 1.1 Objet

Transformer des caméras de surveillance classiques (IP, CCTV, webcam) ou des vidéos enregistrées en un système qui, en continu :

1. détecte les véhicules (car, motorcycle, bus, truck, plus bicycle si activé) ;
2. leur attribue un identifiant de suivi stable pendant leur présence dans la scène ;
3. détermine leur état : PARKED, DRIVING, STOPPED, UNKNOWN ;
4. les rattache à des zones et à des places de stationnement ;
5. compte les passages sur des lignes virtuelles ;
6. produit des événements, des alertes et des statistiques consultables dans un tableau de bord web.

Tout le traitement a lieu sur l'infrastructure de l'organisation : aucune image ni métadonnée ne quitte le périmètre.

## 1.2 Acteurs et rôles

| Rôle | Droits |
| --- | --- |
| SUPER_ADMIN | Tout : utilisateurs, caméras, configuration IA, paramètres système, conservation, toutes les statistiques |
| ADMIN | Caméras qui lui sont attribuées (CRUD, zones, paramètres IA de la caméra), surveillance, alertes, historiques |
| SUPERVISOR | Surveillance en direct, événements, statistiques, traitement des alertes, sur ses caméras |
| OPERATOR | Consultation du direct, des détections et des événements, sur ses caméras |
| Service `ai-engine` | Compte technique : lit la configuration des caméras, publie métadonnées et événements |

Règle transverse : un utilisateur autre que SUPER_ADMIN ne voit **que** les caméras listées dans `user_camera_access`. Une caméra non autorisée renvoie 404 (on ne révèle pas son existence).

## 1.3 Besoins fonctionnels

### F1. Détection

- Détection par un modèle remplaçable (YOLO11 n/s/m par défaut, voir le risque R1 sur la licence).
- Paramètres par caméra : seuil de confiance, résolution d'analyse, images analysées par seconde, classes actives, surface minimale d'une boîte.
- Libellé incrusté : `Car #001 [Parked] 94%` ; le score est affiché seulement en mode détaillé.

### F2. Suivi (tracking)

- ByteTrack, un contexte de suivi **par caméra**.
- Numéro d'affichage court par caméra (`#001`), distinct de l'identifiant interne de session (UUID).
- Tolérance de perte de détection (occultation) et réassociation d'un véhicule stationné qui réapparaît au même endroit.
- Historique de positions, trajectoire, vitesse estimée (en pixels par seconde, normalisée par la taille du véhicule), temps de présence, durée de stationnement, entrée et sortie de scène.
- Le système **ne prétend pas** identifier durablement un véhicule : une session de suivi n'est pas une identité (pas de plaque sans le module ANPR futur).

### F3. Classification comportementale

| État | Définition opérationnelle |
| --- | --- |
| UNKNOWN | Historique insuffisant (session trop jeune ou détections trop irrégulières) |
| DRIVING | Vitesse lissée au-dessus du seuil de mouvement pendant au moins la durée de confirmation |
| STOPPED | Immobile depuis moins que le temps minimal de stationnement, après un mouvement ou dans une zone de circulation |
| PARKED | Immobile depuis au moins le temps minimal de stationnement (plus court si le véhicule est dans une place ou une zone de stationnement) |

L'algorithme exploite l'historique sur une fenêtre glissante, pas la différence entre deux images. Il est détaillé dans [02-architecture.md, section 2.6](02-architecture.md#26-algorithme-de-classification-comportementale).

Paramètres par caméra : temps minimal d'immobilisation, seuil de mouvement, temps de confirmation du mouvement, tolérance de perte, temps de stationnement réduit en zone de stationnement.

### F4. Zones et places

- Dessin de polygones sur une image de la caméra : stationnement, circulation, entrée, sortie, interdite, chargement.
- Définition manuelle des places (un polygone par place).
- Statut d'une place : FREE, OCCUPIED, UNAVAILABLE (fixé par un administrateur).
- Détections dérivées : véhicule stationné hors place, véhicule arrêté ou stationné en zone interdite au-delà d'un délai de grâce (10 s par défaut).
- Indicateurs : total des places, places occupées, places libres, taux d'occupation.
- Rattachement par le point d'ancrage bas-centre de la boîte (le point au sol, plus fiable en vue aérienne oblique).

### F5. Comptage

- Lignes virtuelles orientées ; un franchissement dans le sens A vers B compte une entrée, l'inverse une sortie.
- Un même véhicule ne compte qu'une fois par ligne et par sens pendant sa session (anti double comptage par identifiant de session).
- Agrégats par catégorie, caméra, zone et période.

### F6. Caméras

- CRUD, test de connexion, activation et désactivation, affichage du flux, configuration des zones et des paramètres IA, événements associés.
- Statuts : ONLINE, OFFLINE, CONNECTING, ERROR, calculés à partir des signaux de vie du moteur IA.
- Sources : caméra IP ou CCTV en RTSP, fichier MP4. La webcam locale est reportée : une webcam n'est lisible que par la machine qui la porte, ce qui suppose un moteur sur cette machine.
- Les identifiants RTSP sont chiffrés en base et ne sont **jamais** renvoyés par l'API ni écrits dans les journaux.

### F7. Interface web

- Tableau de bord : véhicules détectés, en mouvement, stationnés, arrêtés, places occupées et libres, taux d'occupation, entrées, sorties, caméras actives ; mise à jour en direct par WebSocket.
- Direct : une caméra, une grille, plein écran, avec ou sans annotations. Couleurs : vert PARKED, violet DRIVING, orange STOPPED, gris UNKNOWN.
- Caméras : liste avec miniature, statut et actions.
- Historique des véhicules : identifiant, catégorie, caméra, première et dernière détection, durée de présence, état, nombre d'événements ; filtres par catégorie, caméra, date et état.
- Statistiques (Recharts) : véhicules par heure, répartition par catégorie, évolution de l'occupation, entrées et sorties, durée moyenne de stationnement, heures de pointe, comparaison entre journées ; filtres par période et par caméra.
- Alertes : liste, détail avec capture, changement de statut.

### F8. Alertes

- Déclencheurs : stationnement en zone interdite, stationnement prolongé, dépassement du temps autorisé d'une zone, caméra déconnectée, caméra en erreur, occupation maximale atteinte, entrée ou sortie (désactivé par défaut), règle personnalisée simple (type d'événement, zone, catégorie, durée).
- Contenu : identifiant, type, caméra, session de suivi si disponible, horodatage, description, capture, statut.
- Statuts : NEW, ACKNOWLEDGED, RESOLVED, avec l'utilisateur et l'heure de chaque transition.
- Affichage immédiat par WebSocket.

### F9. Événements et stockage

- Types : VEHICLE_DETECTED, VEHICLE_ENTERED, VEHICLE_EXITED, VEHICLE_PARKED, VEHICLE_MOVING, VEHICLE_STOPPED, PARKING_OCCUPIED, PARKING_FREED, PARKED_OUTSIDE_SPACE, CAMERA_OFFLINE, CAMERA_ONLINE, RESTRICTED_ZONE_VIOLATION, LINE_CROSSED.
- Captures JPEG et extraits vidéo sur un volume de stockage dédié ; PostgreSQL ne stocke que leur chemin.
- Aucune image vidéo n'est stockée en base.

### F10. Utilisateurs et sécurité

- Authentification déléguée à Keycloak (OIDC) ; l'API valide les jetons JWT.
- Journal d'audit des actions sensibles (CRUD caméra, changement de configuration IA, gestion des droits, traitement d'alerte, export).

## 1.4 Besoins non fonctionnels

| Exigence | Cible |
| --- | --- |
| Latence d'affichage du direct annoté | Inférieure à 1 s en réseau local (WebRTC) |
| Cadence d'analyse | 5 à 10 images par seconde par caméra, configurable ; l'affichage garde la cadence native |
| Isolation | Un processus par caméra : la panne d'un flux n'affecte pas les autres |
| Reconnexion | Automatique avec attente exponentielle (1 s, 2 s, 4 s, jusqu'à 30 s) |
| Matériel | Mode CPU obligatoire ; CUDA utilisé automatiquement s'il est présent |
| Souveraineté | 100 % on-premises, aucun appel à un service externe, images depuis Harbor en production |
| Disponibilité | Redémarrage automatique des services (Docker ou Kubernetes) ; pas de haute disponibilité au MVP |

## 1.5 Périmètre MVP (fil rouge des phases 2 à 10)

Le MVP prouve la chaîne complète sur **une** vidéo MP4 :

1. la vidéo est publiée en boucle dans MediaMTX ;
2. `ai-engine` détecte, suit et classe les véhicules et publie un flux annoté ;
3. le backend enregistre sessions, événements et statistiques dans PostgreSQL ;
4. le tableau de bord affiche le direct annoté, les compteurs et les événements en temps réel, derrière une authentification Keycloak.

Viennent ensuite : multi-caméras, RTSP réel, zones et places, comptage, alertes, rapports, déploiement Kubernetes. L'ANPR et l'analyse avancée du trafic sont seulement **prévues** dans l'architecture (points d'extension), sans conception détaillée.

## 1.6 Conformité et vie privée

Les images captées contiennent des données personnelles (personnes, plaques). Mesures retenues :

- traitement et stockage 100 % on-premises, aucun envoi à un modèle ou un service externe ;
- conservation configurable avec purge automatique ; valeurs par défaut : événements et captures 30 jours, extraits vidéo 7 jours, positions de suivi 30 jours, statistiques agrégées 2 ans ;
- floutage optionnel des visages et des plaques sur les captures enregistrées ;
- accès aux images limité par rôle et par caméra, et tracé dans le journal d'audit ;
- **avant la mise en production** : formalités auprès de l'APDP (Autorité de Protection des Données Personnelles du Bénin) au titre du Code du numérique, et signalisation de la vidéosurveillance sur site.
