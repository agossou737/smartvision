import base64
import re
from pathlib import Path

from pydantic import SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="SV_", env_file=Path(__file__).parents[2] / ".env", extra="ignore")

    database_url: str
    keycloak_issuer: str
    keycloak_audience: str = "smart-vision-api"
    jwks_url: str | None = None
    encryption_key: SecretStr
    cors_origins: list[str] = ["http://localhost:5174"]
    # Root of the per-camera passwords MediaMTX's FFmpeg uses to publish FILE cameras; never sent as such.
    mediamtx_publish_secret: SecretStr
    # The backend's credential on MediaMTX's control API (the API runs commands and holds camera passwords).
    mediamtx_api_secret: SecretStr
    # Signs the engine's stream tickets; never leaves the backend.
    stream_ticket_secret: SecretStr
    # Only MediaMTX may call the auth hook.
    mediamtx_hook_clients: list[str] = ["127.0.0.1", "::1"]
    mediamtx_api_url: str = "http://127.0.0.1:9997"
    mediamtx_rtsp_address: str = "127.0.0.1:8554"
    # FILE cameras: the backend checks files in media_dir, MediaMTX reads the same folder at mediamtx_media_dir.
    media_dir: Path = Path(__file__).parents[3] / "media" / "videos"
    mediamtx_media_dir: str = "/media/videos"

    @field_validator("encryption_key")
    @classmethod
    def _aes_256_key(cls, value: SecretStr) -> SecretStr:
        if len(base64.b64decode(value.get_secret_value(), validate=True)) != 32:
            raise ValueError("SV_ENCRYPTION_KEY must be 32 bytes, base64 encoded")
        return value

    @field_validator("mediamtx_publish_secret", "mediamtx_api_secret", "stream_ticket_secret")
    @classmethod
    def _strong_url_safe(cls, value: SecretStr) -> SecretStr:
        # They travel in RTSP URLs and MediaMTX command lines: no character may need escaping.
        if not re.fullmatch(r"[A-Za-z0-9_-]{32,}", value.get_secret_value()):
            raise ValueError("must be at least 32 characters among A-Z, a-z, 0-9, _ and -")
        return value

    @property
    def encryption_key_bytes(self) -> bytes:
        return base64.b64decode(self.encryption_key.get_secret_value())

    @property
    def resolved_jwks_url(self) -> str:
        return self.jwks_url or f"{self.keycloak_issuer}/protocol/openid-connect/certs"
