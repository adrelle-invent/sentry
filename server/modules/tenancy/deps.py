from datetime import UTC, datetime
from uuid import UUID

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from core.security import decode_token
from modules.telemetry.models.access_key import AccessKey


def _extract_prefix(raw_key: str) -> str:
    # Adjust to match how you format keys, e.g. "wk_live_abc12345_..." -> first 16 chars
    return raw_key[:16]


def _verify_key_hash(raw_key: str, stored_hash: str) -> bool:
    decode_token()
    # Replace with your actual verification (e.g., hmac.compare_digest on SHA-256/HMAC, or passlib/pwdlib/argon2)
    ...


async def get_current_access_key(
    x_api_key: str = Header(..., alias="X-API-Key"),
    session: AsyncSession = Depends(get_db),
) -> AccessKey:
    now = datetime.now(UTC)
    prefix = _extract_prefix(x_api_key)

    stmt = select(AccessKey).where(
        AccessKey.key_prefix == prefix,
        AccessKey.is_active.is_(True),
        (AccessKey.expires_at.is_(None)) | (AccessKey.expires_at > now),
    )
    result = await session.execute(stmt)
    candidates = result.scalars().all()

    matched = next(
        (key for key in candidates if _verify_key_hash(x_api_key, key.key_hash)),
        None,
    )
    if matched is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid, inactive, or expired access key",
        )

    return matched


async def get_current_workspace_id(
    access_key: AccessKey = Depends(get_current_access_key),
) -> UUID:
    return access_key.workspace_id