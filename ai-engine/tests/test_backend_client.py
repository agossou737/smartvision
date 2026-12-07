import json

import httpx
import pytest

from smart_vision_ai.backend_client import BackendClient, BackendError
from smart_vision_ai.camera_worker import settings_from

SECRET = "super-secret-value"
TOKEN_URL = "http://idp.test/realms/smart-vision/protocol/openid-connect/token"


class Backend:
    def __init__(self, *, expires_in=300, status=200):
        self.token_requests = 0
        self.expires_in, self.status = expires_in, status
        self.authorizations = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        if str(request.url) == TOKEN_URL:
            self.token_requests += 1
            form = dict(httpx.QueryParams(request.content.decode()))
            assert form == {"grant_type": "client_credentials", "client_id": "smart-vision-ai-engine", "client_secret": SECRET}
            return httpx.Response(200, json={"access_token": f"token-{self.token_requests}", "expires_in": self.expires_in})
        self.authorizations.append(request.headers["Authorization"])
        if self.status != 200:
            return httpx.Response(self.status, json={"title": "Unauthorized", "status": self.status})
        if request.url.path == "/api/v1/cameras/3/layout":
            return httpx.Response(200, json={
                "restricted_grace_seconds": 10,
                "zones": [{"id": 1, "name": "Lot", "type": "PARKING", "polygon": [[0, 0], [1, 0], [1, 1], [0, 1]]}],
                "spaces": [{"id": 7, "label": "A07", "zone_id": 1, "polygon": [[0.1, 0.1], [0.4, 0.1], [0.4, 0.4], [0.1, 0.4]], "unavailable": False}],
            })
        if request.url.path == "/api/v1/cameras/3/stream-ticket":
            assert request.method == "POST"
            return httpx.Response(200, json={"ticket": f"3.{json.loads(request.content)['action'][0]}.99.sig", "expires_in": 60})
        if request.url.path == "/api/v1/cameras/3":
            return httpx.Response(200, json={"id": 3, "is_enabled": True})
        return httpx.Response(404)


def client_for(backend, clock=lambda: 0.0):
    return BackendClient(
        "http://api.test", TOKEN_URL, "smart-vision-ai-engine", SECRET,
        transport=httpx.MockTransport(backend.handler), clock=clock,
    )


def test_the_token_is_reused_until_shortly_before_expiry():
    backend, now = Backend(expires_in=300), [0.0]
    client = client_for(backend, clock=lambda: now[0])
    assert client.token() == "token-1"
    now[0] = 269
    assert client.token() == "token-1"
    now[0] = 271  # inside the 30 s margin
    assert client.token() == "token-2"
    assert backend.token_requests == 2


def test_the_layout_json_becomes_a_parking_layout():
    backend = Backend()
    layout = client_for(backend).layout(3)
    assert [zone.name for zone in layout.zones] == ["Lot"]
    assert layout.spaces[0].label == "A07"
    assert backend.authorizations == ["Bearer token-1"]
    assert client_for(backend).camera(3)["is_enabled"] is True


def test_a_refusal_raises_a_clear_error_without_the_secret():
    client = client_for(Backend(status=401))
    with pytest.raises(BackendError) as error:
        client.camera(3)
    assert "401" in str(error.value) and "/api/v1/cameras/3" in str(error.value)
    assert SECRET not in str(error.value)


def test_a_refused_token_request_hides_the_secret():
    def handler(request):
        return httpx.Response(401, json={"error": "invalid_client"})

    client = BackendClient("http://api.test", TOKEN_URL, "smart-vision-ai-engine", SECRET, transport=httpx.MockTransport(handler))
    with pytest.raises(BackendError) as error:
        client.token()
    assert "invalid_client" in str(error.value)
    assert SECRET not in str(error.value)


def test_the_ai_configuration_feeds_the_detector_tracker_and_behavior():
    config = {
        "model_name": "yolo11s",
        "detection": {"confidence": 0.5, "image_size": 960, "analysis_fps": 5, "classes": ["car", "bus"], "min_area_ratio": 0.01},
        "behavior": {"lost_tolerance": 4.0, "min_observation": 1.5, "window": 2.0, "move_speed": 0.25, "still_speed": 0.08,
                     "still_radius": 0.15, "move_confirm": 1.0, "stop_confirm": 1.0, "park_time": 45.0,
                     "park_time_in_zone": 20.0, "min_quality": 0.4, "smoothing": 0.5},
        "display": {"show_confidence": False, "trace_length": 30},
        "source": "camera",
        "version": 2,
    }
    settings = settings_from(json.loads(json.dumps(config)))
    assert settings.model_name == "yolo11s"
    assert settings.detector == {"confidence": 0.1, "classes": ("car", "bus"), "image_size": 960, "min_area_ratio": 0.01}
    assert settings.tracking_confidence == 0.5
    assert settings.lost_tolerance == 4.0
    assert settings.behavior.park_time == 45.0 and settings.behavior.analysis_fps == 5
    assert settings.show_confidence is False


def test_stream_tickets_are_fetched_per_direction():
    client = client_for(Backend())
    assert client.stream_ticket(3, "read") == "3.r.99.sig"
    assert client.stream_ticket(3, "publish") == "3.p.99.sig"
