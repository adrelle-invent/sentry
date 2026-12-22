from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from core.config import settings
from modules.telemetry.models.issue import Issue
from modules.tenancy.models import Workspace
from modules.users.models import User, UserRole
from scripts.seed import _seed_workspace
from scripts.seed_demo import seed_demo


@pytest.fixture
def db(monkeypatch):
    monkeypatch.setattr(settings, "DASHBOARD_WORKSPACE_SLUG", "ops")
    for key, value in {
        "WORKSPACE_NAME": "Operations",
        "USER_FIRST": "Sam",
        "USER_LAST": "Lee",
        "USER_EMAIL": "sam@example.org",
        "USER_PASSWORD": "local-test-password",
    }.items():
        monkeypatch.setenv("SEED_" + key, value)
    db = MagicMock(spec=AsyncSession)
    db.scalar = AsyncMock(return_value=None)
    return db


async def test_bootstrap_only_creates_workspace_and_owner(db):
    await _seed_workspace(db)
    workspace, owner = [call.args[0] for call in db.add.call_args_list]
    assert isinstance(workspace, Workspace)
    assert (workspace.name, workspace.slug) == ("Operations", "ops")
    assert isinstance(owner, User)
    assert owner.email == "sam@example.org"
    assert owner.role == UserRole.owner
    assert owner.workspace_id == workspace.id
    assert owner.email_verified_at is None
    assert owner.password != "local-test-password"


async def test_bootstrap_does_not_modify_existing_owner(db):
    db.scalar.side_effect = [Workspace(id=uuid4()), uuid4()]
    await _seed_workspace(db)
    db.add.assert_not_called()


async def test_bootstrap_requires_valid_owner(db, monkeypatch):
    db.scalar.side_effect = [Workspace(id=uuid4()), None]
    monkeypatch.setenv("SEED_USER_EMAIL", "invalid")
    with pytest.raises(ValidationError):
        await _seed_workspace(db)
    db.add.assert_not_called()


async def test_demo_rejects_production_before_bootstrap(db, monkeypatch):
    monkeypatch.setattr(settings, "APP_ENV", "production")
    with pytest.raises(RuntimeError, match="local"):
        await seed_demo(db)
    db.scalar.assert_not_awaited()


async def test_remote_demo_rerun_skips_only_demo_services(db, monkeypatch):
    monkeypatch.setattr(settings, "APP_ENV", "local")
    monkeypatch.setattr(settings, "DB_HOST", "db.example.org")
    issue = Issue(root_cause="Operator diagnosis")
    db.scalar.side_effect = [Workspace(id=uuid4()), uuid4(), issue, None]
    db.scalars.return_value = [uuid4() for _ in range(4)]
    assert await seed_demo(db) is False
    assert issue.root_cause == "Operator diagnosis"
    assert issue.category == "FH"
    assert issue.scenario and issue.business_impact and issue.recommendations
    db.add.assert_not_called()
    db.execute.assert_not_awaited()


async def test_partial_demo_does_not_overwrite_services(db, monkeypatch):
    monkeypatch.setattr(settings, "APP_ENV", "local")
    db.scalar.side_effect = [Workspace(id=uuid4()), uuid4()]
    db.scalars.return_value = [uuid4()]
    with pytest.raises(RuntimeError, match="Partial demo"):
        await seed_demo(db)
    db.add.assert_not_called()
    db.execute.assert_not_awaited()
