from typing import Annotated

from fastapi import Depends, Security
from fastapi.security import APIKeyHeader
from sqlalchemy.exc import InterfaceError, OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeout

from core.database import SessionDep
from core.exceptions import AppError, UnauthorizedError
from modules.telemetry.services.access_key_service import (
    PREFIX_LENGTH,
    ProducerScope,
    load_scope,
)

api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)


async def get_current_access_key(
    db: SessionDep,
    raw_key: str | None = Security(api_key_header),
) -> ProducerScope:
    if (
        not raw_key
        or not raw_key.startswith("sk_")
        or len(raw_key) <= PREFIX_LENGTH
    ):
        raise UnauthorizedError("Missing or invalid API key")
    try:
        scope = await load_scope(db, raw_key)
    except (
        OSError,
        TimeoutError,
        PoolTimeout,
        InterfaceError,
        OperationalError,
    ) as exc:
        raise AppError(
            "Cannot verify API key. Retry with the same idempotency keys.",
            503,
            "KEY_LOOKUP_UNAVAILABLE",
        ) from exc
    if scope is None:
        raise UnauthorizedError("Missing or invalid API key")
    return scope


ProducerDep = Annotated[ProducerScope, Depends(get_current_access_key)]
