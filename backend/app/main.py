import asyncio
import logging
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select

from app.api.internal import mediamtx
from app.api.v1 import ai_configurations, alerts, cameras, health, history, layout, me, users
from app.core.problems import install_problem_handlers
from app.core.security import TokenVerifier, http_jwks_fetcher
from app.core.settings import Settings
from app.db import make_engine, session_factory_for
from app.models import Camera
from app.services.mediamtx import MediaMtxClient
from app.websocket import route as websocket
from app.websocket.hub import Hub


logger = logging.getLogger(__name__)


async def resync_cameras(app: FastAPI) -> None:
    try:
        async with app.state.session_factory() as session:
            cameras = list(await session.scalars(select(Camera)))
        await app.state.mediamtx.resync_all(cameras, app.state.settings.encryption_key_bytes)
    # Broad on purpose: a background task has no caller, so an unlogged failure would vanish.
    except Exception as error:
        logger.warning("mediamtx startup resync failed (%s)", type(error).__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Not awaited here: MediaMTX checks our credentials against this API, which only listens once startup ends.
    app.state.mediamtx_resync = asyncio.create_task(resync_cameras(app))
    try:
        yield
    finally:
        app.state.mediamtx_resync.cancel()
        await asyncio.wait([app.state.mediamtx_resync])
        await app.state.mediamtx.aclose()


def create_app(settings: Settings | None = None, *, mediamtx_transport: httpx.AsyncBaseTransport | None = None) -> FastAPI:
    settings = settings or Settings()
    app = FastAPI(title="Smart Vision API", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.engine = make_engine(settings.database_url)
    app.state.session_factory = session_factory_for(app.state.engine)
    app.state.token_verifier = TokenVerifier(
        issuer=settings.keycloak_issuer,
        audience=settings.keycloak_audience,
        fetch_jwks=http_jwks_fetcher(settings.resolved_jwks_url),
    )
    app.add_middleware(
        CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["*"], allow_headers=["Authorization", "Content-Type"]
    )
    app.state.hub = Hub()
    app.state.mediamtx = MediaMtxClient(
        settings.mediamtx_api_url, settings.mediamtx_user, settings.mediamtx_secret.get_secret_value(), transport=mediamtx_transport
    )
    install_problem_handlers(app)
    for module in (health, me, cameras, layout, ai_configurations, history, alerts, users):
        app.include_router(module.router, prefix="/api/v1")
    app.include_router(mediamtx.router)
    app.include_router(websocket.router)
    return app


def app_factory() -> FastAPI:
    return create_app()
