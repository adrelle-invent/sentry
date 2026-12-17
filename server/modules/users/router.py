from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    SecretStr,
    StringConstraints,
)
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool

from core.database import SessionDep, TxSessionDep
from core.security import get_password_hash
from modules.telemetry.dashboard import (
    dashboard_workspace_id,
    require_dashboard_workspace,
)
from modules.users.auth import log_verification, require_admin
from modules.users.enums import UserRole
from modules.users.models import User

Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
]
Admin = Annotated[User, Depends(require_admin)]
users_router = APIRouter(prefix="/users")


class UserCreate(BaseModel):
    workspace_id: UUID
    email: EmailStr
    password: SecretStr = Field(..., min_length=12, max_length=128)
    first_name: Name
    last_name: Name
    avatar_url: str = Field(default="", max_length=512)
    role: UserRole = UserRole.member
    is_active: bool = True


class UserUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: SecretStr | None = Field(None, min_length=12, max_length=128)
    email: EmailStr | None = None
    first_name: Name | None = None
    last_name: Name | None = None
    role: UserRole | None = None
    is_active: bool | None = None


class UserResponse(BaseModel):
    id: UUID
    workspace_id: UUID
    email: str
    first_name: str
    last_name: str
    avatar_url: str
    role: UserRole
    is_active: bool
    email_verified_at: datetime | None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


@users_router.get("", response_model=list[UserResponse])
async def list_users(
    db: SessionDep,
    workspace_id: UUID | None = Query(default=None),
):
    stmt = (
        select(User)
        .where(User.workspace_id == dashboard_workspace_id())
        .order_by(User.created_at.desc())
    )
    if workspace_id is not None:
        stmt = stmt.where(User.workspace_id == workspace_id)
    result = await db.execute(stmt)
    return list(result.scalars().all())


@users_router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=UserResponse,
)
async def create_user(db: TxSessionDep, body: UserCreate, actor: Admin):
    if actor.role != UserRole.owner and body.role != UserRole.member:
        raise HTTPException(403, "Only owners can grant elevated roles")
    await require_dashboard_workspace(db, body.workspace_id)
    user = User(
        workspace_id=body.workspace_id,
        email=body.email,
        password=await run_in_threadpool(
            get_password_hash, body.password.get_secret_value()
        ),
        first_name=body.first_name,
        last_name=body.last_name,
        avatar_url=body.avatar_url,
        role=body.role,
        is_active=body.is_active,
    )
    db.add(user)
    await save_user(db, user)
    if user.is_active:
        log_verification(user)
    return user


@users_router.patch("/{user_id}", response_model=UserResponse)
async def update_user(
    db: TxSessionDep, user_id: UUID, body: UserUpdate, actor: Admin
):
    res = await db.execute(
        select(User)
        .where(
            User.id == user_id, User.workspace_id == dashboard_workspace_id()
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    user = res.scalar_one_or_none()
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )
    if actor.role != UserRole.owner and (
        user.role != UserRole.member or body.role not in (None, UserRole.member)
    ):
        raise HTTPException(403, "Only owners can manage privileged accounts")
    if user.id == actor.id and (
        body.is_active is False or body.role not in (None, user.role)
    ):
        raise HTTPException(409, "Cannot deactivate or change your own role")
    changed = False
    for field, value in body.model_dump(exclude_unset=True).items():
        if value is None:
            raise HTTPException(422, f"{field} cannot be null")
        if field == "password":
            value = await run_in_threadpool(
                get_password_hash, value.get_secret_value()
            )
        if field in (
            "password",
            "email",
            "role",
            "is_active",
        ) and value != getattr(user, field):
            changed = True
        if field == "email" and value != user.email:
            user.email_verified_at = None
        setattr(user, field, value)
    if changed:
        user.session_version += 1
    await save_user(db, user)
    if changed and user.is_active and not user.email_verified_at:
        log_verification(user)
    return user


@users_router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user(db: TxSessionDep, user_id: UUID, actor: Admin):
    res = await db.execute(
        select(User)
        .where(
            User.id == user_id, User.workspace_id == dashboard_workspace_id()
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    user = res.scalar_one_or_none()
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )
    if user.id == actor.id:
        raise HTTPException(409, "Cannot delete your own account")
    if actor.role != UserRole.owner and user.role != UserRole.member:
        raise HTTPException(403, "Only owners can manage privileged accounts")
    await db.delete(user)


async def save_user(db: TxSessionDep, user: User):
    try:
        await db.flush()
    except IntegrityError as exc:
        if getattr(exc.orig, "sqlstate", None) == "23505":
            raise HTTPException(
                409, "User with this email already exists"
            ) from exc
        raise
    await db.refresh(user)
    return user
