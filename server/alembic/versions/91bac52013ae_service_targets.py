"""Optional per-service compliance targets."""

import sqlalchemy as sa

from alembic import op

revision = "91bac52013ae"
down_revision = "7ac31e5129b6"


def upgrade():
    for name in ("success_target", "latency_target"):
        op.add_column("services", sa.Column(name, sa.Numeric(6, 3)))
        op.create_check_constraint(
            name, "services", f"{name} > 0 AND {name} < 100"
        )


def downgrade():
    for name in ("success_target", "latency_target"):
        op.drop_column("services", name)
