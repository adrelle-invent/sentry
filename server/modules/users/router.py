from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool

from core.database import SessionDep, TxSessionDep
from core.security import get_password_hash
from modules.telemetry.dashboard import (
    dashboard_workspace_id,
    require_dashboard_workspace,
)
from modules.users.enums import UserRole
from modules.users.models import User

users_router = APIRouter(prefix="/users")


class UserCreate(BaseModel):
    workspace_id: UUID
    email: EmailStr
    password: str = Field(..., min_length=6, max_length=128)
    first_name: str = Field(..., min_length=1, max_length=100)
    last_name: str = Field(..., min_length=1, max_length=100)
    avatar_url: str = Field(default="", max_length=512)
    role: UserRole = UserRole.member
    is_active: bool = True


class UserUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    email: EmailStr | None = None
    first_name: str | None = Field(default=None, min_length=1, max_length=100)
    last_name: str | None = Field(default=None, min_length=1, max_length=100)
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
async def create_user(db: TxSessionDep, body: UserCreate):
    await require_dashboard_workspace(db, body.workspace_id)
    user = User(
        workspace_id=body.workspace_id,
        email=body.email,
        password=await run_in_threadpool(get_password_hash, body.password),
        first_name=body.first_name,
        last_name=body.last_name,
        avatar_url=body.avatar_url,
        role=body.role,
        is_active=body.is_active,
    )
    db.add(user)
    return await save_user(db, user)


@users_router.patch("/{user_id}", response_model=UserResponse)
async def update_user(db: TxSessionDep, user_id: UUID, body: UserUpdate):
    res = await db.execute(
        select(User).where(
            User.id == user_id, User.workspace_id == dashboard_workspace_id()
        )
    )
    user = res.scalar_one_or_none()
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )
    for field, value in body.model_dump(exclude_unset=True).items():
        if value is None:
            raise HTTPException(422, f"{field} cannot be null")
        if field == "email" and value != user.email:
            user.email_verified_at = None
        setattr(user, field, value)
    return await save_user(db, user)


@users_router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user(db: TxSessionDep, user_id: UUID):
    res = await db.execute(
        select(User).where(
            User.id == user_id, User.workspace_id == dashboard_workspace_id()
        )
    )
    user = res.scalar_one_or_none()
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )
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
