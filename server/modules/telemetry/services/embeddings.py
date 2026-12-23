"""Optional background indexing and exact cosine search over one service."""

import asyncio
import hashlib
import math
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import or_, select, true, update
from sqlalchemy.orm import aliased

from core.config import settings
from core.logger import get_logger
from modules.telemetry.models.issue import Issue, IssueActivity

logger = get_logger(__name__)
MIN_SIMILARITY = 0.75


def space():
    url = settings.ISSUE_EMBEDDING_BASE_URL
    model = settings.ISSUE_EMBEDDING_MODEL
    if not url or not model:
        return None
    return hashlib.sha256(
        f"v1\n{url.rstrip('/')}\n{model}".encode()
    ).hexdigest()


def document(title, cause):
    return "\n".join(
        part.strip() for part in (title, (cause or "")[:1000]) if part.strip()
    )


async def embed(client, content):
    key = settings.ISSUE_EMBEDDING_API_KEY
    response = await client.post(
        settings.ISSUE_EMBEDDING_BASE_URL.rstrip("/") + "/embeddings",
        headers={"Authorization": f"Bearer {key.get_secret_value()}"}
        if key
        else {},
        json={"model": settings.ISSUE_EMBEDDING_MODEL, "input": content},
    )
    response.raise_for_status()
    values = response.json()["data"][0]["embedding"]
    if (
        not isinstance(values, list)
        or len(values) != 1536
        or not all(type(v) in (float, int) and math.isfinite(v) for v in values)
    ):
        raise ValueError("Invalid embedding")
    norm = math.hypot(*values)
    if not norm or not math.isfinite(norm):
        raise ValueError("Invalid norm")
    return [v / norm for v in values]


async def index_once(factory, client, after=None):
    namespace = space()
    if not namespace:
        return None
    now = datetime.now(UTC)
    async with factory.begin() as db:
        query = (
            select(Issue.id, Issue.workspace_id, Issue.title, Issue.root_cause)
            .where(
                Issue.embedding_space.is_distinct_from(namespace),
                or_(
                    Issue.embedding_retry_at.is_(None),
                    Issue.embedding_retry_at <= now,
                ),
            )
            .order_by(Issue.id)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        # Walk the primary key once during backfill instead of rescanning the
        # indexed prefix for every issue. Earlier changes wait for the next pass.
        if after is not None:
            query = query.where(Issue.id > after)
        issue = (await db.execute(query)).first()
        if not issue:
            return None
        lease = now + timedelta(minutes=5)
        await db.execute(
            update(Issue)
            .where(
                Issue.workspace_id == issue.workspace_id, Issue.id == issue.id
            )
            .values(embedding_retry_at=lease, updated_at=Issue.updated_at)
        )
        content = document(issue.title, issue.root_cause)
    vector = await embed(client, content)
    # Content changes clear the lease, so stale or expired results cannot win.
    async with factory.begin() as db:
        await db.execute(
            update(Issue)
            .where(
                Issue.workspace_id == issue.workspace_id,
                Issue.id == issue.id,
                Issue.embedding_retry_at == lease,
            )
            .values(
                updated_at=Issue.updated_at,
                embedding=vector,
                embedding_space=namespace,
                embedding_retry_at=None,
            )
        )
    return issue.id


async def run_indexer(factory):
    async with httpx.AsyncClient(timeout=25) as client:
        after = None
        while True:
            try:
                after = await index_once(factory, client, after)
                if after is not None:
                    continue
            except Exception as exc:
                logger.warning(
                    "embedding_failed", error_type=type(exc).__name__
                )
            await asyncio.sleep(15)


def resolution_note():
    # Keep the latest dated note per issue, excluding explicitly undone fixes.
    undo = aliased(IssueActivity)
    return (
        select(IssueActivity.note, IssueActivity.created_at)
        .where(
            IssueActivity.workspace_id == Issue.workspace_id,
            IssueActivity.issue_id == Issue.id,
            IssueActivity.action == "resolve",
            IssueActivity.version <= Issue.version,
            IssueActivity.note.is_not(None),
            ~select(undo.version)
            .where(
                undo.issue_id == IssueActivity.issue_id,
                undo.workspace_id == IssueActivity.workspace_id,
                undo.version == IssueActivity.version + 1,
                undo.action == "undo",
            )
            .exists(),
        )
        .order_by(IssueActivity.version.desc())
        .limit(1)
        .correlate(Issue)
        .lateral()
    )


async def related_fixes(db, issue):
    namespace = space()
    if (
        not namespace
        or issue.embedding_space != namespace
        or issue.embedding is None
    ):
        return {"ready": False, "items": []}
    note = resolution_note()
    distance = Issue.embedding.cosine_distance(issue.embedding)
    query = (
        select(
            Issue.id,
            Issue.title,
            Issue.status,
            Issue.issue_number,
            note.c.note,
            note.c.created_at,
            (1 - distance).label("similarity"),
        )
        .select_from(Issue)
        .join(note, true())
        .where(
            Issue.workspace_id == issue.workspace_id,
            Issue.service_id == issue.service_id,
            Issue.id != issue.id,
            Issue.embedding_space == namespace,
            distance <= 1 - MIN_SIMILARITY,
        )
        .order_by(distance, note.c.created_at.desc(), Issue.id)
        .limit(5)
    )
    return {
        "ready": True,
        "items": [dict(row) for row in (await db.execute(query)).mappings()],
    }
