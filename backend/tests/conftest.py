import base64
import json
import os
import time
import uuid
from pathlib import Path

import httpx
import jwt

import pytest
from dotenv import dotenv_values
from httpx import ASGITransport, AsyncClient

from alembic import command
from alembic.config import Config
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from cryptography.hazmat.primitives.asymmetric import rsa

from app.core.security import TokenVerifier
from app.services.mediamtx import media_client
from app.core.settings import Settings
from app.main import create_app

_ENV = dotenv_values(Path(__file__).parents[1] / ".env")
TEST_DATABASE_URL = os.environ.get("SV_TEST_DATABASE_URL") or _ENV["SV_TEST_DATABASE_URL"]
# Seeded by the migration, kept between tests.
REFERENCE_TABLES = {"roles", "retention_policies", "alembic_version"}


def alembic_config() -> Config:
    config = Config(Path(__file__).parents[1] / "alembic.ini")
    config.set_main_option("sqlalchemy.url", TEST_DATABASE_URL)
    return config


@pytest.fixture(scope="session", autouse=True)
def migrated_database():
    command.downgrade(alembic_config(), "base")
    command.upgrade(alembic_config(), "head")


@pytest.fixture
async def db_engine():
    engine = create_async_engine(TEST_DATABASE_URL)
    yield engine
    async with engine.begin() as connection:
        tables = (await connection.execute(text("SELECT tablename FROM pg_tables WHERE schemaname = 'public'"))).scalars()
        parents = [t for t in tables if t not in REFERENCE_TABLES | {"users"} and "_y" not in t and not t.endswith("_default")]
        if parents:
            await connection.execute(text(f"TRUNCATE {', '.join(parents)} RESTART IDENTITY CASCADE"))
        # TRUNCATE users CASCADE would also empty the seeded retention_policies, which reference users.
        await connection.execute(text("UPDATE retention_policies SET updated_by = NULL"))
        await connection.execute(text("DELETE FROM users"))
    await engine.dispose()


ISSUER = "http://keycloak.test/realms/smart-vision"
PUBLISH_SECRET = "test-publish-secret-0123456789abcdef"
API_SECRET = "test-api-secret-0123456789abcdefghij"
TICKET_SECRET = "test-ticket-secret-0123456789abcdefgh"


class FakeJwks:
    """Stands in for Keycloak's JWKS endpoint and counts how often it is fetched."""

    def __init__(self) -> None:
        self.keys: dict[str, rsa.RSAPrivateKey] = {}
        self.calls = 0

    def add_key(self, kid: str) -> rsa.RSAPrivateKey:
        self.keys[kid] = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        return self.keys[kid]

    async def __call__(self) -> dict:
        self.calls += 1
        return {"keys": [
            jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key(), as_dict=True) | {"kid": kid, "alg": "RS256", "use": "sig"}
            for kid, key in self.keys.items()
        ]}


@pytest.fixture
def jwks():
    fake = FakeJwks()
    fake.add_key("test-key")
    return fake


@pytest.fixture
def make_token(jwks):
    def make(roles=("OPERATOR",), *, sub=None, kid="test-key", key=None, **claims):
        now = int(time.time())
        payload = {
            "iss": ISSUER, "aud": "smart-vision-api", "sub": str(sub or uuid.uuid4()), "iat": now, "exp": now + 300,
            "preferred_username": "operator", "name": "Test Operator", "realm_access": {"roles": list(roles)},
        } | claims
        return jwt.encode(payload, key or jwks.keys[kid], algorithm="RS256", headers={"kid": kid})

    return make


@pytest.fixture
def settings():
    return Settings(
        database_url=TEST_DATABASE_URL, keycloak_issuer=ISSUER, encryption_key=base64.b64encode(os.urandom(32)).decode(),
        mediamtx_publish_secret=PUBLISH_SECRET, mediamtx_api_secret=API_SECRET, stream_ticket_secret=TICKET_SECRET,
    )


class FakeMediaMTX:
    """Answers like the MediaMTX 1.22 control API (measured), and records every call."""

    def __init__(self) -> None:
        self.paths: dict[str, dict] = {}
        self.ready: dict[str, bool] = {}
        self.up = True
        self.calls: list[tuple[str, str]] = []
        self.authorizations: list[str] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        if not self.up:
            raise httpx.ConnectError("connection refused")
        self.calls.append((request.method, request.url.path))
        self.authorizations.append(request.headers.get("Authorization", ""))
        kind, _, name = request.url.path.removeprefix("/v3/").rpartition("/")
        if kind == "config/paths/add":
            if name in self.paths:
                return httpx.Response(400, json={"status": "error", "error": "path already exists"})
            self.paths[name] = json.loads(request.content)
        elif kind == "config/paths/replace":
            if name not in self.paths:
                return httpx.Response(404, json={"status": "error", "error": "path not found"})
            self.paths[name] = json.loads(request.content)
        elif kind == "config/paths/delete":
            if self.paths.pop(name, None) is None:
                return httpx.Response(404, json={"status": "error", "error": "path not found"})
        elif kind == "paths/get":
            if name not in self.paths:
                return httpx.Response(404, json={"status": "error", "error": "path not found"})
            ready = self.ready.get(name, False)
            return httpx.Response(200, json={"name": name, "ready": ready, "tracks": ["H264"] if ready else []})
        else:
            return httpx.Response(404)
        return httpx.Response(200)


@pytest.fixture
def mediamtx():
    return FakeMediaMTX()


@pytest.fixture
def media_dir(tmp_path):
    folder = tmp_path / "videos"
    folder.mkdir()
    (folder / "parking.mp4").write_bytes(b"not decoded by the tests")
    return folder


@pytest.fixture
async def app(settings, jwks, db_engine, mediamtx, media_dir):
    settings.media_dir = media_dir
    application = create_app(settings)
    application.state.token_verifier = TokenVerifier(issuer=ISSUER, audience="smart-vision-api", fetch_jwks=jwks)
    application.state.mediamtx = media_client(settings, api_url="http://mediamtx.test", transport=httpx.MockTransport(mediamtx.handler))
    yield application
    await application.state.engine.dispose()


@pytest.fixture
async def client(app):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        yield http


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


class Actor:
    """A signed-in test user: its headers, its local id, and a way to grant it cameras."""

    def __init__(self, headers: dict, user_id: int, db_engine) -> None:
        self.headers = headers
        self.user_id = user_id
        self._db = db_engine

    async def grant(self, *camera_ids: int) -> None:
        async with self._db.begin() as connection:
            for camera_id in camera_ids:
                await connection.execute(
                    text("INSERT INTO user_camera_access (user_id, camera_id) VALUES (:user, :camera)"),
                    {"user": self.user_id, "camera": camera_id},
                )


@pytest.fixture
def login(client, make_token, db_engine):
    async def sign_in(role: str, **claims) -> Actor:
        sub = uuid.uuid4()
        headers = bearer(make_token([role], sub=sub, preferred_username=role.lower(), **claims))
        assert (await client.get("/api/v1/me", headers=headers)).status_code == 200
        async with db_engine.connect() as connection:
            user_id = (await connection.execute(text("SELECT id FROM users WHERE keycloak_id = :sub"), {"sub": sub})).scalar_one()
        return Actor(headers, user_id, db_engine)

    return sign_in


@pytest.fixture
def create_camera(client, login):
    async def create(code="CAM-1", **fields) -> int:
        admin = await login("SUPER_ADMIN")
        body = {"code": code, "name": f"Camera {code}", "source_type": "FILE", "source_url": "parking.mp4"} | fields
        response = await client.post("/api/v1/cameras", json=body, headers=admin.headers)
        assert response.status_code == 201, response.text
        return response.json()["id"]

    return create


async def insert_alert(db_engine, camera_id: int, *, alert_type="RESTRICTED_ZONE_VIOLATION", severity="WARNING") -> int:
    async with db_engine.begin() as connection:
        return (await connection.execute(text(
            "INSERT INTO alerts (camera_id, alert_type, severity, description) VALUES (:camera, :type, :severity, 'test')"
            " RETURNING id"
        ), {"camera": camera_id, "type": alert_type, "severity": severity})).scalar_one()


@pytest.fixture
def ws_client(settings, jwks, mediamtx, media_dir):
    """A second app instance: TestClient runs it on its own event loop, apart from the async fixtures' engine."""
    from starlette.testclient import TestClient

    settings.media_dir = media_dir
    application = create_app(settings)
    application.state.token_verifier = TokenVerifier(issuer=ISSUER, audience="smart-vision-api", fetch_jwks=jwks)
    application.state.mediamtx = media_client(settings, api_url="http://mediamtx.test", transport=httpx.MockTransport(mediamtx.handler))
    with TestClient(application) as client:
        yield client
