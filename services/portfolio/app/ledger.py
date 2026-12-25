"""Bridges the database and the pure fiscal engine."""

import uuid
from collections import defaultdict
from datetime import date

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .fiscal.engine import (
    BuyEvent,
    DividendEvent,
    InstrumentLedger,
    OpenLot,
    OversoldError,
    SellEvent,
    build_ledger,
    lots_for_sale,
)
from .models import Buy, Dividend, Instrument, Sell


def _fmt_shares(value) -> str:
    text = f"{value:f}".rstrip("0").rstrip(".")
    return text.replace(".", ",")


def _load_events(
    db: Session, user_id: uuid.UUID, instrument_ids: set[int] | None
) -> tuple[dict[int, list[BuyEvent]], dict[int, list[SellEvent]]]:
    buys_q = select(Buy).where(Buy.user_id == user_id)
    sells_q = select(Sell).where(Sell.user_id == user_id)
    if instrument_ids is not None:
        buys_q = buys_q.where(Buy.instrument_id.in_(instrument_ids))
        sells_q = sells_q.where(Sell.instrument_id.in_(instrument_ids))

    buys: dict[int, list[BuyEvent]] = defaultdict(list)
    sells: dict[int, list[SellEvent]] = defaultdict(list)
    for b in db.scalars(buys_q):
        # ETF prices are in euros. The rate is 1, except in purchases registered when ETFs were in USD.
        price = b.price * b.fx_rate if b.instrument.kind == "ETF" else b.price
        buys[b.instrument_id].append(BuyEvent(b.id, b.instrument_id, b.trade_date, b.shares, b.total_eur, price))
    for s in db.scalars(sells_q):
        sells[s.instrument_id].append(SellEvent(s.id, s.instrument_id, s.trade_date, s.shares, s.total_eur))
    return buys, sells


def load_ledgers(
    db: Session,
    user_id: uuid.UUID,
    instrument_ids: set[int] | None = None,
    until: date | None = None,
) -> dict[int, InstrumentLedger]:
    buys, sells = _load_events(db, user_id, instrument_ids)
    ids = set(buys) | set(sells)
    return {iid: build_ledger(iid, buys[iid], sells[iid], until) for iid in ids}


def load_lots_for_sale(
    db: Session, user_id: uuid.UUID, instrument_id: int, on: date, sell_id: int | None = None
) -> list[OpenLot]:
    buys, sells = _load_events(db, user_id, {instrument_id})
    return lots_for_sale(instrument_id, buys[instrument_id], sells[instrument_id], on, sell_id)


def ensure_consistent(db: Session, user_id: uuid.UUID, instrument_id: int) -> InstrumentLedger | None:
    """Replays the instrument after a pending change; rolls back if a sale would exceed holdings."""
    db.flush()
    try:
        return load_ledgers(db, user_id, {instrument_id}).get(instrument_id)
    except OversoldError as exc:
        db.rollback()
        ticker = db.scalar(select(Instrument.ticker).where(Instrument.id == instrument_id)) or "?"
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"La operación dejaría una venta de {_fmt_shares(exc.wanted)} títulos de {ticker} el "
            f"{exc.on:%d/%m/%Y} cuando solo tendrías {_fmt_shares(exc.held)}. "
            "Revisa las fechas y los títulos de compras y ventas.",
        ) from exc


def dividend_events(dividends: list[Dividend]) -> list[DividendEvent]:
    return [
        DividendEvent(
            d.id,
            d.instrument_id,
            d.pay_date,
            d.gross_eur,
            d.net_eur,
            d.withholding_origin_eur,
            d.withholding_dest_eur,
            d.instrument.treaty_rate,
        )
        for d in dividends
    ]
