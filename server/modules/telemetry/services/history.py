"""Bounded, inclusive UTC calendar dates. Queries never execute model output."""

import asyncio
import json
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal
from uuid import UUID

import httpx
from pydantic import BaseModel, ConfigDict, Field, model_validator

from core.config import settings
from modules.telemetry.services.annual import history_report
from modules.telemetry.services.history_search import find_issues


class HistoryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    start: date
    end: date
    service_id: UUID | None = None
    intent: Literal[
        "overview", "summary", "incidents", "issues", "search", "fixes"
    ] = "overview"
    query: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def check_scope(self):
        if self.end < self.start or self.end > datetime.now(UTC).date():
            raise ValueError(
                "Select a valid date range ending today or earlier."
            )
        try:
            anniversary = self.start.replace(year=self.start.year + 1)
        except ValueError:  # Leap day through the following February 28.
            anniversary = date(self.start.year + 1, 3, 1)
        if self.end >= anniversary:
            raise ValueError("Select at most one calendar year.")
        if self.intent == "search" and len(self.query) < 2:
            raise ValueError("Enter an issue description.")
        return self


async def get_history(db, body: HistoryRequest):
    start = datetime.combine(body.start, time.min, UTC)
    end = datetime.combine(body.end + timedelta(days=1), time.min, UTC)
    scope = {
        "start": body.start,
        "end": body.end,
        "service_id": body.service_id,
        "intent": body.intent,
    }
    if body.intent in ("search", "fixes"):
        matches = await find_issues(
            db,
            body.query,
            start,
            end,
            body.service_id,
            fixes=body.intent == "fixes",
        )
        return {**scope, **matches}
    report = await history_report(db, start, end, body.service_id)
    return {**scope, **report}


async def summarize_history(data):
    """Send only numeric report evidence, never question text, events or notes."""
    if not settings.HISTORY_AI_MODEL or data["intent"] not in (
        "summary",
        "incidents",
    ):
        return None
    if not any(
        data[k] for k in ("requests", "opened", "recovered", "occurrences")
    ):
        return None
    evidence = {
        k: data[k]
        for k in (
            "requests",
            "failures",
            "success_percent",
            "latency_percent",
            "opened",
            "recovered",
            "issue_count",
            "occurrences",
            "intent",
        )
    }
    headers = {}
    if settings.ISSUE_AI_API_KEY:
        headers["Authorization"] = (
            f"Bearer {settings.ISSUE_AI_API_KEY.get_secret_value()}"
        )
    try:
        async with asyncio.timeout(6), httpx.AsyncClient() as client:
            response = await client.post(
                settings.ISSUE_AI_BASE_URL.rstrip("/") + "/chat/completions",
                headers=headers,
                json={
                    "model": settings.HISTORY_AI_MODEL,
                    "max_tokens": 180,
                    "messages": [
                        {
                            "role": "system",
                            "content": (
                                "Summarize the requested reliability or incident totals in two plain sentences. "
                                "Use only the supplied figures. latency_percent is the share within 500 ms. "
                                "Openings and recoveries are independent transition counts. Never infer causes, "
                                "active counts, uptime, trends, comparisons or SLO compliance."
                            ),
                        },
                        {"role": "user", "content": json.dumps(evidence)},
                    ],
                },
            )
            response.raise_for_status()
            answer = response.json()["choices"][0]["message"]["content"]
            if isinstance(answer, str) and 0 < len(answer.strip()) <= 1200:
                return answer.strip()
    except (
        TimeoutError,
        httpx.HTTPError,
        ValueError,
        KeyError,
        IndexError,
        TypeError,
    ):
        pass
    return None
