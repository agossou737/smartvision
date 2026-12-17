import base64
from pathlib import Path

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="SV_", env_file=Path(__file__).parents[2] / ".env", extra="ignore")

    database_url: str
    keycloak_issuer: str
    keycloak_audience: str = "smart-vision-api"
    jwks_url: str | None = None
    encryption_key: SecretStr
    cors_origins: list[str] = ["http://localhost:5173"]
    mediamtx_api_url: str = "http://127.0.0.1:9997"
    mediamtx_user: str = "smart-vision"
    mediamtx_secret: SecretStr = Field(min_length=24)

    @field_validator("encryption_key")
    @classmethod
    def _aes_256_key(cls, value: SecretStr) -> SecretStr:
        if len(base64.b64decode(value.get_secret_value(), validate=True)) != 32:
            raise ValueError("SV_ENCRYPTION_KEY must be 32 bytes, base64 encoded")
        return value

    @property
    def encryption_key_bytes(self) -> bytes:
        return base64.b64decode(self.encryption_key.get_secret_value())

    @property
    def resolved_jwks_url(self) -> str:
        return self.jwks_url or f"{self.keycloak_issuer}/protocol/openid-connect/certs"
