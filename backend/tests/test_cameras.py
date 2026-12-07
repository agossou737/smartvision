import logging

from sqlalchemy import text

RTSP = {"code": "GATE-1", "name": "Gate", "source_type": "RTSP", "source_url": "rtsp://user:secret@10.0.0.5:554/stream"}


async def test_an_admin_creates_a_camera_without_exposing_credentials(client, login, db_engine, caplog):
    caplog.set_level(logging.DEBUG)
    admin = await login("ADMIN")

    response = await client.post("/api/v1/cameras", json=RTSP, headers=admin.headers)

    assert response.status_code == 201
    body = response.json()
    assert body["host"] == "10.0.0.5:554"
    assert "source_url" not in body
    assert "secret" not in response.text
    assert "secret" not in caplog.text
    async with db_engine.connect() as connection:
        stored = (await connection.execute(text("SELECT source_url_encrypted FROM cameras"))).scalar_one()
        audit = (await connection.execute(text("SELECT action, outcome, target_id FROM system_logs"))).all()
    assert b"secret" not in stored
    assert audit == [("CAMERA_CREATED", "SUCCESS", str(body["id"]))]


async def test_the_creating_admin_gets_access_to_the_camera(client, login):
    admin = await login("ADMIN")
    camera_id = (await client.post("/api/v1/cameras", json=RTSP, headers=admin.headers)).json()["id"]

    assert (await client.get(f"/api/v1/cameras/{camera_id}", headers=admin.headers)).status_code == 200


async def test_an_rtsp_camera_needs_an_rtsp_url(client, login):
    admin = await login("ADMIN")

    response = await client.post("/api/v1/cameras", json=RTSP | {"source_url": "http://10.0.0.5/stream"}, headers=admin.headers)

    assert response.status_code == 422


async def test_an_operator_cannot_create_a_camera(client, login):
    operator = await login("OPERATOR")

    assert (await client.post("/api/v1/cameras", json=RTSP, headers=operator.headers)).status_code == 403


async def test_a_camera_without_access_is_not_found(client, login, create_camera):
    camera_id = await create_camera()
    operator = await login("OPERATOR")

    assert (await client.get(f"/api/v1/cameras/{camera_id}", headers=operator.headers)).status_code == 404
    await operator.grant(camera_id)
    assert (await client.get(f"/api/v1/cameras/{camera_id}", headers=operator.headers)).status_code == 200


async def test_listing_is_limited_to_accessible_cameras(client, login, create_camera):
    first, second = await create_camera("CAM-1"), await create_camera("CAM-2")
    admin = await login("ADMIN")
    await admin.grant(second)
    super_admin = await login("SUPER_ADMIN")

    mine = (await client.get("/api/v1/cameras", headers=admin.headers)).json()
    everything = (await client.get("/api/v1/cameras", headers=super_admin.headers)).json()

    assert [camera["id"] for camera in mine["items"]] == [second]
    assert [camera["id"] for camera in everything["items"]] == [first, second]
    assert everything["next_cursor"] is None


async def test_listing_pages_follow_the_cursor(client, login, create_camera):
    ids = [await create_camera(f"CAM-{n}") for n in range(5)]
    super_admin = await login("SUPER_ADMIN")

    first = (await client.get("/api/v1/cameras?limit=2", headers=super_admin.headers)).json()
    second = (await client.get(f"/api/v1/cameras?limit=2&cursor={first['next_cursor']}", headers=super_admin.headers)).json()
    third = (await client.get(f"/api/v1/cameras?limit=2&cursor={second['next_cursor']}", headers=super_admin.headers)).json()

    assert [c["id"] for page in (first, second, third) for c in page["items"]] == ids
    assert third["next_cursor"] is None


async def test_a_garbage_cursor_is_a_bad_request(client, login):
    super_admin = await login("SUPER_ADMIN")

    response = await client.get("/api/v1/cameras?cursor=garbage", headers=super_admin.headers)

    assert response.status_code == 400
    assert response.headers["content-type"].startswith("application/problem+json")


async def test_a_limit_above_200_is_rejected(client, login):
    super_admin = await login("SUPER_ADMIN")

    assert (await client.get("/api/v1/cameras?limit=500", headers=super_admin.headers)).status_code == 422


async def test_an_admin_updates_a_camera_and_a_supervisor_cannot(client, login, create_camera):
    camera_id = await create_camera()
    admin, supervisor = await login("ADMIN"), await login("SUPERVISOR")
    await admin.grant(camera_id)
    await supervisor.grant(camera_id)

    updated = await client.patch(f"/api/v1/cameras/{camera_id}", json={"name": "Renamed"}, headers=admin.headers)
    refused = await client.patch(f"/api/v1/cameras/{camera_id}", json={"name": "Nope"}, headers=supervisor.headers)

    assert updated.status_code == 200
    assert updated.json()["name"] == "Renamed"
    assert refused.status_code == 403


async def test_delete_disables_and_permanent_delete_needs_a_super_admin(client, login, create_camera, db_engine):
    camera_id = await create_camera()
    async with db_engine.begin() as connection:
        await connection.execute(text(
            "INSERT INTO camera_zones (camera_id, name, zone_type, polygon) VALUES (:id, 'Z', 'PARKING', '[[0,0],[1,0],[1,1]]')"
        ), {"id": camera_id})
    admin, super_admin = await login("ADMIN"), await login("SUPER_ADMIN")
    await admin.grant(camera_id)

    assert (await client.delete(f"/api/v1/cameras/{camera_id}", headers=admin.headers)).status_code == 204
    assert (await client.get(f"/api/v1/cameras/{camera_id}", headers=admin.headers)).json()["is_enabled"] is False
    assert (await client.delete(f"/api/v1/cameras/{camera_id}?permanent=true", headers=admin.headers)).status_code == 403
    assert (await client.delete(f"/api/v1/cameras/{camera_id}?permanent=true", headers=super_admin.headers)).status_code == 204
    assert (await client.get(f"/api/v1/cameras/{camera_id}", headers=super_admin.headers)).status_code == 404
    async with db_engine.connect() as connection:
        assert (await connection.execute(text("SELECT count(*) FROM camera_zones"))).scalar_one() == 0


async def test_a_duplicate_code_is_a_conflict(client, login, create_camera):
    await create_camera("CAM-1")
    super_admin = await login("SUPER_ADMIN")
    body = {"code": "CAM-1", "name": "Again", "source_type": "FILE", "source_url": "/videos/a.mp4"}

    assert (await client.post("/api/v1/cameras", json=body, headers=super_admin.headers)).status_code == 409
