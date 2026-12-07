"""Short signed credentials for the AI engine's RTSP connections.

FFmpeg keeps at most 127 characters of RTSP user:password, far below a Keycloak JWT, so the engine trades its JWT
for a ticket bound to one camera, one direction and one minute. MediaMTX checks credentials only when a
connection opens, so a ticket outliving its minute never matters.
"""

import base64
import hashlib
import hmac
import re
import time

LIFETIME = 60
ACTIONS = {"read": "r", "publish": "p"}


def _signature(key: bytes, camera_id: int, action: str, expires: int) -> str:
    digest = hmac.new(key, f"{camera_id}.{action}.{expires}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode()


def issue(key: bytes, camera_id: int, action: str, *, now: float | None = None) -> str:
    expires = int(time.time() if now is None else now) + LIFETIME
    return f"{camera_id}.{ACTIONS[action]}.{expires}.{_signature(key, camera_id, action, expires)}"


def verify(key: bytes, ticket: str, camera_id: int, action: str, *, now: float | None = None) -> bool:
    parts = ticket.split(".")
    if len(parts) != 4 or action not in ACTIONS or not re.fullmatch(r"[0-9]{1,12}", parts[2]):
        return False
    expires = int(parts[2])
    expected = f"{camera_id}.{ACTIONS[action]}.{expires}.{_signature(key, camera_id, action, expires)}"
    return hmac.compare_digest(ticket.encode(), expected.encode()) and (time.time() if now is None else now) <= expires
