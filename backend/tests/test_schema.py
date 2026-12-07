from datetime import UTC, datetime

import pytest
from alembic import command
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from tests.conftest import alembic_config

TABLES = {
    "roles", "users", "user_camera_access", "cameras", "camera_zones", "parking_spaces", "counting_lines",
    "ai_configurations", "tracking_sessions", "tracking_positions", "vehicle_events", "alerts",
    "camera_statistics", "system_logs", "retention_policies",
}


async def camera(connection, code="CAM-1") -> int:
    return (await connection.execute(text(
        "INSERT INTO cameras (code, name, source_type) VALUES (:code, 'Camera', 'FILE') RETURNING id"
    ), {"code": code})).scalar_one()


async def test_migration_creates_all_tables(db_engine):
    async with db_engine.connect() as connection:
        names = set((await connection.execute(text(
            "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"
        ))).scalars())

    assert TABLES <= names


async def test_roles_and_retention_defaults_are_seeded(db_engine):
    async with db_engine.connect() as connection:
        roles = set((await connection.execute(text("SELECT code FROM roles"))).scalars())
        retention = (await connection.execute(text("SELECT count(*) FROM retention_policies"))).scalar_one()

    assert roles == {"SUPER_ADMIN", "ADMIN", "SUPERVISOR", "OPERATOR", "AI_ENGINE"}
    assert retention > 0


async def test_positions_go_to_their_monthly_partition(db_engine):
    now = datetime.now(UTC)
    async with db_engine.begin() as connection:
        camera_id = await camera(connection)
        session_id = (await connection.execute(text(
            "INSERT INTO tracking_sessions (id, camera_id, display_number, category, state, first_seen_at, last_seen_at)"
            " VALUES (gen_random_uuid(), :camera, 1, 'car', 'UNKNOWN', :now, :now) RETURNING id"
        ), {"camera": camera_id, "now": now})).scalar_one()
        await connection.execute(text(
            "INSERT INTO tracking_positions (session_id, camera_id, recorded_at, x, y, state)"
            " VALUES (:session, :camera, :now, 0.5, 0.5, 'UNKNOWN')"
        ), {"session": session_id, "camera": camera_id, "now": now})
        partition = (await connection.execute(text("SELECT tableoid::regclass::text FROM tracking_positions"))).scalar_one()

    assert partition == f"tracking_positions_y{now:%Y}m{now:%m}"


async def test_only_one_current_ai_configuration_per_camera(db_engine):
    insert = text(
        "INSERT INTO ai_configurations (camera_id, version, model_name, detection, behavior, display, is_current)"
        " VALUES (:camera, :version, 'yolo11n', '{}', '{}', '{}', true)"
    )
    async with db_engine.begin() as connection:
        camera_id = await camera(connection)
        await connection.execute(insert, {"camera": camera_id, "version": 1})

    with pytest.raises(IntegrityError):
        async with db_engine.begin() as connection:
            await connection.execute(insert, {"camera": camera_id, "version": 2})


async def test_unknown_camera_status_is_rejected(db_engine):
    with pytest.raises(IntegrityError):
        async with db_engine.begin() as connection:
            await connection.execute(text(
                "INSERT INTO cameras (code, name, source_type, status) VALUES ('X', 'X', 'FILE', 'BROKEN')"
            ))


def test_downgrade_then_upgrade():
    command.downgrade(alembic_config(), "base")
    command.upgrade(alembic_config(), "head")


async def test_models_match_the_migration(db_engine):
    from app.models import Base

    async with db_engine.connect() as connection:
        rows = (await connection.execute(text(
            "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'"
        ))).all()
    columns = {(table, column) for table, column in rows}

    mapped = {(table.name, column.name) for table in Base.metadata.tables.values() for column in table.columns}
    assert mapped - columns == set()
