"""Replay console authentication in the disposable pipeline workspace."""

import asyncio
import os
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from core.config import settings
from core.database import async_session_factory as factory
from core.security import create_access_token
from main import app
from modules.users.enums import UserRole
from modules.users.models import User


async def main():
    if (
        os.getenv("ISOLATED_PIPELINE_TEST") != "1"
        or settings.DB_HOST != "127.0.0.1"
    ):
        raise RuntimeError("Use infra/test-workers.sh")
    app.state.limiter.enabled = False
    async with factory.begin() as db:
        owner = await db.scalar(
            select(User).where(User.email == "owner@example.org")
        )
        owner.role = UserRole.owner
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test/api/v1/"
    ) as client:

        def bearer(token):
            return {"Authorization": "Bearer " + token}

        root = bearer(create_access_token(owner.id))
        assert (
            await client.get(
                "auth/me",
                headers=bearer(
                    create_access_token(owner.id, timedelta(minutes=-1))
                ),
            )
        ).status_code == 401
        assert (
            await client.delete(f"users/{owner.id}", headers=root)
        ).status_code == 409
        credentials = {"email": "new@example.org", "password": uuid4().hex}
        form = dict(
            credentials,
            workspace_id=str(owner.workspace_id),
            first_name="Example",
            last_name="Member",
        )
        with patch("modules.users.auth.logger") as logger:
            created = await client.post("users", json=form, headers=root)
            assert created.status_code == 201, created.text
            uid = created.json()["id"]
            assert (
                await client.post("auth/login", json=credentials)
            ).status_code == 403
            assert logger.info.call_count == 2
            token = logger.info.call_args.kwargs["link"].split("#token=")[1]
        assert (
            await client.get("auth/me", headers=bearer(token))
        ).status_code == 401

        async def verify():
            return (
                await client.post("auth/verify-email", json={"token": token})
            ).status_code

        assert sorted(await asyncio.gather(verify(), verify())) == [200, 400]

        async def login():
            result = await client.post("auth/login", json=credentials)
            assert result.status_code == 200, result.text
            return bearer(result.json()["access_token"])

        member = await login()
        assert (await client.get("auth/me", headers=member)).json()[
            "role"
        ] == "member"
        assert (
            await client.get("events/stats", headers=member)
        ).status_code == 200
        assert (await client.get("users", headers=member)).status_code == 403
        assert (
            await client.patch(
                f"users/{uid}", headers=root, json={"role": "admin"}
            )
        ).is_success
        assert (await client.get("auth/me", headers=member)).status_code == 401
        admin = await login()
        assert (
            await client.patch(
                f"users/{owner.id}",
                headers=admin,
                json={"password": uuid4().hex},
            )
        ).status_code == 403
        assert (
            await client.delete(f"users/{owner.id}", headers=admin)
        ).status_code == 403
        assert (
            await client.post(
                "users",
                headers=admin,
                json=dict(form, role="owner", email="other@example.org"),
            )
        ).status_code == 403
        new = uuid4().hex
        assert (
            await client.patch(
                f"users/{uid}", headers=root, json={"password": new}
            )
        ).is_success
        assert (await client.get("auth/me", headers=admin)).status_code == 401
        assert (
            await client.post("auth/login", json=credentials)
        ).status_code == 401
        credentials["password"] = new
        admin = await login()
        with patch("modules.users.auth.logger") as logger:
            assert (
                await client.patch(
                    f"users/{uid}",
                    headers=root,
                    json={"email": "changed@example.org"},
                )
            ).is_success
            assert (
                await client.get("auth/me", headers=admin)
            ).status_code == 401
            assert await verify() == 400
            token = logger.info.call_args.kwargs["link"].split("#token=")[1]
            assert await verify() == 200
    print(
        "PASS logged single-use verification, role boundaries, password resets and session revocation"
    )


if __name__ == "__main__":
    asyncio.run(main())
