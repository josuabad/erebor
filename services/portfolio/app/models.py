import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import BigInteger, Date, DateTime, ForeignKey, Identity, Numeric, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base

Shares = Numeric(20, 8)
Rate = Numeric(20, 8)
Money = Numeric(14, 2)


class Instrument(Base):
    __tablename__ = "instruments"
    __table_args__ = (UniqueConstraint("user_id", "ticker", name="uq_instruments_user_ticker"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), index=True)
    kind: Mapped[str] = mapped_column(String(8))  # STOCK | ETF
    ticker: Mapped[str] = mapped_column(String(16))
    isin: Mapped[str | None] = mapped_column(String(12), nullable=True)
    name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    country: Mapped[str] = mapped_column(String(2), default="US")
    treaty_rate: Mapped[Decimal] = mapped_column(Numeric(5, 4), default=Decimal("0.15"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class _Operation:
    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), index=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class Buy(_Operation, Base):
    __tablename__ = "buys"

    instrument_id: Mapped[int] = mapped_column(ForeignKey("instruments.id", ondelete="RESTRICT"), index=True)
    trade_date: Mapped[date] = mapped_column(Date)
    order_number: Mapped[str | None] = mapped_column(String(64), nullable=True)
    shares: Mapped[Decimal] = mapped_column(Shares)
    market: Mapped[str | None] = mapped_column(String(60), nullable=True)  # ETFs only
    price: Mapped[Decimal] = mapped_column(Rate)  # per share: USD for stocks, EUR for ETFs
    fx_rate: Mapped[Decimal] = mapped_column(Rate)  # EUR per 1 USD; 1 for ETFs
    amount_eur: Mapped[Decimal] = mapped_column(Money)  # before commissions
    total_eur: Mapped[Decimal] = mapped_column(Money)  # commissions included

    instrument: Mapped[Instrument] = relationship(lazy="joined")

    @property
    def fees_eur(self) -> Decimal:
        return self.total_eur - self.amount_eur


class Sell(_Operation, Base):
    __tablename__ = "sells"

    instrument_id: Mapped[int] = mapped_column(ForeignKey("instruments.id", ondelete="RESTRICT"), index=True)
    trade_date: Mapped[date] = mapped_column(Date)
    order_number: Mapped[str | None] = mapped_column(String(64), nullable=True)
    shares: Mapped[Decimal] = mapped_column(Shares)
    price: Mapped[Decimal] = mapped_column(Rate)
    fx_rate: Mapped[Decimal] = mapped_column(Rate)
    amount_eur: Mapped[Decimal] = mapped_column(Money)  # gross, before commissions
    total_eur: Mapped[Decimal] = mapped_column(Money)  # net received, commissions deducted

    instrument: Mapped[Instrument] = relationship(lazy="joined")

    @property
    def fees_eur(self) -> Decimal:
        return self.amount_eur - self.total_eur


class Dividend(_Operation, Base):
    __tablename__ = "dividends"

    instrument_id: Mapped[int] = mapped_column(ForeignKey("instruments.id", ondelete="RESTRICT"), index=True)
    pay_date: Mapped[date] = mapped_column(Date)
    shares: Mapped[Decimal] = mapped_column(Shares)
    gross_eur: Mapped[Decimal] = mapped_column(Money)
    net_eur: Mapped[Decimal] = mapped_column(Money)
    withholding_origin_eur: Mapped[Decimal] = mapped_column(Money)
    withholding_dest_eur: Mapped[Decimal] = mapped_column(Money)

    instrument: Mapped[Instrument] = relationship(lazy="joined")
