"""Talks to the Smart Vision API as the AI_ENGINE service account (OAuth2 client credentials)."""

import time
from collections.abc import Callable

import httpx

from smart_vision_ai.parking.layout import ParkingLayout, parse_layout

# Renew before expiry so a token handed to MediaMTX on reconnection is still valid when it arrives.
EXPIRY_MARGIN = 30.0


class BackendError(RuntimeError):
    pass


class BackendClient:
    def __init__(
        self,
        api_url: str,
        token_url: str,
        client_id: str,
        client_secret: str,
        *,
        transport: httpx.BaseTransport | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.api_url = api_url.rstrip("/")
        self.token_url = token_url
        self.client_id = client_id
        self._secret = client_secret
        self._http = httpx.Client(transport=transport, timeout=10)
        self.clock = clock
        self._token: str | None = None
        self._expires_at = 0.0

    def token(self) -> str:
        if self._token and self.clock() < self._expires_at - EXPIRY_MARGIN:
            return self._token
        try:
            response = self._http.post(
                self.token_url,
                data={"grant_type": "client_credentials", "client_id": self.client_id, "client_secret": self._secret},
            )
        except httpx.HTTPError as error:
            raise BackendError(f"identity provider unreachable: {type(error).__name__}") from None
        if response.status_code != 200:
            reason = _json(response).get("error", response.reason_phrase)
            raise BackendError(f"token request refused: {response.status_code} {reason}")
        body = response.json()
        self._token = body["access_token"]
        self._expires_at = self.clock() + float(body.get("expires_in", 60))
        return self._token

    def _call(self, method: str, path: str, body: dict | None = None) -> dict:
        try:
            response = self._http.request(
                method, f"{self.api_url}{path}", json=body, headers={"Authorization": f"Bearer {self.token()}"}
            )
        except httpx.HTTPError as error:
            raise BackendError(f"backend unreachable on {method} {path}: {type(error).__name__}") from None
        if response.status_code != 200:
            detail = _json(response)
            reason = detail.get("detail") or detail.get("title", "")
            raise BackendError(f"{method} {path} failed: {response.status_code} {reason}".rstrip())
        return response.json()

    def _get(self, path: str) -> dict:
        return self._call("GET", path)

    def stream_ticket(self, camera_id: int, action: str) -> str:
        """Short RTSP password for MediaMTX: FFmpeg truncates credentials far below a JWT's length."""
        return self._call("POST", f"/api/v1/cameras/{camera_id}/stream-ticket", {"action": action})["ticket"]

    def camera(self, camera_id: int) -> dict:
        return self._get(f"/api/v1/cameras/{camera_id}")

    def layout(self, camera_id: int) -> ParkingLayout:
        return parse_layout(self._get(f"/api/v1/cameras/{camera_id}/layout"), origin=f"camera {camera_id}")

    def ai_configuration(self, camera_id: int) -> dict:
        return self._get(f"/api/v1/cameras/{camera_id}/ai-configuration")

    def close(self) -> None:
        self._http.close()


def _json(response: httpx.Response) -> dict:
    try:
        body = response.json()
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}
