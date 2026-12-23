from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from core.exceptions import AppError, NotFoundError
from modules.telemetry.models.issue import Issue, IssueActivity
from modules.users.auth import can_manage
from modules.users.models import User

UNDO_WINDOW = timedelta(seconds=10)
HISTORY_PAGE_SIZE = 5


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    action: Literal["resolve", "undo", "reopen"]
    version: int = Field(ge=0, strict=True)
    note: str | None = Field(None, max_length=2000, pattern=r"^[^\x00]*$")


def record(
    db: AsyncSession,
    issue: Issue,
    action: str,
    now: datetime,
    actor: User | None = None,
    note: str | None = None,
    restore_regression: bool = False,
) -> None:
    issue.version += 1
    db.add(
        IssueActivity(
            workspace_id=issue.workspace_id,
            issue_id=issue.id,
            version=issue.version,
            action=action,
            created_at=now,
            was_regression=issue.is_regression,
            actor_id=actor.id if actor else None,
            actor_name=f"{actor.first_name} {actor.last_name}".strip()
            if actor
            else None,
            note=note or None,
        )
    )
    issue.status = "resolved" if action == "resolve" else "open"
    issue.resolved_at = now if action == "resolve" else None
    issue.is_regression = action == "regression" or restore_regression


async def get_issue(
    db: AsyncSession,
    user: User,
    issue_id: UUID,
    *,
    lock: bool = False,
    with_embedding: bool = False,
):
    stmt = select(Issue).where(
        Issue.id == issue_id, Issue.workspace_id == user.workspace_id
    )
    if with_embedding:
        stmt = stmt.options(undefer(Issue.embedding))
    if lock:
        stmt = stmt.with_for_update(key_share=True)
    issue = await db.scalar(stmt)
    if issue is None:
        raise NotFoundError("Issue not found")
    return issue


def activities(issue: Issue):
    return (
        select(IssueActivity)
        .where(
            IssueActivity.workspace_id == issue.workspace_id,
            IssueActivity.issue_id == issue.id,
            IssueActivity.version <= issue.version,
        )
        .order_by(IssueActivity.version.desc())
    )


async def change_status(
    db: AsyncSession, actor: User, issue_id: UUID, change: Change
):
    issue = await get_issue(db, actor, issue_id, lock=True)
    expected = "open" if change.action == "resolve" else "resolved"
    if issue.version != change.version or issue.status != expected:
        raise AppError(
            "Issue changed. Refresh and try again.", 409, "STALE_ISSUE"
        )
    if change.note and change.action != "resolve":
        raise AppError(
            "Notes are only allowed on resolution.", 422, "INVALID_NOTE"
        )
    restore = False
    if change.action == "undo":
        previous = await db.scalar(activities(issue).limit(1))
        if (
            not previous
            or previous.action != "resolve"
            or previous.actor_id != actor.id
            or datetime.now(UTC) >= previous.created_at + UNDO_WINDOW
        ):
            raise AppError(
                "Undo unavailable. Use Reopen instead.", 409, "UNDO_UNAVAILABLE"
            )
        restore = previous.was_regression
    record(
        db, issue, change.action, datetime.now(UTC), actor, change.note, restore
    )
    await db.flush()
    return issue


async def history(
    db: AsyncSession, user: User, issue: Issue, before: int | None = None
):
    stmt = activities(issue)
    if before is not None:
        stmt = stmt.where(IssueActivity.version < before)
    rows = (await db.scalars(stmt.limit(HISTORY_PAGE_SIZE + 1))).all()
    return {
        "status": issue.status,
        "version": issue.version,
        "is_regression": issue.is_regression,
        "can_manage": can_manage(user),
        "first_seen_at": issue.first_seen_at,
        "undo_until": issue.resolved_at + UNDO_WINDOW
        if (
            issue.resolved_at
            and rows
            and rows[0].version == issue.version
            and rows[0].actor_id == user.id
            and can_manage(user)
        )
        else None,
        "has_more": len(rows) > HISTORY_PAGE_SIZE,
        "items": [
            {
                "version": row.version,
                "action": row.action,
                "actor": row.actor_name,
                "note": row.note,
                "created_at": row.created_at,
            }
            for row in rows[:HISTORY_PAGE_SIZE]
        ],
    }
