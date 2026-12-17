from datetime import UTC, datetime, timedelta
from typing import Annotated
from uuid import UUID

import jwt
from fastapi import APIRouter, Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pwdlib.exceptions import UnknownHashError
from pydantic import BaseModel, EmailStr, SecretStr
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from core.config import settings
from core.database import SessionDep, TxSessionDep
from core.exceptions import AppError, UnauthorizedError
from core.logger import get_logger
from core.rate_limiter import limiter
from core.security import create_access_token, decode_token, verify_password
from modules.telemetry.dashboard import dashboard_workspace_id
from modules.users.enums import UserRole
from modules.users.models import User

logger = get_logger(__name__)

auth_router = APIRouter(prefix="/auth")
bearer = HTTPBearer(auto_error=False)


class Login(BaseModel):
    email: EmailStr
    password: SecretStr


@auth_router.post("/login")
@limiter.limit("10/minute")
async def login(request: Request, db: SessionDep, body: Login):
    user = await db.scalar(
        select(User).where(
            User.workspace_id == dashboard_workspace_id(),
            User.email == body.email,
            User.is_active.is_(True),
        )
    )
    if user is None:
        raise UnauthorizedError("Invalid email or password")
    try:
        valid, _ = await run_in_threadpool(
            verify_password, body.password.get_secret_value(), user.password
        )
    except UnknownHashError:
        # Legacy seed hashes have to be replaced by an operator.
        valid = False
    if not valid:
        raise UnauthorizedError("Invalid email or password")
    if user.email_verified_at is None:
        log_verification(user)
        raise AppError(
            "Verify your email first. A fresh link was written to the API log.",
            403,
            "EMAIL_UNVERIFIED",
        )
    return {
        "access_token": create_access_token(
            user.id, version=user.session_version
        ),
        "token_type": "bearer",
    }


async def current_user(
    db: TxSessionDep,
    credentials: Annotated[
        HTTPAuthorizationCredentials | None, Depends(bearer)
    ],
) -> User:
    claims = decode_token(credentials.credentials) if credentials else None
    if not claims or claims.get("type") != "access" or not claims.get("exp"):
        raise UnauthorizedError("Sign in to manage this workspace")
    try:
        user_id = UUID(str(claims.get("sub")))
    except ValueError as exc:
        raise UnauthorizedError() from exc
    user = await db.scalar(
        select(User).where(
            User.id == user_id,
            User.session_version == claims.get("version"),
            User.email_verified_at.is_not(None),
            User.workspace_id == dashboard_workspace_id(),
            User.is_active.is_(True),
        )
    )
    if user is None:
        raise UnauthorizedError()
    return user


def can_manage(user: User) -> bool:
    return user.role in (UserRole.admin, UserRole.owner)


async def require_admin(user: Annotated[User, Depends(current_user)]) -> User:
    if not can_manage(user):
        raise AppError(
            "Workspace administrator required", 403, "ADMIN_REQUIRED"
        )
    return user


def log_verification(user: User):
    token = jwt.encode(
        {
            "type": "verify_email",
            "sub": str(user.id),
            "version": user.session_version,
            "exp": datetime.now(UTC) + timedelta(minutes=30),
        },
        settings.APP_KEY.get_secret_value(),
        algorithm=settings.JWT_ALGORITHM,
    )
    logger.info(
        "email_verification",
        user_id=str(user.id),
        link=f"{settings.FRONTEND_URL.rstrip('/')}/verify-email#token={token}",
    )


class Verification(BaseModel):
    token: SecretStr


@auth_router.post("/verify-email")
@limiter.limit("10/minute")
async def verify_email(request: Request, db: TxSessionDep, body: Verification):
    claims = decode_token(body.token.get_secret_value())
    invalid = AppError(
        "Invalid or expired verification link. Sign in to request another.",
        400,
        "INVALID_VERIFICATION",
    )
    if (
        not claims
        or claims.get("type") != "verify_email"
        or not claims.get("exp")
    ):
        raise invalid
    user = await db.scalar(
        select(User)
        .where(
            User.workspace_id == dashboard_workspace_id(),
            User.id == UUID(claims["sub"]),
            User.session_version == claims["version"],
            User.is_active.is_(True),
            User.email_verified_at.is_(None),
        )
        .with_for_update()
    )
    if not user:
        raise invalid
    user.email_verified_at = datetime.now(UTC)
    return {"verified": True}


@auth_router.get("/me")
async def me(user: Annotated[User, Depends(current_user)]):
    return {
        "id": user.id,
        "email": user.email,
        "role": user.role,
        "workspace_id": user.workspace_id,
    }
