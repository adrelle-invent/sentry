from datetime import datetime
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from common.str.slugify import slugify
from core.database import SessionDep, TxSessionDep
from modules.telemetry.dashboard import (
    dashboard_workspace_id,
    require_dashboard_workspace,
)
from modules.telemetry.enums import ServiceEnvironment, ServiceStatus
from modules.telemetry.models.access_key import AccessKey
from modules.telemetry.models.event import Event
from modules.telemetry.models.incident import Incident
from modules.telemetry.models.issue import Issue
from modules.telemetry.models.metrics import metric_totals
from modules.telemetry.models.service import Service
from modules.telemetry.services.access_key_service import generate_access_key
from modules.users.auth import require_admin

services_router = APIRouter(prefix="/services")
access_keys_router = APIRouter(prefix="/access-keys")


class Targets(BaseModel):
    success_target: Decimal | None = Field(None, gt=0, lt=100, decimal_places=3)
    latency_target: Decimal | None = Field(None, gt=0, lt=100, decimal_places=3)


class ServiceUpdate(Targets):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str | None = Field(None, min_length=1, max_length=100)
    slug: str | None = Field(None, min_length=1, max_length=36)
    environment: ServiceEnvironment | None = None
    status: ServiceStatus | None = None


class ServiceCreate(Targets):
    model_config = ConfigDict(str_strip_whitespace=True)
    workspace_id: UUID
    name: str = Field(..., min_length=1, max_length=100)
    slug: str | None = Field(default=None, max_length=36)
    environment: ServiceEnvironment = ServiceEnvironment.production
    status: ServiceStatus = ServiceStatus.active


class ServiceResponse(BaseModel):
    success_target: float | None = None
    latency_target: float | None = None
    id: UUID
    workspace_id: UUID
    name: str
    slug: str
    environment: ServiceEnvironment
    status: ServiceStatus
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class KeyAssignments(BaseModel):
    service_ids: list[UUID]


class AccessKeyCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    workspace_id: UUID
    name: str = Field(..., min_length=1, max_length=100)
    service_ids: list[UUID] = Field(default_factory=list)


class AccessKeyResponse(BaseModel):
    id: UUID
    workspace_id: UUID
    name: str
    key_prefix: str
    is_active: bool
    service_ids: list[UUID]
    created_at: datetime


class AccessKeyCreateResponse(AccessKeyResponse):
    raw_key: str


@services_router.get("", response_model=list[ServiceResponse])
async def list_services(
    db: SessionDep,
    workspace_id: UUID | None = Query(default=None),
):
    stmt = (
        select(Service)
        .where(Service.workspace_id == dashboard_workspace_id())
        .order_by(Service.created_at.desc())
    )
    if workspace_id is not None:
        stmt = stmt.where(Service.workspace_id == workspace_id)
    result = await db.execute(stmt)
    return list(result.scalars().all())


@services_router.post(
    "",
    dependencies=[Depends(require_admin)],
    status_code=status.HTTP_201_CREATED,
    response_model=ServiceResponse,
)
async def create_service(db: TxSessionDep, body: ServiceCreate):
    await require_dashboard_workspace(db, body.workspace_id)
    computed_slug = service_slug(body.slug or body.name)
    service = Service(
        workspace_id=body.workspace_id,
        name=body.name,
        slug=computed_slug,
        environment=body.environment,
        status=body.status,
        success_target=body.success_target,
        latency_target=body.latency_target,
    )
    db.add(service)
    return await save_service(db, service)


def service_slug(value: str):
    slug = slugify(value)[:36].strip("-")
    if not slug:
        raise HTTPException(422, "Enter a slug with letters or numbers")
    return slug


async def save_service(db: TxSessionDep, service: Service):
    try:
        await db.flush()
    except IntegrityError as exc:
        if getattr(exc.orig, "sqlstate", None) == "23505":
            raise HTTPException(409, "Service slug already exists") from exc
        raise
    await db.refresh(service)
    return service


async def find_service(db: SessionDep, service_id: UUID):
    service = await db.scalar(
        select(Service)
        .where(
            Service.id == service_id,
            Service.workspace_id == dashboard_workspace_id(),
        )
        .with_for_update()
    )
    if service is None:
        raise HTTPException(404, "Service not found")
    return service


@services_router.patch(
    "/{service_id}",
    dependencies=[Depends(require_admin)],
    response_model=ServiceResponse,
)
async def update_service(
    db: TxSessionDep, service_id: UUID, body: ServiceUpdate
):
    service = await find_service(db, service_id)
    for field, value in body.model_dump(exclude_unset=True).items():
        if value is None and field not in Targets.model_fields:
            raise HTTPException(422, f"{field} cannot be null")
        setattr(
            service, field, service_slug(value) if field == "slug" else value
        )
    return await save_service(db, service)


@services_router.delete(
    "/{service_id}", dependencies=[Depends(require_admin)], status_code=204
)
async def delete_service(db: TxSessionDep, service_id: UUID):
    service = await find_service(db, service_id)
    for model in (Event, Issue, Incident):
        if await db.scalar(
            select(model.id).where(model.service_id == service_id).limit(1)
        ):
            raise HTTPException(
                409,
                "This service has telemetry. Set it to inactive to preserve its history.",
            )
    if await db.scalar(
        select(metric_totals.c.service_id)
        .where(
            metric_totals.c.workspace_id == service.workspace_id,
            metric_totals.c.service_id == service_id,
            metric_totals.c.events > 0,
        )
        .limit(1)
    ):
        raise HTTPException(
            409, "This service has historical metrics. Set it to inactive."
        )
    await db.delete(service)


async def assigned_services(
    db: SessionDep, workspace_id: UUID, ids: list[UUID]
):
    if not ids:
        return []
    result = await db.scalars(
        select(Service).where(
            Service.id.in_(ids), Service.workspace_id == workspace_id
        )
    )
    services = list(result)
    if len(services) != len(set(ids)):
        raise HTTPException(422, "Choose services from this workspace")
    return services


@access_keys_router.get("", response_model=list[AccessKeyResponse])
async def list_access_keys(
    db: SessionDep,
    workspace_id: UUID | None = Query(default=None),
):
    stmt = (
        select(AccessKey)
        .where(AccessKey.workspace_id == dashboard_workspace_id())
        .options(selectinload(AccessKey.services))
        .order_by(AccessKey.created_at.desc())
    )
    if workspace_id is not None:
        stmt = stmt.where(AccessKey.workspace_id == workspace_id)
    result = await db.execute(stmt)
    keys = result.scalars().all()
    return [
        AccessKeyResponse(
            id=k.id,
            workspace_id=k.workspace_id,
            name=k.name,
            key_prefix=k.key_prefix,
            is_active=k.is_active,
            service_ids=[s.id for s in k.services],
            created_at=k.created_at,
        )
        for k in keys
    ]


@access_keys_router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=AccessKeyCreateResponse,
)
async def create_access_key(db: TxSessionDep, body: AccessKeyCreate):
    full_key, prefix, key_hash = generate_access_key()
    await require_dashboard_workspace(db, body.workspace_id)
    services = await assigned_services(db, body.workspace_id, body.service_ids)

    access_key = AccessKey(
        workspace_id=body.workspace_id,
        name=body.name,
        key_prefix=prefix,
        key_hash=key_hash,
        is_active=True,
        services=services,
    )
    db.add(access_key)
    await db.flush()
    await db.refresh(access_key)
    return AccessKeyCreateResponse(
        id=access_key.id,
        workspace_id=access_key.workspace_id,
        name=access_key.name,
        key_prefix=access_key.key_prefix,
        is_active=access_key.is_active,
        service_ids=[s.id for s in services],
        created_at=access_key.created_at,
        raw_key=full_key,
    )


@access_keys_router.delete("/{key_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_access_key(db: TxSessionDep, key_id: UUID):
    res = await db.execute(
        select(AccessKey).where(
            AccessKey.id == key_id,
            AccessKey.workspace_id == dashboard_workspace_id(),
        )
    )
    access_key = res.scalar_one_or_none()
    if access_key is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Access key not found",
        )
    await db.delete(access_key)


@access_keys_router.patch("/{key_id}", response_model=AccessKeyResponse)
async def update_key_services(
    db: TxSessionDep, key_id: UUID, body: KeyAssignments
):
    key = await db.scalar(
        select(AccessKey)
        .where(
            AccessKey.id == key_id,
            AccessKey.workspace_id == dashboard_workspace_id(),
        )
        .options(selectinload(AccessKey.services))
    )
    if key is None:
        raise HTTPException(404, "Access key not found")
    key.services = await assigned_services(
        db, key.workspace_id, body.service_ids
    )
    await db.flush()
    return AccessKeyResponse(
        id=key.id,
        workspace_id=key.workspace_id,
        name=key.name,
        key_prefix=key.key_prefix,
        is_active=key.is_active,
        service_ids=[s.id for s in key.services],
        created_at=key.created_at,
    )
