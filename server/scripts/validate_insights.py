"""Real pgvector queries with deterministic provider responses and a raw-free year."""

import asyncio
import json
import os
from datetime import UTC, datetime
from uuid import uuid4

from httpx import ASGITransport, AsyncClient, MockTransport, Response
from sqlalchemy import select, text

from core.config import settings
from core.database import async_session_factory as factory
from core.security import create_access_token
from main import app
from modules.telemetry.models.issue import Issue, IssueActivity
from modules.telemetry.models.metrics import COUNTERS
from modules.telemetry.models.service import Service
from modules.telemetry.services.embeddings import index_once
from modules.users.models import User


async def main():
    if (
        os.getenv("ISOLATED_PIPELINE_TEST") != "1"
        or settings.DB_HOST != "127.0.0.1"
    ):
        raise RuntimeError("Use infra/test-workers.sh")
    settings.ISSUE_EMBEDDING_MODEL = "fixture"
    settings.ISSUE_EMBEDDING_BASE_URL = "https://example.invalid/v1"
    settings.ISSUE_EMBEDDING_API_KEY = None
    app.state.limiter.enabled = False
    async with factory.begin() as db:
        owner = await db.scalar(
            select(User).where(User.email == "owner@example.org")
        )
        wid = owner.workspace_id

        def service(workspace):
            item = Service(
                id=uuid4(),
                workspace_id=workspace,
                name="Fixture",
                slug=str(uuid4()),
                environment="production",
                status="active",
            )
            db.add(item)
            return item

        foreign = await db.scalar(
            select(User.workspace_id).where(User.workspace_id != wid)
        )
        primary, other, external = service(wid), service(wid), service(foreign)
        await db.flush()

        def issue(source, title):
            item = Issue(
                id=uuid4(),
                workspace_id=source.workspace_id,
                service_id=source.id,
                title=title,
                issue_number=len(db.new) + 1,
                fingerprint=uuid4().hex,
            )
            db.add(item)
            return item

        target = issue(primary, "Database pool exhausted")
        match = issue(primary, "No database connections available")
        irrelevant = issue(primary, "Invalid postal code")
        undone = issue(primary, "Database pool exhausted")
        elsewhere = issue(other, "Database pool exhausted")
        outside = issue(external, "Database pool exhausted")
        await db.flush()
        for item in (target, match, irrelevant, undone, elsewhere, outside):
            item.version = 2 if item is undone else 1
            item.status = "open" if item is undone else "resolved"
            db.add(
                IssueActivity(
                    issue_id=item.id,
                    workspace_id=item.workspace_id,
                    version=1,
                    action="resolve",
                    note="Release idle connections",
                    was_regression=False,
                    created_at=datetime(2020, 5, 1, tzinfo=UTC),
                )
            )
        db.add(
            IssueActivity(
                issue_id=undone.id,
                workspace_id=wid,
                version=2,
                action="undo",
                was_regression=False,
                created_at=datetime(2020, 5, 1, tzinfo=UTC),
            )
        )
        for year, n, failed in [
            (2019, 900, 9),
            (2020, 100, 1),
            (2020, 900, 99),
            (2021, 400, 4),
        ]:
            params = {
                "wid": wid,
                "sid": primary.id,
                "bucket": datetime(year, 1 if n != 900 else 12, 1, tzinfo=UTC),
                **dict.fromkeys(COUNTERS, 0),
            }
            params.update(events=n, requests=n, failures=failed, le_500=n // 2)
            await db.execute(
                text(f"""INSERT INTO metrics_day(workspace_id,service_id,bucket,{",".join(COUNTERS)})
                VALUES (:wid,:sid,:bucket,{",".join(":" + key for key in COUNTERS)})"""),
                params,
            )
        await db.execute(
            text("""INSERT INTO issue_history VALUES
            (:wid,:iid,'2020-01-01',15,'{}'),(:wid,:iid,'2020-12-31',3,'{}'),(:wid,:iid,'2021-01-01',11,'{}')"""),
            {"wid": wid, "iid": match.id},
        )

    def provider(request):
        content = json.loads(request.content)["input"]
        assert "Release idle" not in content
        xy = (
            [1, 0]
            if content == target.title
            else [4, 1]
            if content == match.title
            else [0, 1]
        )
        return Response(200, json={"data": [{"embedding": xy + [0] * 1534}]})

    async with AsyncClient(transport=MockTransport(provider)) as client:
        while await index_once(factory, client):
            pass
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test/api/v1/"
    ) as client:
        path = f"issues/{target.id}/related-fixes"
        assert (await client.get(path)).status_code == 401
        client.headers["Authorization"] = "Bearer " + create_access_token(
            owner.id
        )
        assert (
            await client.get(f"issues/{outside.id}/related-fixes")
        ).status_code == 404
        result = (await client.get(path)).json()
        assert [i["id"] for i in result["items"]] == [str(match.id)], result
        assert result["items"][0]["note"] == "Release idle connections"
        async with factory.begin() as db:
            (await db.get(Issue, target.id)).root_cause = "Leaked connections"
        assert not (await client.get(path)).json()["ready"]
        async with AsyncClient(transport=MockTransport(provider)) as mock:
            assert await index_once(factory, mock)
        settings.ISSUE_EMBEDDING_MODEL = None
        assert not (await client.get(path)).json()["ready"]
        assert (await client.get(f"issues/{target.id}/activity")).json()[
            "items"
        ]
        response = await client.get(
            "events/reports/annual",
            params={"year": 2020, "service_id": str(primary.id)},
        )
        response.raise_for_status()
        report = response.json()
        assert (
            report["requests"] == 1000
            and report["success_percent"] == 90
            and report["latency_percent"] == 50
        ), report
        assert (
            report["issue_count"] == 1
            and report["occurrences"] == 18
            and report["issues"][0]["id"] == str(match.id)
        )
        assert (await client.get("events/reports/annual?year=2020")).json()[
            "events"
        ] == 1000
        assert (
            await client.get(
                f"events/reports/annual?year=2020&service_id={external.id}"
            )
        ).json()["events"] == 0
    print(
        "PASS scoped pgvector retrieval, invalidation, undo, fallback and raw-free annual totals"
    )


if __name__ == "__main__":
    asyncio.run(main())
