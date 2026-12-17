from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.internal import mediamtx
from app.api.v1 import ai_configurations, alerts, cameras, health, history, layout, me, users
from app.core.problems import install_problem_handlers
from app.core.security import TokenVerifier, http_jwks_fetcher
from app.core.settings import Settings
from app.db import make_engine, session_factory_for
from app.websocket import route as websocket
from app.websocket.hub import Hub


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    app = FastAPI(title="Smart Vision API", version="0.1.0")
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
    install_problem_handlers(app)
    for module in (health, me, cameras, layout, ai_configurations, history, alerts, users):
        app.include_router(module.router, prefix="/api/v1")
    app.include_router(mediamtx.router)
    app.include_router(websocket.router)
    return app


def app_factory() -> FastAPI:
    return create_app()
