"""Initial schema (docs/03-modele-donnees.md).

Revision ID: 0001
Revises:
"""

from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA = """
CREATE TABLE roles (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code text NOT NULL UNIQUE,
    label text NOT NULL
);

CREATE TABLE users (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    keycloak_id uuid NOT NULL UNIQUE,
    username text NOT NULL,
    display_name text NOT NULL,
    role_id bigint NOT NULL REFERENCES roles (id),
    is_active boolean NOT NULL DEFAULT true,
    last_seen_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cameras (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code text NOT NULL UNIQUE,
    name text NOT NULL,
    source_type text NOT NULL CHECK (source_type IN ('RTSP', 'FILE', 'WEBCAM')),
    host text,
    source_url_encrypted bytea,
    location text,
    description text,
    camera_type text,
    width integer CHECK (width > 0),
    height integer CHECK (height > 0),
    fps numeric(6, 2) CHECK (fps > 0),
    status text NOT NULL DEFAULT 'OFFLINE' CHECK (status IN ('ONLINE', 'OFFLINE', 'CONNECTING', 'ERROR')),
    status_detail text,
    is_enabled boolean NOT NULL DEFAULT true,
    calibration jsonb,
    status_changed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_camera_access (
    user_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    camera_id bigint NOT NULL REFERENCES cameras (id) ON DELETE CASCADE,
    granted_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, camera_id)
);

CREATE TABLE camera_zones (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    camera_id bigint NOT NULL REFERENCES cameras (id) ON DELETE CASCADE,
    name text NOT NULL,
    zone_type text NOT NULL CHECK (zone_type IN ('PARKING', 'TRAFFIC', 'ENTRY', 'EXIT', 'RESTRICTED', 'LOADING')),
    polygon jsonb NOT NULL,
    max_parking_seconds integer CHECK (max_parking_seconds > 0),
    is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE parking_spaces (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    camera_id bigint NOT NULL REFERENCES cameras (id) ON DELETE CASCADE,
    zone_id bigint REFERENCES camera_zones (id) ON DELETE SET NULL,
    label text NOT NULL,
    polygon jsonb NOT NULL,
    status text NOT NULL DEFAULT 'FREE' CHECK (status IN ('FREE', 'OCCUPIED', 'UNAVAILABLE')),
    occupied_by_session_id uuid,
    status_changed_at timestamptz
);

CREATE TABLE counting_lines (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    camera_id bigint NOT NULL REFERENCES cameras (id) ON DELETE CASCADE,
    name text NOT NULL,
    start_point jsonb NOT NULL,
    end_point jsonb NOT NULL,
    in_direction text NOT NULL CHECK (in_direction IN ('LEFT_TO_RIGHT', 'RIGHT_TO_LEFT')),
    is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE ai_configurations (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    camera_id bigint REFERENCES cameras (id) ON DELETE CASCADE,
    version integer NOT NULL CHECK (version > 0),
    model_name text NOT NULL CHECK (model_name IN ('yolo11n', 'yolo11s', 'yolo11m')),
    detection jsonb NOT NULL,
    behavior jsonb NOT NULL,
    display jsonb NOT NULL,
    is_current boolean NOT NULL DEFAULT false,
    created_by bigint REFERENCES users (id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ai_configurations_one_current ON ai_configurations (camera_id) NULLS NOT DISTINCT WHERE is_current;
CREATE UNIQUE INDEX ai_configurations_version ON ai_configurations (camera_id, version) NULLS NOT DISTINCT;

CREATE TABLE tracking_sessions (
    id uuid PRIMARY KEY,
    camera_id bigint NOT NULL REFERENCES cameras (id) ON DELETE CASCADE,
    display_number integer NOT NULL,
    category text NOT NULL,
    state text NOT NULL CHECK (state IN ('UNKNOWN', 'DRIVING', 'STOPPED', 'PARKED')),
    max_confidence numeric(4, 3),
    first_seen_at timestamptz NOT NULL,
    last_seen_at timestamptz NOT NULL,
    parked_since timestamptz,
    parked_seconds integer NOT NULL DEFAULT 0,
    events_count integer NOT NULL DEFAULT 0,
    closed_at timestamptz
);
CREATE UNIQUE INDEX tracking_sessions_open_number ON tracking_sessions (camera_id, display_number) WHERE closed_at IS NULL;
CREATE INDEX tracking_sessions_camera_time ON tracking_sessions (camera_id, first_seen_at DESC);
CREATE INDEX tracking_sessions_open_state ON tracking_sessions (camera_id, state) WHERE closed_at IS NULL;
CREATE INDEX tracking_sessions_category_time ON tracking_sessions (category, first_seen_at DESC);

CREATE TABLE tracking_positions (
    id bigint GENERATED ALWAYS AS IDENTITY,
    session_id uuid NOT NULL REFERENCES tracking_sessions (id) ON DELETE CASCADE,
    camera_id bigint NOT NULL,
    recorded_at timestamptz NOT NULL,
    x real NOT NULL,
    y real NOT NULL,
    speed real,
    state text NOT NULL,
    PRIMARY KEY (id, recorded_at)
) PARTITION BY RANGE (recorded_at);
CREATE INDEX tracking_positions_session_time ON tracking_positions (session_id, recorded_at);
CREATE INDEX tracking_positions_time_brin ON tracking_positions USING brin (recorded_at);

CREATE TABLE vehicle_events (
    id bigint GENERATED ALWAYS AS IDENTITY,
    camera_id bigint NOT NULL REFERENCES cameras (id) ON DELETE CASCADE,
    session_id uuid,
    event_type text NOT NULL,
    occurred_at timestamptz NOT NULL,
    zone_id bigint,
    parking_space_id bigint,
    counting_line_id bigint,
    direction text,
    category text,
    context jsonb,
    snapshot_path text,
    clip_path text,
    PRIMARY KEY (id, occurred_at)
) PARTITION BY RANGE (occurred_at);
CREATE INDEX vehicle_events_camera_time ON vehicle_events (camera_id, occurred_at DESC);
CREATE INDEX vehicle_events_type_time ON vehicle_events (event_type, occurred_at DESC);
CREATE INDEX vehicle_events_session ON vehicle_events (session_id);

CREATE TABLE alerts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    camera_id bigint NOT NULL REFERENCES cameras (id) ON DELETE CASCADE,
    event_id bigint,
    session_id uuid,
    alert_type text NOT NULL,
    severity text NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
    description text,
    snapshot_path text,
    status text NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'ACKNOWLEDGED', 'RESOLVED')),
    raised_at timestamptz NOT NULL DEFAULT now(),
    acknowledged_by bigint REFERENCES users (id) ON DELETE SET NULL,
    acknowledged_at timestamptz,
    resolved_by bigint REFERENCES users (id) ON DELETE SET NULL,
    resolved_at timestamptz
);
CREATE INDEX alerts_status_time ON alerts (status, raised_at DESC);
CREATE INDEX alerts_camera_time ON alerts (camera_id, raised_at DESC);

CREATE TABLE camera_statistics (
    camera_id bigint NOT NULL REFERENCES cameras (id) ON DELETE CASCADE,
    bucket_start timestamptz NOT NULL,
    category text NOT NULL,
    detected_count integer NOT NULL DEFAULT 0,
    entries_count integer NOT NULL DEFAULT 0,
    exits_count integer NOT NULL DEFAULT 0,
    parked_count integer NOT NULL DEFAULT 0,
    driving_count integer NOT NULL DEFAULT 0,
    stopped_count integer NOT NULL DEFAULT 0,
    occupied_spaces integer,
    total_spaces integer,
    avg_parked_seconds integer,
    PRIMARY KEY (camera_id, bucket_start, category)
);

CREATE TABLE system_logs (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    occurred_at timestamptz NOT NULL DEFAULT now(),
    actor_id bigint REFERENCES users (id) ON DELETE SET NULL,
    actor_type text NOT NULL CHECK (actor_type IN ('USER', 'SERVICE', 'SYSTEM')),
    action text NOT NULL,
    target_type text,
    target_id text,
    outcome text NOT NULL CHECK (outcome IN ('SUCCESS', 'DENIED', 'ERROR')),
    ip_address inet,
    details jsonb
);
CREATE INDEX system_logs_time ON system_logs (occurred_at DESC);
CREATE INDEX system_logs_actor_time ON system_logs (actor_id, occurred_at DESC);

CREATE TABLE retention_policies (
    data_key text PRIMARY KEY,
    retention_days integer NOT NULL CHECK (retention_days > 0),
    updated_by bigint REFERENCES users (id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO roles (code, label) VALUES
    ('SUPER_ADMIN', 'Super administrateur'), ('ADMIN', 'Administrateur'), ('SUPERVISOR', 'Superviseur'),
    ('OPERATOR', 'Opérateur'), ('AI_ENGINE', 'Service moteur IA');

INSERT INTO retention_policies (data_key, retention_days) VALUES
    ('tracking_positions', 30), ('vehicle_events', 30), ('snapshots', 30), ('clips', 7),
    ('closed_tracking_sessions', 90), ('resolved_alerts', 180), ('camera_statistics', 730), ('system_logs', 365);

-- Called by the migration and, from phase 10, ahead of each month by the backend worker.
CREATE FUNCTION create_monthly_partition(parent regclass, month date) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    start_at date := date_trunc('month', month);
    name text := format('%s_y%sm%s', parent::text, to_char(start_at, 'YYYY'), to_char(start_at, 'MM'));
BEGIN
    EXECUTE format(
        'CREATE TABLE IF NOT EXISTS %I PARTITION OF %s FOR VALUES FROM (%L) TO (%L)',
        name, parent, start_at, start_at + interval '1 month'
    );
END;
$$;

-- Rows outside the created months land here instead of failing the insert.
CREATE TABLE tracking_positions_default PARTITION OF tracking_positions DEFAULT;
CREATE TABLE vehicle_events_default PARTITION OF vehicle_events DEFAULT;

SELECT create_monthly_partition(parent, (date_trunc('month', now()) + make_interval(months => offset_month))::date)
FROM unnest(ARRAY['tracking_positions'::regclass, 'vehicle_events'::regclass]) AS parent,
     generate_series(0, 2) AS offset_month;
"""

DROP = """
DROP TABLE IF EXISTS retention_policies, system_logs, camera_statistics, alerts, vehicle_events, tracking_positions,
    tracking_sessions, ai_configurations, counting_lines, parking_spaces, camera_zones, user_camera_access, cameras,
    users, roles CASCADE;
DROP FUNCTION IF EXISTS create_monthly_partition(regclass, date);
"""


def _statements(script: str) -> list[str]:
    # asyncpg runs one statement per call; split on top-level semicolons, keeping $$ bodies whole.
    statements, current, quoted = [], [], False
    for line in script.splitlines():
        if line.lstrip().startswith("--") and not quoted:
            continue
        current.append(line)
        quoted ^= line.count("$$") % 2 == 1
        if not quoted and line.rstrip().endswith(";"):
            statements.append("\n".join(current).strip())
            current = []
    return [statement for statement in statements if statement]


def upgrade() -> None:
    for statement in _statements(SCHEMA):
        op.execute(statement)


def downgrade() -> None:
    for statement in _statements(DROP):
        op.execute(statement)
