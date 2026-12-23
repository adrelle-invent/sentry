from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select, update

from core.database import TxSessionDep
from modules.telemetry.models.outbox import OutboxEvent, OutboxStatus
from modules.telemetry.services.inbox_stream import changes, notify
from modules.telemetry.services.notifications import Preferences, configured
from modules.users.auth import current_user
from modules.users.models import User

router = APIRouter(prefix="/notifications")
Viewer = Annotated[User, Depends(current_user)]


def personal(user):
    return (
        OutboxEvent.workspace_id == user.workspace_id,
        OutboxEvent.recipient_id == user.id,
        OutboxEvent.event_type == "notification.in_app",
        OutboxEvent.status == OutboxStatus.published,
    )


@router.get("")
async def inbox(db: TxSessionDep, user: Viewer):
    rows = (
        await db.execute(
            select(
                OutboxEvent,
                select(func.count())
                .select_from(OutboxEvent)
                .where(*personal(user), OutboxEvent.read_at.is_(None))
                .correlate(None)
                .scalar_subquery(),
            )
            .where(*personal(user))
            .order_by(OutboxEvent.created_at.desc(), OutboxEvent.id)
            .limit(50)
        )
    ).all()
    return {
        "preferences": Preferences.model_validate(
            user.notification_preferences or {}
        ),
        "email_available": configured(),
        "unread_count": rows[0][1] if rows else 0,
        "items": [
            {
                "id": j.id,
                "created_at": j.created_at,
                "kind": j.payload["kind"],
                "message": j.payload["message"],
                "read_at": j.read_at,
                "issue_id": j.payload.get("issue_id"),
                "incident_id": j.payload.get("incident_id"),
            }
            for j, _ in rows
        ],
    }


@router.get("/stream", response_class=StreamingResponse)
async def stream(user: Viewer):
    return StreamingResponse(
        changes(user.workspace_id, user.id),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


async def mark_read(db, user, tasks, item_id=None):
    stmt = update(OutboxEvent).where(
        *personal(user), OutboxEvent.read_at.is_(None)
    )
    if item_id is not None:
        stmt = stmt.where(OutboxEvent.id == item_id)
    result = await db.execute(stmt.values(read_at=func.now()))
    if result.rowcount:
        tasks.add_task(notify, user.workspace_id, [user.id])
    return {"updated": result.rowcount}


@router.put("/read-all")
async def read_all(db: TxSessionDep, user: Viewer, tasks: BackgroundTasks):
    return await mark_read(db, user, tasks)


@router.put("/{item_id}/read")
async def read_one(
    item_id: UUID, db: TxSessionDep, user: Viewer, tasks: BackgroundTasks
):
    return await mark_read(db, user, tasks, item_id)


@router.put("/preferences")
async def update_preferences(body: Preferences, user: Viewer):
    user.notification_preferences = body.model_dump()
    return body
