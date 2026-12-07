import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from uuid import UUID

import httpx
import jwt

from app.core.problems import ServiceUnavailable, Unauthorized

ROLES = ("SUPER_ADMIN", "ADMIN", "SUPERVISOR", "OPERATOR", "AI_ENGINE")
# Keycloak signs with rotating keys: an unknown kid may be new, but must not let a client trigger a fetch per request.
UNKNOWN_KID_REFRESH_SECONDS = 30.0


@dataclass(frozen=True)
class Principal:
    subject: UUID
    username: str
    display_name: str
    roles: frozenset[str]
    expires_at: float = float("inf")

    @property
    def is_super_admin(self) -> bool:
        return "SUPER_ADMIN" in self.roles

    @property
    def is_service(self) -> bool:
        return "AI_ENGINE" in self.roles

    @property
    def main_role(self) -> str | None:
        return next((role for role in ROLES if role in self.roles), None)


def http_jwks_fetcher(url: str) -> Callable[[], Awaitable[dict]]:
    async def fetch() -> dict:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(url)
            response.raise_for_status()
            return response.json()

    return fetch


class TokenVerifier:
    """Validates Keycloak access tokens (RS256, issuer, audience, expiry) against the cached realm JWKS."""

    def __init__(self, *, issuer: str, audience: str, fetch_jwks: Callable[[], Awaitable[dict]]) -> None:
        self._issuer = issuer
        self._audience = audience
        self._fetch = fetch_jwks
        self._keys: dict[str, jwt.PyJWK] = {}
        self._loaded = False
        self._last_unknown_refresh = float("-inf")
        self._last_failure = float("-inf")

    async def verify(self, token: str) -> Principal:
        try:
            kid = jwt.get_unverified_header(token).get("kid")
            key = await self._key(kid)
            claims = jwt.decode(
                token, key.key, algorithms=["RS256"], audience=self._audience, issuer=self._issuer,
                options={"require": ["exp", "iss", "aud", "sub"]},
            )
            subject = UUID(claims["sub"])
        except (jwt.PyJWTError, ValueError) as error:
            raise Unauthorized("invalid access token") from error
        roles = frozenset(claims.get("realm_access", {}).get("roles", [])) & set(ROLES)
        username = claims.get("preferred_username") or str(subject)
        return Principal(subject, username, claims.get("name") or username, roles, float(claims["exp"]))

    async def _key(self, kid: str | None) -> jwt.PyJWK:
        if not self._loaded:
            await self._refresh()
        elif kid not in self._keys and time.monotonic() - self._last_unknown_refresh >= UNKNOWN_KID_REFRESH_SECONDS:
            self._last_unknown_refresh = time.monotonic()
            await self._refresh()
        if kid not in self._keys:
            raise jwt.InvalidKeyError("unknown signing key")
        return self._keys[kid]

    async def _refresh(self) -> None:
        # While Keycloak is down, answer 503 at once instead of piling a fetch on every request.
        if time.monotonic() - self._last_failure < UNKNOWN_KID_REFRESH_SECONDS:
            raise ServiceUnavailable("identity provider unavailable")
        try:
            jwks = await self._fetch()
        except (httpx.HTTPError, ValueError) as error:
            self._last_failure = time.monotonic()
            raise ServiceUnavailable("identity provider unavailable") from error
        self._keys = {key.key_id: key for key in jwt.PyJWKSet.from_dict(jwks).keys if key.key_id}
        self._loaded = True
