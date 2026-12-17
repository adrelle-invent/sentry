from fastapi import Depends, FastAPI, Request

import models  # noqa: F401
from core.config import settings
from core.exceptions import register_exception_handlers
from core.lifespan import lifespan
from core.logger import configure_logging, get_logger
from core.middleware import register_middlewares
from core.rate_limiter import limiter
from modules.telemetry.audit import audit_router
from modules.telemetry.dashboard import workspace_router
from modules.telemetry.health import router as health_router
from modules.telemetry.incident_router import incidents_router
from modules.telemetry.notification_router import router as notifications_router
from modules.telemetry.router import (
    get_event_trends,
    ingest_router,
    issues_router,
)
from modules.telemetry.router import router as events_router
from modules.telemetry.workspace_router import (
    access_keys_router,
    services_router,
)
from modules.users.auth import auth_router, current_user, require_admin
from modules.users.router import users_router

configure_logging()
logger = get_logger(__name__)


def create_app() -> FastAPI:
    app = FastAPI(
        title=settings.APP_NAME, lifespan=lifespan, debug=settings.APP_DEBUG
    )

    register_exception_handlers(app)
    register_middlewares(app)
    _register_routes(app)

    return app


def _register_routes(app: FastAPI) -> None:
    app.include_router(health_router, tags=["operations"])
    app.include_router(auth_router, prefix="/api/v1", tags=["auth"])
    app.include_router(ingest_router, prefix="/api/v1", tags=["events"])
    authenticated = [Depends(current_user)]
    app.include_router(
        events_router,
        prefix="/api/v1",
        tags=["events"],
        dependencies=authenticated,
    )
    app.add_api_route(
        "/v1/events/trends",
        get_event_trends,
        methods=["GET"],
        include_in_schema=False,
        dependencies=authenticated,
    )
    app.include_router(
        issues_router,
        prefix="/api/v1",
        tags=["issues"],
        dependencies=authenticated,
    )
    app.include_router(
        incidents_router,
        prefix="/api/v1",
        tags=["incidents"],
        dependencies=authenticated,
    )
    app.include_router(
        notifications_router, prefix="/api/v1", tags=["notifications"]
    )
    app.include_router(
        audit_router,
        prefix="/api/v1",
        tags=["audit"],
        dependencies=authenticated,
    )
    app.include_router(
        workspace_router,
        prefix="/api/v1",
        tags=["workspace"],
        dependencies=authenticated,
    )
    app.include_router(
        services_router,
        prefix="/api/v1",
        tags=["services"],
        dependencies=authenticated,
    )
    app.include_router(
        access_keys_router,
        prefix="/api/v1",
        tags=["access-keys"],
        dependencies=[Depends(require_admin)],
    )
    app.include_router(
        users_router,
        prefix="/api/v1",
        tags=["users"],
        dependencies=[Depends(require_admin)],
    )

    @app.get("/healthz")
    @limiter.exempt
    async def health(request: Request):
        return {"status": "healthy"}


app: FastAPI = create_app()
