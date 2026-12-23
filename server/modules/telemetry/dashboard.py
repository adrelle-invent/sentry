from fastapi import APIRouter, HTTPException
from sqlalchemy import select

from core.config import settings
from core.database import SessionDep
from modules.tenancy.models import Workspace

workspace_router = APIRouter()


def dashboard_workspace_id():
    return (
        select(Workspace.id)
        .where(Workspace.slug == settings.DASHBOARD_WORKSPACE_SLUG)
        .scalar_subquery()
    )


@workspace_router.get("/workspace")
async def dashboard_workspace(db: SessionDep):
    workspace_id = await db.scalar(select(dashboard_workspace_id()))
    if workspace_id is None:
        raise HTTPException(404, "Dashboard workspace not found")
    return {"id": workspace_id}


async def require_dashboard_workspace(db: SessionDep, workspace_id):
    if workspace_id != await db.scalar(select(dashboard_workspace_id())):
        raise HTTPException(404, "Workspace not found")


@workspace_router.get("/dashboard/overview")
async def dashboard_overview(db: SessionDep):
    from modules.telemetry.services.overview import overview

    return await overview(db)
