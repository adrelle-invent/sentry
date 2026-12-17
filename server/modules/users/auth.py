from datetime import UTC, datetime, timedelta
from email.message import EmailMessage
from typing import Annotated
from uuid import UUID

import jwt
from fastapi import APIRouter, BackgroundTasks, Depends, Request
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pwdlib.exceptions import UnknownHashError
from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    SecretStr,
    StringConstraints,
)
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from core.config import settings
from core.database import SessionDep, TxSessionDep
from core.exceptions import AppError, UnauthorizedError
from core.logger import get_logger
from core.mail import deliver
from core.rate_limiter import limiter
from core.security import (
    create_access_token,
    decode_token,
    get_password_hash,
    verify_password,
)
from modules.telemetry.dashboard import dashboard_workspace_id
from modules.users.enums import UserRole
from modules.users.models import User
from modules.users.verification_email import verification_email

logger = get_logger(__name__)
ACCOUNT_LINK_MINUTES = 30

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
        message = "Verify your email before signing in."
        return JSONResponse(
            status_code=403,
            headers={"Cache-Control": "no-store"},
            content={
                "status_code": 403,
                "message": message,
                "errors": [{"code": "EMAIL_UNVERIFIED", "message": message}],
                "data": {
                    "resend_token": account_token(user, "resend_verification"),
                    "email": user.email,
                },
            },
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


def account_token(user: User, purpose: str) -> str:
    return jwt.encode(
        {
            "type": purpose,
            "sub": str(user.id),
            "version": user.session_version,
            "exp": datetime.now(UTC) + timedelta(minutes=ACCOUNT_LINK_MINUTES),
        },
        settings.APP_KEY.get_secret_value(),
        algorithm=settings.JWT_ALGORITHM,
    )


def log_verification(user: User):
    token = account_token(user, "verify_email")
    link = f"{settings.FRONTEND_URL.rstrip('/')}/verify-email#token={token}"
    message = verification_email(user.email, link, ACCOUNT_LINK_MINUTES)
    # Verification stays log-only, even when SMTP is enabled for other mail.
    logger.info(
        "email_verification",
        user_id=str(user.id),
        delivery="log",
        sender=str(message["From"]),
        recipient=str(message["To"]),
        subject=str(message["Subject"]),
        link=link,
        text=message.get_body(("plain",)).get_content(),
        html=message.get_body(("html",)).get_content(),
    )


class Verification(BaseModel):
    token: SecretStr


async def pending_user(
    db, token: SecretStr, purpose: str, invalid: AppError
) -> User:
    claims = decode_token(token.get_secret_value())
    if (
        not claims
        or claims.get("type") != purpose
        or not claims.get("exp")
        or not isinstance(claims.get("version"), int)
    ):
        raise invalid
    try:
        user_id = UUID(str(claims.get("sub")))
    except ValueError as exc:
        raise invalid from exc
    user = await db.scalar(
        locked_account(user_id, claims["version"]).where(
            User.email_verified_at.is_(None)
        )
    )
    if not user:
        raise invalid
    return user


@auth_router.post("/verify-email")
@limiter.limit("10/minute")
async def verify_email(request: Request, db: TxSessionDep, body: Verification):
    user = await pending_user(
        db,
        body.token,
        "verify_email",
        AppError(
            "Invalid or expired verification link. Sign in to request another.",
            400,
            "INVALID_VERIFICATION",
        ),
    )
    user.email_verified_at = datetime.now(UTC)
    return {"verified": True}


@auth_router.get("/me")
async def me(user: Annotated[User, Depends(current_user)]):
    return {
        "id": user.id,
        "email": user.email,
        "first_name": user.first_name,
        "last_name": user.last_name,
        "role": user.role,
        "workspace_id": user.workspace_id,
    }


class AccountEmail(BaseModel):
    email: EmailStr


@auth_router.post("/resend-verification", status_code=202)
@limiter.limit("3/minute")
async def resend_verification(
    request: Request, db: TxSessionDep, body: Verification
):
    user = await pending_user(
        db,
        body.token,
        "resend_verification",
        AppError(
            "Sign in again to request a verification link.",
            403,
            "RESEND_EXPIRED",
        ),
    )
    log_verification(user)
    return {"accepted": True}


class NewPassword(BaseModel):
    new_password: SecretStr = Field(min_length=12, max_length=128)


class PasswordReset(NewPassword):
    token: SecretStr


class PasswordChange(NewPassword):
    current_password: SecretStr


class Profile(BaseModel):
    model_config = ConfigDict(extra="forbid")
    first_name: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=100),
    ]
    last_name: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=100),
    ]


def send_reset(address: str, link: str):
    if settings.APP_ENV == "local":
        logger.info("password_reset", link=link)
        return
    message = EmailMessage()
    message["From"] = settings.SMTP_FROM
    message["To"] = address
    message["Subject"] = "Reset your AD. Sentry password"
    message.set_content(
        f"Open this link within 30 minutes to reset your password:\n{link}\n\nIf you did not request a reset, ignore this email."
    )
    try:
        deliver(message)
    except OSError:
        logger.error("password_reset_delivery_failed")


@auth_router.post("/forgot-password", status_code=202)
@limiter.limit("5/minute")
async def forgot_password(
    request: Request,
    db: SessionDep,
    body: AccountEmail,
    background: BackgroundTasks,
):
    if settings.APP_ENV != "local" and not (
        settings.SMTP_HOST and settings.SMTP_FROM
    ):
        raise AppError(
            "Password recovery is unavailable. Contact your administrator.",
            503,
            "RECOVERY_UNAVAILABLE",
        )
    user = await db.scalar(
        select(User).where(
            User.workspace_id == dashboard_workspace_id(),
            User.email == body.email,
            User.is_active.is_(True),
        )
    )
    if user:
        token = account_token(user, "reset_password")
        link = (
            f"{settings.FRONTEND_URL.rstrip('/')}/reset-password#token={token}"
        )
        background.add_task(send_reset, user.email, link)
    return {
        "accepted": True,
        "delivery": "log" if settings.APP_ENV == "local" else "email",
    }


async def replace_password(db, user: User, password: SecretStr):
    user.password = await run_in_threadpool(
        get_password_hash, password.get_secret_value()
    )
    user.session_version += 1
    await db.flush()


def locked_account(user_id: UUID, version: int):
    return (
        select(User)
        .where(
            User.workspace_id == dashboard_workspace_id(),
            User.id == user_id,
            User.session_version == version,
            User.is_active.is_(True),
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )


@auth_router.post("/reset-password")
@limiter.limit("10/minute")
async def reset_password(
    request: Request, db: TxSessionDep, body: PasswordReset
):
    claims = decode_token(body.token.get_secret_value())
    invalid = AppError(
        "Invalid or expired link. Request a new password reset.",
        400,
        "INVALID_RESET",
    )
    if (
        not claims
        or claims.get("type") != "reset_password"
        or not claims.get("exp")
        or not isinstance(claims.get("version"), int)
    ):
        raise invalid
    try:
        user_id = UUID(str(claims.get("sub")))
    except ValueError as exc:
        raise invalid from exc
    user = await db.scalar(locked_account(user_id, claims["version"]))
    if not user:
        raise invalid
    await replace_password(db, user, body.new_password)
    return {"changed": True}


@auth_router.post("/change-password")
@limiter.limit("10/minute")
async def change_password(
    request: Request,
    db: TxSessionDep,
    body: PasswordChange,
    actor: Annotated[User, Depends(current_user)],
):
    user = await db.scalar(locked_account(actor.id, actor.session_version))
    if not user:
        raise UnauthorizedError()
    valid, _ = await run_in_threadpool(
        verify_password, body.current_password.get_secret_value(), user.password
    )
    if not valid:
        raise AppError(
            "Current password is incorrect.", 400, "INCORRECT_PASSWORD"
        )
    if body.current_password == body.new_password:
        raise AppError("Choose a different new password.")
    await replace_password(db, user, body.new_password)
    return {"changed": True}


@auth_router.patch("/me")
async def update_profile(
    db: TxSessionDep,
    body: Profile,
    user: Annotated[User, Depends(current_user)],
):
    user.first_name = body.first_name
    user.last_name = body.last_name
    await db.flush()
    return await me(user)
