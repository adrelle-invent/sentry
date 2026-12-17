from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import select

from core.database import TxSessionDep
from modules.telemetry.models.outbox import OutboxEvent, OutboxStatus
from modules.telemetry.services.notifications import Preferences, configured
from modules.users.auth import current_user
from modules.users.models import User

router = APIRouter(prefix="/notifications")
Viewer = Annotated[User, Depends(current_user)]


@router.get("")
async def inbox(db: TxSessionDep, user: Viewer):
    jobs = await db.scalars(
        select(OutboxEvent)
        .where(
            OutboxEvent.workspace_id == user.workspace_id,
            OutboxEvent.recipient_id == user.id,
            OutboxEvent.event_type == "notification.in_app",
            OutboxEvent.status == OutboxStatus.published,
        )
        .order_by(OutboxEvent.created_at.desc(), OutboxEvent.id)
        .limit(50)
    )
    return {
        "preferences": Preferences.model_validate(
            user.notification_preferences or {}
        ),
        "email_available": configured(),
        "items": [
            {
                "id": j.id,
                "created_at": j.created_at,
                "kind": j.payload["kind"],
                "message": j.payload["message"],
            }
            for j in jobs
        ],
    }


@router.put("/preferences")
async def update_preferences(body: Preferences, user: Viewer):
    user.notification_preferences = body.model_dump()
    return body
