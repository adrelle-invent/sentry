"""Bootstrap the configured dashboard workspace without generating telemetry."""

import asyncio
import os
from getpass import getpass
from uuid import uuid4

from pydantic import SecretStr
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

import models  # noqa: F401
from core.config import settings
from core.database import async_session_factory
from core.logger import get_logger
from core.security import get_password_hash
from modules.tenancy.models import Workspace
from modules.users.models import User, UserRole
from modules.users.router import UserCreate

logger = get_logger(__name__)


def required(key: str, prompt: str) -> str:
    value = os.environ.get(key)
    if value is None:
        value = input(prompt)
    if not value.strip():
        raise ValueError(f"{key} cannot be empty")
    return value.strip()


async def _seed_workspace(db: AsyncSession) -> Workspace:
    slug = settings.DASHBOARD_WORKSPACE_SLUG
    workspace = await db.scalar(
        select(Workspace).where(Workspace.slug == slug).with_for_update()
    )
    if workspace is None:
        name = required("SEED_WORKSPACE_NAME", "Workspace name: ")
        if len(name) > 100:
            raise ValueError("Workspace name exceeds 100 characters")
        workspace = Workspace(id=uuid4(), name=name, slug=slug)
        db.add(workspace)
        await db.flush()
    elif await db.scalar(
        select(User.id)
        .where(User.workspace_id == workspace.id, User.role == UserRole.owner)
        .limit(1)
    ):
        logger.info("workspace_already_has_owner", slug=slug)
        return workspace

    owner = UserCreate.model_validate(
        {
            "workspace_id": workspace.id,
            "email": required("SEED_USER_EMAIL", "Owner email: "),
            "first_name": required("SEED_USER_FIRST", "First name: "),
            "last_name": required("SEED_USER_LAST", "Last name: "),
            "password": SecretStr(
                os.environ.get("SEED_USER_PASSWORD")
                or getpass("Owner password: ")
            ),
            "role": UserRole.owner,
        }
    )
    db.add(
        User(
            **owner.model_dump(exclude={"password"}),
            password=get_password_hash(owner.password.get_secret_value()),
        )
    )
    await db.flush()
    logger.info("workspace_owner_created", slug=slug)
    return workspace


async def run_seed() -> None:
    async with async_session_factory.begin() as db:
        await _seed_workspace(db)


if __name__ == "__main__":
    asyncio.run(run_seed())
