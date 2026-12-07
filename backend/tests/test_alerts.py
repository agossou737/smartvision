from sqlalchemy import text

from tests.conftest import insert_alert


async def test_a_supervisor_acknowledges_then_resolves_an_alert(client, login, create_camera, db_engine):
    camera_id = await create_camera()
    supervisor = await login("SUPERVISOR")
    await supervisor.grant(camera_id)
    alert_id = await insert_alert(db_engine, camera_id)

    acknowledged = await client.post(f"/api/v1/alerts/{alert_id}/acknowledge", headers=supervisor.headers)
    resolved = await client.post(f"/api/v1/alerts/{alert_id}/resolve", headers=supervisor.headers)

    assert acknowledged.status_code == 200
    assert acknowledged.json()["status"] == "ACKNOWLEDGED"
    assert acknowledged.json()["acknowledged_by"] == supervisor.user_id
    assert resolved.json()["status"] == "RESOLVED"
    assert resolved.json()["resolved_at"] is not None
    async with db_engine.connect() as connection:
        actions = (await connection.execute(text("SELECT action FROM system_logs WHERE target_type = 'alert' ORDER BY id"))).scalars()
        assert list(actions) == ["ALERT_ACKNOWLEDGED", "ALERT_RESOLVED"]


async def test_an_alert_cannot_be_acknowledged_twice(client, login, create_camera, db_engine):
    camera_id = await create_camera()
    supervisor = await login("SUPERVISOR")
    await supervisor.grant(camera_id)
    alert_id = await insert_alert(db_engine, camera_id)
    await client.post(f"/api/v1/alerts/{alert_id}/acknowledge", headers=supervisor.headers)

    assert (await client.post(f"/api/v1/alerts/{alert_id}/acknowledge", headers=supervisor.headers)).status_code == 409


async def test_a_new_alert_can_be_resolved_directly(client, login, create_camera, db_engine):
    camera_id = await create_camera()
    admin = await login("ADMIN")
    await admin.grant(camera_id)
    alert_id = await insert_alert(db_engine, camera_id)

    assert (await client.post(f"/api/v1/alerts/{alert_id}/resolve", headers=admin.headers)).json()["status"] == "RESOLVED"
    assert (await client.post(f"/api/v1/alerts/{alert_id}/resolve", headers=admin.headers)).status_code == 409


async def test_an_operator_reads_but_cannot_handle_alerts(client, login, create_camera, db_engine):
    camera_id = await create_camera()
    operator = await login("OPERATOR")
    await operator.grant(camera_id)
    alert_id = await insert_alert(db_engine, camera_id)

    listed = (await client.get("/api/v1/alerts?status=NEW", headers=operator.headers)).json()["items"]
    refused = await client.post(f"/api/v1/alerts/{alert_id}/acknowledge", headers=operator.headers)

    assert [alert["id"] for alert in listed] == [alert_id]
    assert refused.status_code == 403


async def test_an_alert_of_an_inaccessible_camera_is_not_found(client, login, create_camera, db_engine):
    alert_id = await insert_alert(db_engine, await create_camera())
    supervisor = await login("SUPERVISOR")

    assert (await client.post(f"/api/v1/alerts/{alert_id}/acknowledge", headers=supervisor.headers)).status_code == 404
    assert (await client.get("/api/v1/alerts", headers=supervisor.headers)).json()["items"] == []
