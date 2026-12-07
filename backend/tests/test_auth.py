import time
import uuid

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from sqlalchemy import text

from tests.conftest import ISSUER, bearer


async def test_me_without_token_is_unauthorized(client):
    response = await client.get("/api/v1/me")

    assert response.status_code == 401
    assert response.headers["content-type"].startswith("application/problem+json")
    assert response.headers["www-authenticate"] == "Bearer"


async def test_me_returns_the_user_and_creates_it(client, make_token, db_engine):
    response = await client.get("/api/v1/me", headers=bearer(make_token(["OPERATOR"])))

    assert response.status_code == 200
    assert response.json() == {"username": "operator", "display_name": "Test Operator", "roles": ["OPERATOR"], "camera_ids": []}
    async with db_engine.connect() as connection:
        assert (await connection.execute(text("SELECT count(*) FROM users"))).scalar_one() == 1


async def test_a_second_request_updates_the_same_user(client, make_token, db_engine):
    sub = uuid.uuid4()
    await client.get("/api/v1/me", headers=bearer(make_token(sub=sub)))
    await client.get("/api/v1/me", headers=bearer(make_token(["SUPERVISOR"], sub=sub, name="Renamed")))

    async with db_engine.connect() as connection:
        rows = (await connection.execute(text(
            "SELECT u.display_name, r.code FROM users u JOIN roles r ON r.id = u.role_id"
        ))).all()
    assert rows == [("Renamed", "SUPERVISOR")]


async def test_a_token_without_smart_vision_role_is_forbidden(client, make_token):
    response = await client.get("/api/v1/me", headers=bearer(make_token(["offline_access"])))

    assert response.status_code == 403


def _other_key():
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


@pytest.mark.parametrize("claims", [
    {"exp": int(time.time()) - 10},
    {"iss": "http://evil.test/realms/smart-vision"},
    {"aud": "another-api"},
])
async def test_invalid_claims_are_unauthorized(client, make_token, claims):
    response = await client.get("/api/v1/me", headers=bearer(make_token(**claims)))

    assert response.status_code == 401


async def test_a_token_signed_by_another_key_is_unauthorized(client, make_token):
    response = await client.get("/api/v1/me", headers=bearer(make_token(key=_other_key())))

    assert response.status_code == 401


@pytest.mark.parametrize("token", [
    "not-a-jwt",
    jwt.encode({"iss": ISSUER, "aud": "smart-vision-api", "sub": str(uuid.uuid4())}, None, algorithm="none"),
    jwt.encode({"iss": ISSUER, "aud": "smart-vision-api", "sub": str(uuid.uuid4())}, "x" * 32, algorithm="HS256"),
])
async def test_malformed_or_unsigned_tokens_are_unauthorized(client, token):
    response = await client.get("/api/v1/me", headers=bearer(token))

    assert response.status_code == 401


async def test_a_rotated_key_is_fetched_once_and_unknown_keys_do_not_hammer_keycloak(client, make_token, jwks):
    assert (await client.get("/api/v1/me", headers=bearer(make_token()))).status_code == 200
    assert jwks.calls == 1

    jwks.add_key("rotated-key")
    assert (await client.get("/api/v1/me", headers=bearer(make_token(kid="rotated-key")))).status_code == 200
    assert jwks.calls == 2

    stranger = _other_key()
    for _ in range(3):
        response = await client.get("/api/v1/me", headers=bearer(make_token(kid="unknown-key", key=stranger)))
        assert response.status_code == 401
    assert jwks.calls == 2
