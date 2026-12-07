async def test_a_super_admin_grants_and_revokes_cameras(client, login, create_camera):
    camera_id = await create_camera()
    super_admin, operator = await login("SUPER_ADMIN"), await login("OPERATOR")
    url = f"/api/v1/users/{operator.user_id}/cameras"

    granted = await client.put(url, json={"camera_ids": [camera_id]}, headers=super_admin.headers)
    visible = (await client.get("/api/v1/cameras", headers=operator.headers)).json()["items"]
    await client.put(url, json={"camera_ids": []}, headers=super_admin.headers)
    hidden = (await client.get("/api/v1/cameras", headers=operator.headers)).json()["items"]

    assert granted.status_code == 200
    assert granted.json()["camera_ids"] == [camera_id]
    assert [camera["id"] for camera in visible] == [camera_id]
    assert hidden == []


async def test_granting_an_unknown_camera_is_rejected(client, login):
    super_admin, operator = await login("SUPER_ADMIN"), await login("OPERATOR")

    response = await client.put(f"/api/v1/users/{operator.user_id}/cameras", json={"camera_ids": [999]}, headers=super_admin.headers)

    assert response.status_code == 422


async def test_users_are_listed_with_their_role_and_cameras(client, login, create_camera):
    camera_id = await create_camera()
    super_admin, operator = await login("SUPER_ADMIN"), await login("OPERATOR")
    await operator.grant(camera_id)

    users = (await client.get("/api/v1/users", headers=super_admin.headers)).json()["items"]

    mirror = next(user for user in users if user["id"] == operator.user_id)
    assert mirror["role"] == "OPERATOR"
    assert mirror["camera_ids"] == [camera_id]


async def test_only_a_super_admin_manages_users_and_reads_the_audit(client, login):
    admin = await login("ADMIN")

    assert (await client.get("/api/v1/users", headers=admin.headers)).status_code == 403
    assert (await client.put(f"/api/v1/users/{admin.user_id}/cameras", json={"camera_ids": []}, headers=admin.headers)).status_code == 403
    assert (await client.get("/api/v1/audit", headers=admin.headers)).status_code == 403


async def test_the_audit_lists_actions_newest_first(client, login, create_camera):
    await create_camera("CAM-1")
    await create_camera("CAM-2")
    super_admin = await login("SUPER_ADMIN")

    entries = (await client.get("/api/v1/audit", headers=super_admin.headers)).json()["items"]

    assert [(entry["action"], entry["target_id"]) for entry in entries[:2]] == [("CAMERA_CREATED", "2"), ("CAMERA_CREATED", "1")]
    assert entries[0]["actor_type"] == "USER"
