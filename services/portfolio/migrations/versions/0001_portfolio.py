"""instruments, buys, sells, dividends

Revision ID: 0001
Revises:
Create Date: 2026-12-20
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

SHARES = sa.Numeric(20, 8)
RATE = sa.Numeric(20, 8)
MONEY = sa.Numeric(14, 2)


def _common() -> list[sa.Column]:
    return [
        sa.Column("id", sa.BigInteger, sa.Identity(), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), nullable=False, index=True),
        sa.Column(
            "instrument_id",
            sa.BigInteger,
            sa.ForeignKey("instruments.id", ondelete="RESTRICT"),
            nullable=False,
            index=True,
        ),
        sa.Column("notes", sa.Text, nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    ]


def _trade(name: str) -> None:
    op.create_table(
        name,
        *_common(),
        sa.Column("trade_date", sa.Date, nullable=False),
        sa.Column("shares", SHARES, nullable=False),
        sa.Column("price", RATE, nullable=False),
        sa.Column("fx_rate", RATE, nullable=False),
        sa.Column("amount_eur", MONEY, nullable=False),
        sa.Column("total_eur", MONEY, nullable=False),
        sa.CheckConstraint("shares > 0", name=f"ck_{name}_shares"),
        sa.CheckConstraint("price >= 0", name=f"ck_{name}_price"),
        sa.CheckConstraint("fx_rate > 0", name=f"ck_{name}_fx"),
        sa.CheckConstraint("amount_eur >= 0 AND total_eur >= 0", name=f"ck_{name}_amounts"),
    )
    op.create_index(f"ix_{name}_user_date", name, ["user_id", "trade_date"])


def upgrade() -> None:
    op.create_table(
        "instruments",
        sa.Column("id", sa.BigInteger, sa.Identity(), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), nullable=False, index=True),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("ticker", sa.String(16), nullable=False),
        sa.Column("isin", sa.String(12), nullable=True),
        sa.Column("name", sa.String(120), nullable=True),
        sa.Column("country", sa.String(2), nullable=False, server_default="US"),
        sa.Column("treaty_rate", sa.Numeric(5, 4), nullable=False, server_default="0.15"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("user_id", "ticker", name="uq_instruments_user_ticker"),
        sa.CheckConstraint("kind IN ('STOCK', 'ETF')", name="ck_instruments_kind"),
        sa.CheckConstraint("treaty_rate >= 0 AND treaty_rate <= 1", name="ck_instruments_treaty"),
    )
    _trade("buys")
    _trade("sells")
    op.create_table(
        "dividends",
        *_common(),
        sa.Column("pay_date", sa.Date, nullable=False),
        sa.Column("shares", SHARES, nullable=False),
        sa.Column("gross_eur", MONEY, nullable=False),
        sa.Column("net_eur", MONEY, nullable=False),
        sa.Column("withholding_origin_eur", MONEY, nullable=False),
        sa.Column("withholding_dest_eur", MONEY, nullable=False),
        sa.CheckConstraint("shares > 0", name="ck_dividends_shares"),
        sa.CheckConstraint(
            "gross_eur >= 0 AND net_eur >= 0 AND withholding_origin_eur >= 0 AND withholding_dest_eur >= 0",
            name="ck_dividends_amounts",
        ),
    )
    op.create_index("ix_dividends_user_date", "dividends", ["user_id", "pay_date"])


def downgrade() -> None:
    op.drop_table("dividends")
    op.drop_table("sells")
    op.drop_table("buys")
    op.drop_table("instruments")
