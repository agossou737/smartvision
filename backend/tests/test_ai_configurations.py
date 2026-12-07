import pytest

CONFIG = {
    "model_name": "yolo11s",
    "detection": {"confidence": 0.4, "image_size": 1280, "analysis_fps": 5, "classes": ["car", "truck"], "min_area_ratio": 0.0},
    "behavior": {"park_time": 45, "park_time_in_zone": 15},
    "display": {"show_confidence": False},
}


@pytest.fixture
async def admin_camera(client, login, create_camera):
    camera_id = await create_camera()
    admin = await login("ADMIN")
    await admin.grant(camera_id)
    return admin, camera_id


async def test_a_camera_without_configuration_gets_the_ai_engine_defaults(client, admin_camera):
    admin, camera_id = admin_camera

    body = (await client.get(f"/api/v1/cameras/{camera_id}/ai-configuration", headers=admin.headers)).json()

    assert body["source"] == "default"
    assert body["model_name"] == "yolo11n"
    assert body["detection"]["confidence"] == 0.35
    assert body["behavior"]["park_time"] == 60
    assert body["behavior"]["park_time_in_zone"] == 20
    assert body["behavior"]["still_speed"] == 0.08


async def test_each_change_is_a_new_version_and_only_one_is_current(client, admin_camera):
    admin, camera_id = admin_camera
    url = f"/api/v1/cameras/{camera_id}/ai-configuration"

    first = (await client.put(url, json=CONFIG, headers=admin.headers)).json()
    second = (await client.put(url, json=CONFIG | {"model_name": "yolo11m"}, headers=admin.headers)).json()
    history = (await client.get(f"{url}/history", headers=admin.headers)).json()
    current = (await client.get(url, headers=admin.headers)).json()

    assert (first["version"], second["version"]) == (1, 2)
    assert [(item["version"], item["is_current"]) for item in history] == [(2, True), (1, False)]
    assert current["source"] == "camera"
    assert current["model_name"] == "yolo11m"
    assert current["behavior"]["park_time"] == 45
    assert current["behavior"]["move_speed"] == 0.25  # unset fields keep the engine default


async def test_the_global_configuration_applies_to_cameras_without_their_own(client, admin_camera, login):
    admin, camera_id = admin_camera
    super_admin = await login("SUPER_ADMIN")

    assert (await client.put("/api/v1/ai-configuration", json=CONFIG, headers=admin.headers)).status_code == 403
    assert (await client.put("/api/v1/ai-configuration", json=CONFIG, headers=super_admin.headers)).status_code == 200

    body = (await client.get(f"/api/v1/cameras/{camera_id}/ai-configuration", headers=admin.headers)).json()
    assert body["source"] == "global"
    assert body["model_name"] == "yolo11s"


@pytest.mark.parametrize("change", [
    {"behavior": {"still_speed": 0.3, "move_speed": 0.25}},
    {"detection": {"confidence": 1.5}},
    {"detection": {"classes": ["person"]}},
    {"detection": {"image_size": 1000}},
    {"model_name": "yolo99"},
])
async def test_invalid_settings_are_rejected(client, admin_camera, change):
    admin, camera_id = admin_camera

    response = await client.put(f"/api/v1/cameras/{camera_id}/ai-configuration", json=CONFIG | change, headers=admin.headers)

    assert response.status_code == 422


async def test_an_operator_cannot_change_the_configuration(client, admin_camera, login):
    _, camera_id = admin_camera
    operator = await login("OPERATOR")
    await operator.grant(camera_id)

    response = await client.put(f"/api/v1/cameras/{camera_id}/ai-configuration", json=CONFIG, headers=operator.headers)

    assert response.status_code == 403
