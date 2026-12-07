import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from sqlalchemy import select
from fastapi.middleware.cors import CORSMiddleware

from app.api.internal import mediamtx as mediamtx_auth
from app.api.v1 import ai_configurations, alerts, cameras, health, history, layout, me, users
from app.core.problems import install_problem_handlers
from app.core.security import TokenVerifier, http_jwks_fetcher
from app.core.settings import Settings
from app.db import make_engine, session_factory_for
from app.models import Camera
from app.services.mediamtx import media_client, sync_camera
from app.services.snapshots import SnapshotCache, grab_rtsp_frame
from app.websocket import route as websocket
from app.websocket.hub import Hub


async def reconcile_streams(app: FastAPI) -> None:
    """Recreates every camera's MediaMTX path: MediaMTX keeps none across restarts, and earlier failures are repaired."""
    async with app.state.session_factory() as session:
        for camera in (await session.execute(select(Camera).order_by(Camera.id))).scalars():
            await sync_camera(session, camera, app)


async def _reconcile_in_background(app: FastAPI) -> None:
    try:
        await reconcile_streams(app)
    except Exception:
        logging.getLogger(__name__).exception("stream reconciliation failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # In the background: MediaMTX checks every control API call with this very app, which must already be serving.
    task = asyncio.create_task(_reconcile_in_background(app))
    yield
    task.cancel()
    await app.state.mediamtx.aclose()


def create_app(settings: Settings | None = None) -> FastAPI:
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
    app.state.stream_denials = {}
    app.state.snapshots = SnapshotCache()
    app.state.grab_frame = grab_rtsp_frame
    app.state.mediamtx = media_client(settings)
    install_problem_handlers(app)
    for module in (health, me, cameras, layout, ai_configurations, history, alerts, users):
        app.include_router(module.router, prefix="/api/v1")
    app.include_router(websocket.router)
    app.include_router(mediamtx_auth.router)
    return app


def app_factory() -> FastAPI:
    return create_app()
