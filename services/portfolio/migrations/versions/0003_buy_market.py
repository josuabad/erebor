"""market where an ETF was bought

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-21
"""

import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("buys", sa.Column("market", sa.String(60), nullable=True))


def downgrade() -> None:
    op.drop_column("buys", "market")
