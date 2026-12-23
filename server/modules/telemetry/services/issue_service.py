import hashlib
import re
from collections import defaultdict
from collections.abc import Sequence
from datetime import datetime
from math import log10
from uuid import UUID, uuid4

from sqlalchemy import func, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from core.config import settings
from modules.telemetry.enums import EventLevel
from modules.telemetry.models.event import Event
from modules.telemetry.models.issue import Issue
from modules.telemetry.models.outbox import OutboxEvent
from modules.telemetry.models.service import Service
from modules.telemetry.services.notifications import enqueue
from modules.telemetry.services.regression import reopen_regressions

_DIGITS_RE = re.compile(r"\b\d+\b")
_UUID_RE = re.compile(
    r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b",
    re.IGNORECASE,
)

ALERT_OCCURRENCE_THRESHOLD = 10


def compute_fingerprint(
    service_id: UUID,
    level: str,
    message: str,
    endpoint: str | None = None,
    method: str | None = None,
) -> str:
    """Build a deterministic SHA-256 fingerprint for an error/fatal event."""
    normalized_msg = _UUID_RE.sub("<uuid>", message.strip())
    normalized_msg = _DIGITS_RE.sub("<num>", normalized_msg)
    raw = "|".join(
        [
            str(service_id),
            level.lower(),
            (method or "").upper(),
            endpoint or "",
            normalized_msg,
        ]
    )
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def priority_score(severity: str | None, occurrences: int) -> float | None:
    """Operational priority heuristic, independent of the error-free SLI."""
    base = {"critical": 8, "medium": 5, "low": 2}.get(severity or "")
    return (
        None
        if base is None
        else round(min(10, base + log10(max(1, occurrences))), 2)
    )


def context(event: Event):
    # Older queued records may predate validation.
    attrs = event.attributes if isinstance(event.attributes, dict) else {}

    def field(name, limit):
        value = attrs.get(f"http_{name}") or attrs.get(name)
        return value[:limit] if isinstance(value, str) else None

    return field("endpoint", 512), field("method", 10)


type GroupKey = tuple[UUID, UUID, str]


def group_events(events: Sequence[Event]) -> dict[GroupKey, list[Event]]:
    groups = defaultdict(list)
    for ev in events:
        fp = compute_fingerprint(
            ev.service_id, str(ev.level), ev.message, *context(ev)
        )
        groups[(ev.workspace_id, ev.service_id, fp)].append(ev)

    return groups


async def lock_issues(
    db: AsyncSession, groups: dict[GroupKey, list[Event]]
) -> tuple[dict[GroupKey, Issue], dict[UUID, int], dict[UUID, str]]:
    # Lock services in a consistent order before reading issue numbers or counts.
    # NO KEY UPDATE allows the ingestion worker's foreign-key checks to proceed.
    pairs = {(w, s) for w, s, _ in groups}
    locked = await db.execute(
        select(Service.id, Service.name)
        .where(tuple_(Service.workspace_id, Service.id).in_(pairs))
        .order_by(Service.id)
        .with_for_update(key_share=True)
    )
    existing = await db.scalars(
        select(Issue)
        .where(
            tuple_(Issue.workspace_id, Issue.service_id, Issue.fingerprint).in_(
                list(groups)
            )
        )
        .order_by(Issue.id)
        .with_for_update(key_share=True)
    )
    by_key = {
        (i.workspace_id, i.service_id, i.fingerprint): i for i in existing
    }
    numbers = {}
    if len(by_key) < len(groups):
        rows = await db.execute(
            select(Issue.service_id, func.max(Issue.issue_number))
            .where(tuple_(Issue.workspace_id, Issue.service_id).in_(pairs))
            .group_by(Issue.service_id)
        )
        numbers = dict(rows.all())
    return by_key, numbers, dict(locked.all())


type Candidate = tuple[Issue, datetime, datetime]


def apply_occurrences(
    issue: Issue, batch: list[Event], candidates: list[Candidate]
) -> bool:
    latest = batch[-1]
    first = batch[0].occurred_at or batch[0].created_at
    last = latest.occurred_at or latest.created_at
    previous = issue.occurrence_count
    issue.occurrence_count += len(batch)
    issue.first_seen_at = min(issue.first_seen_at, first)
    if last >= issue.last_seen_at:
        issue.last_seen_at = last
        issue.evidence = {
            "sample_trace_id": latest.trace_id,
            "attributes": latest.attributes,
        }
    issue.risk_score = priority_score(issue.severity, issue.occurrence_count)
    for event in batch:
        event.issue = issue
    crossed = previous < ALERT_OCCURRENCE_THRESHOLD <= issue.occurrence_count
    if (
        issue.status == "resolved"
        and issue.resolved_at
        and last > issue.resolved_at
    ):
        first_new = next(
            ev.occurred_at for ev in batch if ev.occurred_at > issue.resolved_at
        )
        candidates.append((issue, first_new, last))
    return crossed


async def queue_alerts(
    db: AsyncSession, candidates: list[Candidate], alerts: dict[UUID, Issue]
) -> None:
    regressions = await reopen_regressions(db, candidates)
    for issue, _, _ in candidates:
        if issue.id in regressions:
            enqueue(
                db,
                issue.workspace_id,
                f"issue:{issue.id}:{issue.version}",
                "regression",
                f"Issue #{issue.issue_number} reopened after five occurrences in ten minutes.",
                issue_id=issue.id,
            )
            alerts[issue.id] = issue
    # A regression and a lifetime threshold in one batch share an alert.
    for issue in alerts.values():
        db.add(
            OutboxEvent(
                workspace_id=issue.workspace_id,
                event_type="issue.alert",
                payload={
                    "workspace_id": str(issue.workspace_id),
                    "service_id": str(issue.service_id),
                    "issue_id": str(issue.id),
                    "issue_number": issue.issue_number,
                    "title": ("Regression: " if issue.id in regressions else "")
                    + issue.title,
                    "severity": issue.severity or "medium",
                    "occurrence_count": issue.occurrence_count,
                },
            )
        )


class IssueService:
    async def audit_unassigned_events(
        self, db: AsyncSession, batch_limit: int = 500
    ) -> dict[str, int]:
        result = await db.execute(
            select(Event)
            .where(
                Event.issue_id.is_(None),
                Event.level.in_([EventLevel.error, EventLevel.fatal]),
            )
            .order_by(Event.created_at, Event.id)
            .limit(batch_limit)
            .with_for_update(skip_locked=True)
        )
        events = result.scalars().all()
        summary = {
            "audited_events": len(events),
            "created_issues": 0,
            "updated_issues": 0,
            "alerts_queued": 0,
        }
        if not events:
            return summary
        groups = group_events(events)
        by_key, numbers, names = await lock_issues(db, groups)
        candidates = []
        alerts = {}
        for key, batch in groups.items():
            workspace, service, fp = key
            batch.sort(key=lambda ev: ev.occurred_at or ev.created_at)
            latest = batch[-1]
            first = batch[0].occurred_at or batch[0].created_at
            last = latest.occurred_at or latest.created_at
            issue = by_key.get(key)
            created = issue is None
            fatal = latest.level == EventLevel.fatal
            if issue is None:
                numbers[service] = numbers.get(service, 0) + 1
                endpoint, method = context(latest)
                issue = Issue(
                    id=uuid4(),
                    workspace_id=workspace,
                    service_id=service,
                    issue_number=numbers[service],
                    fingerprint=fp,
                    title=latest.message[:255],
                    endpoint=endpoint,
                    method=method,
                    occurrence_count=0,
                    first_seen_at=first,
                    last_seen_at=last,
                    severity="critical" if fatal else "medium",
                )
                db.add(issue)
                enqueue(
                    db,
                    workspace,
                    f"issue:{issue.id}:created",
                    "new_issue",
                    f"{names[service]} · New issue #{issue.issue_number} · {issue.severity}",
                    issue_id=issue.id,
                )
                summary["created_issues"] += 1
            else:
                summary["updated_issues"] += 1
            crossed = apply_occurrences(issue, batch, candidates)
            if (created and fatal) or crossed:
                alerts[issue.id] = issue
            if settings.ISSUE_AI_MODEL and (created or crossed):
                db.add(
                    OutboxEvent(
                        workspace_id=workspace,
                        event_type="issue.analysis",
                        payload={"issue_id": str(issue.id)},
                    )
                )
        await queue_alerts(db, candidates, alerts)
        summary["alerts_queued"] = len(alerts)
        await db.flush()
        return summary
