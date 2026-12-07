import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import text

START = datetime(2026, 12, 7, 8, 0, tzinfo=UTC)


async def add_sessions(db_engine, camera_id, count, *, state="DRIVING", category="car", start=START):
    ids = []
    async with db_engine.begin() as connection:
        for n in range(count):
            session_id = uuid.uuid4()
            seen = start + timedelta(seconds=n)
            await connection.execute(text(
                "INSERT INTO tracking_sessions (id, camera_id, display_number, category, state, first_seen_at, last_seen_at, closed_at)"
                " VALUES (:id, :camera, :number, :category, :state, :seen, :seen, :seen)"
            ), {"id": session_id, "camera": camera_id, "number": n + 1, "category": category, "state": state, "seen": seen})
            ids.append(str(session_id))
    return ids


@pytest.fixture
async def operator_camera(login, create_camera):
    camera_id = await create_camera()
    operator = await login("OPERATOR")
    await operator.grant(camera_id)
    return operator, camera_id


async def test_sessions_page_through_without_gaps_or_duplicates(client, operator_camera, db_engine):
    operator, camera_id = operator_camera
    ids = await add_sessions(db_engine, camera_id, 120)

    seen, cursor, sizes = [], None, []
    while True:
        url = "/api/v1/sessions" + (f"?cursor={cursor}" if cursor else "")
        page = (await client.get(url, headers=operator.headers)).json()
        sizes.append(len(page["items"]))
        seen += [item["id"] for item in page["items"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break

    assert sizes == [50, 50, 20]
    assert seen == list(reversed(ids))  # newest first


async def test_sessions_of_other_cameras_are_hidden(client, operator_camera, create_camera, db_engine):
    operator, camera_id = operator_camera
    other = await create_camera("CAM-2")
    [mine] = await add_sessions(db_engine, camera_id, 1)
    [theirs] = await add_sessions(db_engine, other, 1)

    listed = (await client.get("/api/v1/sessions", headers=operator.headers)).json()["items"]

    assert [item["id"] for item in listed] == [mine]
    assert (await client.get(f"/api/v1/sessions/{theirs}", headers=operator.headers)).status_code == 404
    assert (await client.get(f"/api/v1/sessions/{mine}", headers=operator.headers)).status_code == 200


async def test_sessions_are_filtered_by_state_and_time(client, operator_camera, db_engine):
    operator, camera_id = operator_camera
    await add_sessions(db_engine, camera_id, 3, state="DRIVING")
    parked = await add_sessions(db_engine, camera_id, 2, state="PARKED", start=START + timedelta(hours=1))

    by_state = (await client.get("/api/v1/sessions?state=PARKED", headers=operator.headers)).json()["items"]
    by_time = (await client.get(
        "/api/v1/sessions", params={"from": (START + timedelta(minutes=30)).isoformat()}, headers=operator.headers
    )).json()["items"]

    assert {item["id"] for item in by_state} == set(parked)
    assert {item["id"] for item in by_time} == set(parked)


async def test_a_session_trajectory_is_in_time_order(client, operator_camera, db_engine):
    operator, camera_id = operator_camera
    [session_id] = await add_sessions(db_engine, camera_id, 1)
    async with db_engine.begin() as connection:
        for second in (3, 1, 2):
            await connection.execute(text(
                "INSERT INTO tracking_positions (session_id, camera_id, recorded_at, x, y, state)"
                " VALUES (:session, :camera, :at, :x, 0.5, 'DRIVING')"
            ), {"session": session_id, "camera": camera_id, "at": START + timedelta(seconds=second), "x": second / 10})

    positions = (await client.get(f"/api/v1/sessions/{session_id}/positions", headers=operator.headers)).json()["items"]

    assert [position["x"] for position in positions] == pytest.approx([0.1, 0.2, 0.3])


async def test_events_are_filtered_by_type_and_session(client, operator_camera, db_engine):
    operator, camera_id = operator_camera
    [session_id] = await add_sessions(db_engine, camera_id, 1)
    async with db_engine.begin() as connection:
        for minute, event_type in enumerate(["VEHICLE_MOVING", "VEHICLE_PARKED", "PARKING_OCCUPIED"]):
            await connection.execute(text(
                "INSERT INTO vehicle_events (camera_id, session_id, event_type, occurred_at, parking_space_id, context)"
                " VALUES (:camera, :session, :type, :at, 7, '{\"state\": \"PARKED\"}')"
            ), {"camera": camera_id, "session": session_id, "type": event_type, "at": START + timedelta(minutes=minute)})

    everything = (await client.get(f"/api/v1/events?session_id={session_id}", headers=operator.headers)).json()["items"]
    parked = (await client.get("/api/v1/events?event_type=VEHICLE_PARKED", headers=operator.headers)).json()["items"]

    assert [event["event_type"] for event in everything] == ["PARKING_OCCUPIED", "VEHICLE_PARKED", "VEHICLE_MOVING"]
    assert [event["event_type"] for event in parked] == ["VEHICLE_PARKED"]
    assert parked[0]["context"] == {"state": "PARKED"}


async def test_the_ai_engine_account_cannot_read_history(client, login):
    service = await login("AI_ENGINE")

    assert (await client.get("/api/v1/sessions", headers=service.headers)).status_code == 403
