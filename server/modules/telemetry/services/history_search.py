"""Search issues with recorded occurrences in the selected UTC interval."""

import re
from datetime import UTC, datetime
from uuid import UUID

import httpx
from sqlalchemy import case, column, func, or_, select, table, true

from modules.telemetry.dashboard import dashboard_workspace_id
from modules.telemetry.models.event import Event
from modules.telemetry.models.issue import Issue
from modules.telemetry.models.service import Service
from modules.telemetry.services import embeddings

history = table(
    "issue_history", column("workspace_id"), column("issue_id"), column("day")
)


def topic(question: str):
    # Strip common question framing before applying English full-text search.
    text = re.sub(
        r"^(?:have (?:we|you) (?:ever )?(?:seen|had|experienced|encountered)|"
        r"how (?:did|do|can) we (?:fix|resolve|handle)|"
        r"show (?:me )?(?:issues (?:about|with) )?)\s+",
        "",
        question.strip(),
        flags=re.I,
    )
    return re.sub(r"\s+before$", "", text.rstrip("?. "), flags=re.I)


async def search_history(db, query: str, year: int, service_id: UUID | None):
    start = datetime(year, 1, 1, tzinfo=UTC)
    end = start.replace(year=year + 1)
    return await find_issues(db, query, start, end, service_id)


async def find_issues(db, query, start, end, service_id, *, fixes=False):
    scope = dashboard_workspace_id()
    term = topic(query)
    if not term and not fixes:
        return {"mode": "keywords", "items": []}
    live = (
        select(Event.id)
        .where(
            Event.workspace_id == Issue.workspace_id,
            Event.service_id == Issue.service_id,
            Event.issue_id == Issue.id,
            Event.occurred_at >= start,
            Event.occurred_at < end,
        )
        .exists()
    )
    archived = (
        select(history.c.issue_id)
        .where(
            history.c.workspace_id == Issue.workspace_id,
            history.c.issue_id == Issue.id,
            history.c.day >= start.date(),
            history.c.day < end.date(),
        )
        .exists()
    )
    note = embeddings.resolution_note()
    document = func.concat_ws(
        " ", Issue.title, Issue.root_cause, Issue.endpoint
    )
    words = func.to_tsvector("english", document)
    terms = func.plainto_tsquery("english", term)
    match = or_(
        words.op("@@")(terms), Issue.title.icontains(term, autoescape=True)
    )
    order = [
        func.ts_rank(words, terms).desc(),
        Issue.last_seen_at.desc(),
        Issue.id,
    ]
    namespace = embeddings.space()
    mode = "keywords"
    if namespace and term:
        try:
            async with httpx.AsyncClient(timeout=8) as client:
                vector = await embeddings.embed(client, term)
        except (
            httpx.HTTPError,
            ValueError,
            KeyError,
            IndexError,
            TypeError,
            OverflowError,
        ):
            mode = "keyword_fallback"
        else:
            distance = Issue.embedding.cosine_distance(vector)
            indexed = Issue.embedding_space == namespace
            match = or_(
                match, indexed & (distance <= 1 - embeddings.MIN_SIMILARITY)
            )
            order.insert(0, case((indexed, distance)).asc().nulls_last())
            mode = "hybrid"
    if fixes and not term:
        match = true()
        mode = "recorded"
        order = [note.c.created_at.desc(), Issue.id]
    stmt = (
        select(
            Issue.id,
            Issue.title,
            Issue.status,
            Issue.root_cause,
            Issue.service_id,
            Service.name.label("service"),
            note.c.note,
            note.c.created_at,
        )
        .select_from(Issue)
        .join(Service, Service.id == Issue.service_id)
        .outerjoin(note, true())
        .where(
            Issue.workspace_id == scope,
            Service.workspace_id == Issue.workspace_id,
            or_(live, archived),
            match,
        )
        .order_by(*order)
        .limit(10)
    )
    if fixes:
        stmt = stmt.where(note.c.note.is_not(None))
    if service_id:
        stmt = stmt.where(Issue.service_id == service_id)
    return {
        "mode": mode,
        "items": [dict(row) for row in (await db.execute(stmt)).mappings()],
    }
