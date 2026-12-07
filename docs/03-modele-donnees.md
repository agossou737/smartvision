# 3. Modèle de données (PostgreSQL)

## 3.1 Conventions

- Noms de tables et de colonnes en anglais, `snake_case`, au pluriel pour les tables.
- Clés primaires `bigint` générées (`GENERATED ALWAYS AS IDENTITY`), sauf `tracking_sessions` (UUID, généré par le moteur IA pour éviter un aller-retour avant le premier événement).
- Horodatages en `timestamptz` (UTC).
- Géométries stockées en coordonnées **normalisées entre 0 et 1** dans des colonnes `jsonb` (`[[x, y], ...]`), validées par Pydantic. PostGIS n'est pas nécessaire : les calculs géométriques se font dans le moteur IA.
- Énumérations en `text` avec contrainte `CHECK`, plus simples à faire évoluer avec Alembic que les types `ENUM` natifs.
- Toutes les migrations passent par Alembic.

## 3.2 Schéma relationnel

```mermaid
erDiagram
    roles ||--o{ users : "role_id"
    users ||--o{ user_camera_access : ""
    cameras ||--o{ user_camera_access : ""
    cameras ||--o{ camera_zones : ""
    cameras ||--o{ parking_spaces : ""
    camera_zones ||--o{ parking_spaces : "zone_id (optionnel)"
    cameras ||--o{ counting_lines : ""
    cameras ||--o{ ai_configurations : ""
    cameras ||--o{ tracking_sessions : ""
    tracking_sessions ||--o{ tracking_positions : ""
    tracking_sessions ||--o{ vehicle_events : ""
    cameras ||--o{ vehicle_events : ""
    vehicle_events ||--o| alerts : "event_id"
    cameras ||--o{ alerts : ""
    users ||--o{ alerts : "acknowledged_by, resolved_by"
    cameras ||--o{ camera_statistics : ""
    users ||--o{ system_logs : "actor_id"

    roles {
        bigint id PK
        text code UK "SUPER_ADMIN, ADMIN, SUPERVISOR, OPERATOR"
        text label
    }
    users {
        bigint id PK
        uuid keycloak_id UK
        text username
        text display_name
        bigint role_id FK
        boolean is_active
        timestamptz last_seen_at
        timestamptz created_at
    }
    user_camera_access {
        bigint user_id PK, FK
        bigint camera_id PK, FK
        timestamptz granted_at
    }
    cameras {
        bigint id PK
        text code UK
        text name
        text source_type "RTSP, FILE, WEBCAM"
        text host "sans identifiants"
        bytea source_url_encrypted
        text location
        text description
        text camera_type
        int width
        int height
        numeric fps
        text status "ONLINE, OFFLINE, CONNECTING, ERROR"
        text status_detail
        boolean is_enabled
        jsonb calibration "homographie, optionnelle"
        timestamptz status_changed_at
        timestamptz created_at
        timestamptz updated_at
    }
    camera_zones {
        bigint id PK
        bigint camera_id FK
        text name
        text zone_type "PARKING, TRAFFIC, ENTRY, EXIT, RESTRICTED, LOADING"
        jsonb polygon
        int max_parking_seconds "optionnel"
        boolean is_active
    }
    parking_spaces {
        bigint id PK
        bigint camera_id FK
        bigint zone_id FK
        text label
        jsonb polygon
        text status "FREE, OCCUPIED, UNAVAILABLE"
        uuid occupied_by_session_id
        timestamptz status_changed_at
    }
    counting_lines {
        bigint id PK
        bigint camera_id FK
        text name
        jsonb start_point
        jsonb end_point
        text in_direction "LEFT_TO_RIGHT, RIGHT_TO_LEFT"
        boolean is_active
    }
    ai_configurations {
        bigint id PK
        bigint camera_id FK "NULL = défaut global"
        int version
        text model_name "yolo11n, yolo11s, yolo11m"
        jsonb detection "seuil, imgsz, fps analyse, classes, surface min"
        jsonb behavior "paramètres section 2.6"
        jsonb display "annotations, scores"
        boolean is_current
        bigint created_by FK
        timestamptz created_at
    }
    tracking_sessions {
        uuid id PK
        bigint camera_id FK
        int display_number
        text category
        text state
        numeric max_confidence
        timestamptz first_seen_at
        timestamptz last_seen_at
        timestamptz parked_since
        int parked_seconds
        int events_count
        timestamptz closed_at
    }
    tracking_positions {
        bigint id PK
        uuid session_id FK
        bigint camera_id
        timestamptz recorded_at
        real x
        real y
        real speed
        text state
    }
    vehicle_events {
        bigint id PK
        bigint camera_id FK
        uuid session_id FK "NULL pour les événements caméra"
        text event_type
        timestamptz occurred_at
        bigint zone_id
        bigint parking_space_id
        bigint counting_line_id
        text direction
        text category
        jsonb context
        text snapshot_path
        text clip_path
    }
    alerts {
        bigint id PK
        bigint camera_id FK
        bigint event_id "référence logique"
        uuid session_id
        text alert_type
        text severity "INFO, WARNING, CRITICAL"
        text description
        text snapshot_path
        text status "NEW, ACKNOWLEDGED, RESOLVED"
        timestamptz raised_at
        bigint acknowledged_by FK
        timestamptz acknowledged_at
        bigint resolved_by FK
        timestamptz resolved_at
    }
    camera_statistics {
        bigint camera_id PK, FK
        timestamptz bucket_start PK "tranche de 5 min"
        text category PK
        int detected_count
        int entries_count
        int exits_count
        int parked_count
        int driving_count
        int stopped_count
        int occupied_spaces
        int total_spaces
        int avg_parked_seconds
    }
    system_logs {
        bigint id PK
        timestamptz occurred_at
        bigint actor_id FK
        text actor_type "USER, SERVICE, SYSTEM"
        text action
        text target_type
        text target_id
        text outcome "SUCCESS, DENIED, ERROR"
        inet ip_address
        jsonb details "sans données personnelles"
    }
```

Tables ajoutées par rapport au minimum du cahier des charges :

- `user_camera_access` : droits par caméra pour ADMIN, SUPERVISOR et OPERATOR.
- `counting_lines` : lignes virtuelles du comptage (module 7).
- `retention_policies` : durées de conservation (section 3.6), une ligne par type de donnée (`data_key` en clé primaire, `retention_days`, `updated_by`, `updated_at`).

## 3.3 Règles d'intégrité

- `ai_configurations` : un index unique partiel `(camera_id) WHERE is_current` garantit une seule configuration courante par caméra. Chaque modification crée une nouvelle version, ce qui donne un historique et un retour arrière.
- `tracking_sessions.display_number` : unique par `(camera_id, display_number)` parmi les sessions ouvertes. Le compteur repart d'un numéro stocké dans Redis à chaque redémarrage du worker.
- `parking_spaces.occupied_by_session_id` : référence logique (sans clé étrangère) pour ne pas bloquer la purge des sessions.
- `alerts.event_id` : référence logique, elle aussi. PostgreSQL n'accepte une clé étrangère vers `vehicle_events`, partitionnée, que si elle inclut la colonne de partition `occurred_at`.
- Suppression d'une caméra : **désactivation** (`is_enabled = false`) par défaut. Une suppression définitive, réservée à SUPER_ADMIN, entraîne la suppression en cascade de ses zones, places, lignes et configurations ; l'historique est ensuite purgé par la politique de conservation.

## 3.4 Index

| Table | Index | Usage |
| --- | --- | --- |
| `tracking_sessions` | `(camera_id, first_seen_at DESC)` | Historique filtré par caméra et date |
| `tracking_sessions` | `(camera_id, state) WHERE closed_at IS NULL` | Véhicules présents par état (tableau de bord) |
| `tracking_sessions` | `(category, first_seen_at DESC)` | Filtre par catégorie |
| `tracking_positions` | `(session_id, recorded_at)` | Trajectoire d'un véhicule |
| `tracking_positions` | BRIN `(recorded_at)` | Purge et plages temporelles sur un gros volume |
| `vehicle_events` | `(camera_id, occurred_at DESC)` | Fil d'événements par caméra |
| `vehicle_events` | `(event_type, occurred_at DESC)` | Filtre par type |
| `vehicle_events` | `(session_id)` | Événements d'un véhicule |
| `alerts` | `(status, raised_at DESC)` | Alertes à traiter |
| `alerts` | `(camera_id, raised_at DESC)` | Alertes par caméra |
| `camera_statistics` | clé primaire `(camera_id, bucket_start, category)` | Graphiques par période |
| `system_logs` | `(occurred_at DESC)`, `(actor_id, occurred_at DESC)` | Audit |

## 3.5 Volumétrie et partitionnement

Hypothèse : 1 caméra de parking, 50 véhicules présents en moyenne, 300 sessions par jour.

| Table | Volume par caméra et par jour | Traitement |
| --- | --- | --- |
| `tracking_positions` | environ 4,3 millions de lignes (1 point par seconde par véhicule présent) | Partitionnement **mensuel** par `recorded_at` ; purge par `DROP PARTITION` |
| `vehicle_events` | quelques milliers | Partitionnement mensuel par `occurred_at` |

La fonction SQL `create_monthly_partition(table, mois)` crée une partition mensuelle si elle n'existe pas. La migration initiale l'appelle pour le mois courant et les deux suivants ; le worker du backend l'appellera chaque mois à partir de la phase 10. Une partition `DEFAULT` par table reçoit les lignes hors des mois créés, pour qu'aucune insertion n'échoue ; elle doit rester vide en fonctionnement normal.
| `tracking_sessions` | environ 300 | Table simple |
| `camera_statistics` | 288 tranches par catégorie | Table simple |

Note : pour les véhicules PARKED, le point par seconde est redondant. Le moteur passe à **1 point par minute** pour les sessions PARKED, ce qui divise le volume d'un parking par 30 à 50 environ. ClickHouse reste une évolution possible si l'analytique dépasse ce que PostgreSQL absorbe.

## 3.6 Conservation

Une table `retention_policies` (clé, durée en jours, modifiable par SUPER_ADMIN) pilote la tâche de purge quotidienne :

| Donnée | Défaut |
| --- | --- |
| `tracking_positions` | 30 jours |
| `vehicle_events`, captures | 30 jours |
| Extraits vidéo | 7 jours |
| `tracking_sessions` clôturées | 90 jours |
| `alerts` résolues | 180 jours |
| `camera_statistics` | 2 ans |
| `system_logs` | 1 an |

La purge supprime les fichiers du volume média avant les lignes qui les référencent, et la journalise dans `system_logs`.
