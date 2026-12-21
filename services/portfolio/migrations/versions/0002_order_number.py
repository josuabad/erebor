"""order number of buys and sells

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-21
"""

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Not unique: brokers fill one order in several executions, each registered on its own.
    for table in ("buys", "sells"):
        op.add_column(table, sa.Column("order_number", sa.String(64), nullable=True))


def downgrade() -> None:
    for table in ("buys", "sells"):
        op.drop_column(table, "order_number")
