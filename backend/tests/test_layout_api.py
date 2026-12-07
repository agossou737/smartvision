import json
import subprocess
from pathlib import Path

import pytest

AI_ENGINE = Path(__file__).parents[2] / "ai-engine"
SQUARE = [[0.1, 0.1], [0.4, 0.1], [0.4, 0.4], [0.1, 0.4]]


@pytest.fixture
async def admin_camera(client, login, create_camera):
    camera_id = await create_camera()
    admin = await login("ADMIN")
    await admin.grant(camera_id)
    return admin, camera_id


async def add_zone(client, admin, camera_id, **fields):
    body = {"name": "Lot", "zone_type": "PARKING", "polygon": [[0, 0], [1, 0], [1, 1], [0, 1]]} | fields
    response = await client.post(f"/api/v1/cameras/{camera_id}/zones", json=body, headers=admin.headers)
    assert response.status_code == 201, response.text
    return response.json()


async def add_space(client, admin, camera_id, zone_id, **fields):
    body = {"label": "A01", "zone_id": zone_id, "polygon": SQUARE} | fields
    return await client.post(f"/api/v1/cameras/{camera_id}/spaces", json=body, headers=admin.headers)


async def test_an_admin_draws_a_zone_and_a_space(client, admin_camera):
    admin, camera_id = admin_camera
    zone = await add_zone(client, admin, camera_id)

    space = await add_space(client, admin, camera_id, zone["id"])

    assert space.status_code == 201
    assert space.json()["status"] == "FREE"
    listed = (await client.get(f"/api/v1/cameras/{camera_id}/spaces", headers=admin.headers)).json()
    assert [item["label"] for item in listed] == ["A01"]


@pytest.mark.parametrize("polygon", [[[0, 0], [1, 1]], [[0, 0], [1.2, 0], [1, 1]], [[0, 0, 0], [1, 0], [1, 1]]])
async def test_invalid_polygons_are_rejected(client, admin_camera, polygon):
    admin, camera_id = admin_camera

    response = await client.post(
        f"/api/v1/cameras/{camera_id}/zones", json={"name": "Z", "zone_type": "PARKING", "polygon": polygon},
        headers=admin.headers,
    )

    assert response.status_code == 422


async def test_a_space_cannot_use_a_zone_of_another_camera(client, admin_camera, create_camera):
    admin, camera_id = admin_camera
    other = await create_camera("CAM-2")
    await admin.grant(other)
    foreign_zone = await add_zone(client, admin, other)

    assert (await add_space(client, admin, camera_id, foreign_zone["id"])).status_code == 422


async def test_only_unavailable_can_be_set_by_hand(client, admin_camera):
    admin, camera_id = admin_camera
    zone = await add_zone(client, admin, camera_id)
    space_id = (await add_space(client, admin, camera_id, zone["id"])).json()["id"]
    url = f"/api/v1/cameras/{camera_id}/spaces/{space_id}"

    assert (await client.patch(url, json={"status": "OCCUPIED"}, headers=admin.headers)).status_code == 422
    closed = await client.patch(url, json={"status": "UNAVAILABLE"}, headers=admin.headers)
    reopened = await client.patch(url, json={"status": "FREE"}, headers=admin.headers)

    assert closed.json()["status"] == "UNAVAILABLE"
    assert reopened.json()["status"] == "FREE"


async def test_a_supervisor_reads_but_cannot_draw(client, admin_camera, login):
    admin, camera_id = admin_camera
    supervisor = await login("SUPERVISOR")
    await supervisor.grant(camera_id)
    await add_zone(client, admin, camera_id)

    assert (await client.get(f"/api/v1/cameras/{camera_id}/zones", headers=supervisor.headers)).status_code == 200
    response = await client.post(
        f"/api/v1/cameras/{camera_id}/zones", json={"name": "Z", "zone_type": "PARKING", "polygon": SQUARE},
        headers=supervisor.headers,
    )
    assert response.status_code == 403


async def test_zones_of_an_inaccessible_camera_are_not_found(client, create_camera, login):
    camera_id = await create_camera()
    operator = await login("OPERATOR")

    assert (await client.get(f"/api/v1/cameras/{camera_id}/zones", headers=operator.headers)).status_code == 404


async def test_a_zone_of_another_camera_is_not_found_through_this_camera(client, admin_camera, create_camera):
    admin, camera_id = admin_camera
    other = await create_camera("CAM-2")
    await admin.grant(other)
    foreign_zone = await add_zone(client, admin, other)

    response = await client.patch(
        f"/api/v1/cameras/{camera_id}/zones/{foreign_zone['id']}", json={"name": "Hijack"}, headers=admin.headers
    )

    assert response.status_code == 404


async def test_counting_lines_are_drawn_and_deleted(client, admin_camera):
    admin, camera_id = admin_camera
    body = {"name": "Gate", "start_point": [0.1, 0.5], "end_point": [0.9, 0.5], "in_direction": "LEFT_TO_RIGHT"}

    created = await client.post(f"/api/v1/cameras/{camera_id}/lines", json=body, headers=admin.headers)
    deleted = await client.delete(f"/api/v1/cameras/{camera_id}/lines/{created.json()['id']}", headers=admin.headers)

    assert created.status_code == 201
    assert deleted.status_code == 204
    assert (await client.get(f"/api/v1/cameras/{camera_id}/lines", headers=admin.headers)).json() == []


async def test_the_layout_export_is_read_by_the_ai_engine(client, admin_camera, tmp_path):
    admin, camera_id = admin_camera
    zone = await add_zone(client, admin, camera_id)
    await add_space(client, admin, camera_id, zone["id"])
    await add_space(client, admin, camera_id, zone["id"], label="A02", polygon=[[0.5, 0.1], [0.8, 0.1], [0.8, 0.4]])
    await add_zone(client, admin, camera_id, name="Fire lane", zone_type="RESTRICTED", is_active=False)

    response = await client.get(f"/api/v1/cameras/{camera_id}/layout", headers=admin.headers)

    layout = response.json()
    assert [zone["type"] for zone in layout["zones"]] == ["PARKING"]  # inactive zones are not exported
    assert layout["restricted_grace_seconds"] == 10
    python = AI_ENGINE / ".venv" / "bin" / "python"
    if not python.exists():
        pytest.skip("ai-engine virtual environment not installed")
    path = tmp_path / "layout.json"
    path.write_text(json.dumps(layout))
    check = "import sys; from smart_vision_ai.parking.layout import load_layout; print(len(load_layout(sys.argv[1]).spaces))"
    result = subprocess.run([python, "-c", check, path], cwd=AI_ENGINE, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == "2"
