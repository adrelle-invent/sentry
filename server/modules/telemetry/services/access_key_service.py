import hashlib
import hmac
import secrets
from collections.abc import Iterable
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.exceptions import AppError
from modules.telemetry.enums import ServiceStatus
from modules.telemetry.models.access_key import AccessKey, access_key_services
from modules.telemetry.models.service import Service
from modules.telemetry.schemas.event import EventCreate

PREFIX_LENGTH = 8


def generate_access_key() -> tuple[str, str, str]:
    """Return the one-time secret, its lookup prefix and the stored digest."""
    full_key = f"sk_{secrets.token_urlsafe(32)}"
    return (
        full_key,
        full_key[:PREFIX_LENGTH],
        hashlib.sha256(full_key.encode()).hexdigest(),
    )


@dataclass(frozen=True)
class ProducerScope:
    workspace_id: UUID
    service_ids: frozenset[UUID]

    def require_access(self, events: Iterable[EventCreate]) -> None:
        if any(
            event.workspace_id != self.workspace_id
            or event.service_id not in self.service_ids
            for event in events
        ):
            raise AppError("Service access denied", 403, "SERVICE_FORBIDDEN")


async def load_scope(db: AsyncSession, raw_key: str) -> ProducerScope | None:
    """Read the key and its current assignments together, once per request."""
    assignments = access_key_services.c
    stmt = (
        select(AccessKey.workspace_id, AccessKey.key_hash, Service.id)
        .select_from(AccessKey)
        .outerjoin(
            access_key_services, assignments.access_key_id == AccessKey.id
        )
        .outerjoin(
            Service,
            and_(
                Service.id == assignments.service_id,
                Service.workspace_id == AccessKey.workspace_id,
                Service.status == ServiceStatus.active,
            ),
        )
        .where(
            AccessKey.key_prefix == raw_key[:PREFIX_LENGTH],
            AccessKey.is_active.is_(True),
            AccessKey.expires_at.is_(None)
            | (AccessKey.expires_at > func.now()),
        )
    )
    digest = hashlib.sha256(raw_key.encode()).hexdigest()
    workspace = None
    services = set()
    for owner, stored, service in await db.execute(stmt):
        if hmac.compare_digest(digest, stored):
            if workspace is not None and owner != workspace:
                return None
            workspace = owner
            if service is not None:
                services.add(service)
    return ProducerScope(workspace, frozenset(services)) if workspace else None
