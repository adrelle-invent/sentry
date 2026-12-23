from io import BytesIO
from typing import Literal
from uuid import UUID
from xml.sax.saxutils import escape

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate
from sqlalchemy import String, cast, func, select
from starlette.concurrency import run_in_threadpool

from core.database import SessionDep
from modules.telemetry.dashboard import dashboard_workspace_id
from modules.telemetry.models.issue import Issue
from modules.telemetry.services.issue_service import priority_score

audit_router = APIRouter(prefix="/audit")
SEVERITIES = {"critical": "CRI", "medium": "MED", "low": "LOW"}


class AuditFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")
    service_id: UUID | None = None
    status: Literal["open", "resolved"] | None = None
    id: str | None = None
    severity: str | None = None
    category: str | None = None
    endpoint: str | None = None


class ExportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    filters: AuditFilters = Field(default_factory=AuditFilters)
    issue_ids: list[UUID] | None = Field(None, min_length=1, max_length=500)


def issue_query(filters: AuditFilters):
    stmt = select(Issue).where(Issue.workspace_id == dashboard_workspace_id())
    if filters.service_id:
        stmt = stmt.where(Issue.service_id == filters.service_id)
    if filters.status:
        stmt = stmt.where(Issue.status == filters.status)
    if filters.id:
        stmt = stmt.where(
            cast(Issue.id, String).icontains(filters.id, autoescape=True)
        )
    if filters.endpoint:
        stmt = stmt.where(
            Issue.endpoint.icontains(filters.endpoint, autoescape=True)
        )
    if filters.category:
        stmt = stmt.where(Issue.category == filters.category)
    if filters.severity:
        code = SEVERITIES.get(
            filters.severity.lower(), filters.severity.upper()
        )
        values = [name for name, short in SEVERITIES.items() if short == code]
        stmt = stmt.where(
            func.lower(Issue.severity).in_([*values, code.lower()])
        )
    return stmt.order_by(Issue.last_seen_at.desc())


def observed_behavior(issue: Issue, evidence: dict) -> str:
    count = issue.occurrence_count
    frequency = "once" if count == 1 else f"{count:,} times"
    title = issue.title.lower()
    if title.rstrip(". ").endswith(("timed out", " timeout")):
        return f"The application reached its time limit {frequency}."
    attributes = evidence.get("attributes")
    status = (
        attributes.get("http_status_code")
        if isinstance(attributes, dict)
        else None
    )
    behavior = f"The application reported this issue {frequency}."
    if isinstance(status, int) and 500 <= status < 600:
        behavior += " The server could not complete the latest request."
    return behavior


def audit_item(issue: Issue):
    evidence = issue.evidence if isinstance(issue.evidence, dict) else {}
    trace = evidence.get("sample_trace_id")
    requests = evidence.get("request_ids")
    recommendations = issue.recommendations
    if isinstance(recommendations, dict):
        recommendations = list(recommendations.values())
    scenario = issue.scenario or ""
    demo_prefix = "Demo analysis · "
    severity = (issue.severity or "unknown").lower()
    return {
        "id": str(issue.id),
        "title": issue.title,
        "status": issue.status or "open",
        "is_regression": bool(issue.is_regression),
        "version": issue.version or 0,
        "timestamp": issue.last_seen_at.isoformat(),
        "severity": SEVERITIES.get(severity, severity.upper()),
        "category": issue.category or "Unknown",
        "risk_score": issue.risk_score
        if issue.risk_score is not None
        else priority_score(issue.severity, issue.occurrence_count),
        "endpoint": issue.endpoint or "",
        "method": issue.method or "",
        "scenario": scenario.removeprefix(demo_prefix),
        "demo_assessment": scenario.startswith(demo_prefix),
        "observed_behavior": observed_behavior(issue, evidence),
        "root_cause": issue.root_cause or "",
        "business_impact": issue.business_impact or "",
        "recommendations": [str(r) for r in recommendations or []],
        "evidence": {
            "attributes": evidence.get("attributes", {}),
            "request_ids": requests
            if isinstance(requests, list)
            else ([trace] if trace else []),
        },
    }


def render_pdf(items: list[dict]) -> bytes:
    output = BytesIO()
    styles = getSampleStyleSheet()
    story = [Paragraph("Reliability audit", styles["Title"])]
    for item in items:
        story.append(Paragraph(escape(item["title"]), styles["Heading2"]))
        for key, value in item.items():
            if (
                key in ("title", "version", "demo_assessment")
                or value == ""
                or value == []
            ):
                continue
            if key == "evidence":
                value = ", ".join(map(str, value["request_ids"]))
            elif isinstance(value, list):
                value = " ".join(value)
            label = key.replace("_", " ").capitalize()
            if key == "scenario":
                source = (
                    "Demo assessment"
                    if item.get("demo_assessment")
                    else "AI-assisted assessment"
                )
                story.append(Paragraph(source, styles["Heading3"]))
            if key == "root_cause":
                label = "Possible root cause"
            if key == "business_impact":
                label = "Potential impact"
            if key == "risk_score":
                label = "Priority score (0-10)"
                if value is None:
                    value = "Unscored"
            story.append(
                Paragraph(
                    f"<b>{label}</b> {escape(str(value))}", styles["BodyText"]
                )
            )
    SimpleDocTemplate(output, title="Reliability audit").build(story)
    return output.getvalue()


@audit_router.post("/export/pdf", response_class=Response)
async def export_pdf(body: ExportRequest, db: SessionDep):
    stmt = issue_query(body.filters)
    if body.issue_ids:
        stmt = stmt.where(Issue.id.in_(body.issue_ids))
    result = await db.execute(stmt.limit(501))
    items = [audit_item(issue) for issue in result.scalars().all()]
    if not items:
        raise HTTPException(404, "No matching issues")
    if len(items) > 500:
        raise HTTPException(422, "Narrow the report to 500 issues or fewer")
    pdf = await run_in_threadpool(render_pdf, items)
    return Response(
        pdf,
        media_type="application/pdf",
        headers={
            "Content-Disposition": 'attachment; filename="reliability-audit.pdf"',
            "Cache-Control": "no-store",
        },
    )
