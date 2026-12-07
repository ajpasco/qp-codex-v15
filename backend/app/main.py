import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from time import monotonic
from uuid import uuid4

from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import ValidationError
from starlette.middleware.base import RequestResponseEndpoint

from app.db import database_engine
from app.routers.health import router as health_router
from app.routers.polls import router as polls_router
from app.settings import Settings, settings_error

BACKEND = Path(__file__).resolve().parents[1]


def create_app() -> FastAPI:
    try:
        settings = Settings()
    except ValidationError as exc:
        raise SystemExit(settings_error(exc)) from None

    config = Config(BACKEND / "alembic.ini")
    scripts = ScriptDirectory.from_config(config)
    head = scripts.get_current_head()
    if head is None:
        raise SystemExit("Missing packaged database migration")

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        engine = database_engine(settings)
        app.state.engine = engine
        app.state.migration_head = head
        app.state.release_sha = settings.release_sha
        app.state.public_origin = settings.public_origin
        try:
            yield
        finally:
            engine.dispose()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.include_router(health_router)
    app.include_router(polls_router)

    @app.middleware("http")
    async def request_log(request: Request, call_next: RequestResponseEndpoint) -> Response:
        request_id = str(uuid4())
        start = monotonic()
        try:
            response = await call_next(request)
        except Exception:
            response = JSONResponse({"detail": "Service unavailable"}, status_code=500)
        route = request.scope.get("route")
        response.headers["X-Request-ID"] = request_id
        path = request.url.path
        if path == "/api/polls" or path.startswith("/api/polls/"):
            response.headers["Cache-Control"] = "no-store"
        print(json.dumps({
            "request_id": request_id,
            "route": route.path if isinstance(route, APIRoute) else "unmatched",
            "status": response.status_code,
            "duration_ms": round((monotonic() - start) * 1000, 2),
        }), flush=True)
        return response

    return app
