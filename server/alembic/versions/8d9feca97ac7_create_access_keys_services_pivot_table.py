"""create access_keys services pivot table

Revision ID: 8d9feca97ac7
Revises: 89436ecd1439
Create Date: 2026-12-07 08:39:56.212638

"""

from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = "8d9feca97ac7"
down_revision: str | Sequence[str] | None = "89436ecd1439"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


# The parent revision already owns both the pivot table and the column drop.
# Keep the revision identifier for databases stamped at this historical head.
def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
