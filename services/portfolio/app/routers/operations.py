"""CRUD for instruments, buys, sells and dividends. Every query is scoped to the caller."""

from datetime import date

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import exists, extract, select
from sqlalchemy.orm import Session

from ..deps import DB, User
from ..fiscal.engine import money, takes_whole_lots
from ..fiscal.reference import treaty_rate_for
from ..ledger import ensure_consistent, load_ledgers, load_lots_for_sale
from ..models import Buy, Dividend, Instrument, Sell
from ..schemas import (
    BuyIn,
    BuyOut,
    DividendIn,
    DividendOut,
    InstrumentOut,
    InstrumentUpdate,
    NewBuyIn,
    SellIn,
    SellOut,
)

router = APIRouter(prefix="/api/portfolio")


# --------------------------------------------------------------------------- helpers


def _owned(db: Session, model, obj_id: int, user: User):
    obj = db.get(model, obj_id)
    if obj is None or obj.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No existe esa operación o no es tuya.")
    return obj


def _instrument(db: Session, instrument_id: int, user: User) -> Instrument:
    inst = db.get(Instrument, instrument_id)
    if inst is None or inst.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Ese activo no existe en tu cartera.")
    return inst


def _upsert_instrument(db: Session, user: User, body: BuyIn, rename: bool = True) -> Instrument:
    inst = db.scalar(select(Instrument).where(Instrument.user_id == user.id, Instrument.ticker == body.ticker))
    if inst is None:
        country = body.isin[:2] if body.isin else "US"
        inst = Instrument(
            user_id=user.id,
            kind=body.kind,
            ticker=body.ticker,
            isin=body.isin,
            name=body.name,
            country=country,
            treaty_rate=treaty_rate_for(country),
        )
        db.add(inst)
        db.flush()
        return inst
    if inst.kind != body.kind:
        label = "una acción" if inst.kind == "STOCK" else "un ETF"
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"{body.ticker} ya está registrado como {label}. Usa ese mismo tipo."
        )
    if body.isin and inst.isin and body.isin != inst.isin:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"{body.ticker} ya tiene el ISIN {inst.isin}. Si es otro activo, usa un ticker symbol distinto.",
        )
    if body.isin and not inst.isin:
        inst.isin = body.isin
    if body.name and (rename or not inst.name):
        inst.name = body.name
    return inst


def _drop_if_orphan(db: Session, instrument_id: int) -> None:
    used = db.scalar(
        select(
            exists().where(Buy.instrument_id == instrument_id)
            | exists().where(Sell.instrument_id == instrument_id)
            | exists().where(Dividend.instrument_id == instrument_id)
        )
    )
    if not used:
        inst = db.get(Instrument, instrument_id)
        if inst is not None:
            db.delete(inst)


def _year_filter(query, column, year: int | None):
    return query.where(extract("year", column) == year) if year else query


# --------------------------------------------------------------------------- instruments


@router.get("/instruments", response_model=list[InstrumentOut])
def list_instruments(user: User, db: DB) -> list[Instrument]:
    return list(db.scalars(select(Instrument).where(Instrument.user_id == user.id).order_by(Instrument.ticker)))


@router.patch("/instruments/{instrument_id}", response_model=InstrumentOut)
def update_instrument(instrument_id: int, body: InstrumentUpdate, user: User, db: DB) -> Instrument:
    inst = _instrument(db, instrument_id, user)
    data = body.model_dump(exclude_unset=True)
    if inst.kind == "ETF" and "isin" in data and not data["isin"]:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Un ETF debe conservar su ISIN.")
    if "country" in data and data["country"]:
        data["country"] = data["country"].upper()
        if "treaty_rate" not in data:
            data["treaty_rate"] = treaty_rate_for(data["country"])
    for key, value in data.items():
        if key == "name" and value is not None:
            value = value.strip() or None
        if value is not None or key in ("name", "isin"):
            setattr(inst, key, value)
    db.commit()
    return inst


# --------------------------------------------------------------------------- buys


@router.get("/buys", response_model=list[BuyOut])
def list_buys(user: User, db: DB, year: int | None = Query(default=None, ge=1990, le=2200)) -> list[Buy]:
    q = select(Buy).where(Buy.user_id == user.id).order_by(Buy.trade_date.desc(), Buy.id.desc())
    return list(db.scalars(_year_filter(q, Buy.trade_date, year)))


@router.get("/buys/{buy_id}", response_model=BuyOut)
def get_buy(buy_id: int, user: User, db: DB) -> Buy:
    return _owned(db, Buy, buy_id, user)


def _apply_buy(buy: Buy, body: BuyIn, inst: Instrument) -> None:
    buy.instrument = inst
    buy.market = (body.market or "").strip() or None
    buy.trade_date = body.trade_date
    buy.shares = body.shares
    buy.price = body.price
    buy.fx_rate = body.fx_rate
    buy.amount_eur = body.amount_eur
    buy.total_eur = body.total_eur
    buy.order_number = (body.order_number or "").strip() or None
    buy.notes = (body.notes or "").strip() or None


@router.post("/buys", response_model=BuyOut, status_code=status.HTTP_201_CREATED)
def create_buy(body: NewBuyIn, user: User, db: DB) -> Buy:
    inst = _upsert_instrument(db, user, body)
    buy = Buy(user_id=user.id)
    _apply_buy(buy, body, inst)
    db.add(buy)
    ensure_consistent(db, user.id, inst.id)
    db.commit()
    return buy


@router.put("/buys/{buy_id}", response_model=BuyOut)
def update_buy(buy_id: int, body: NewBuyIn, user: User, db: DB) -> Buy:
    buy = _owned(db, Buy, buy_id, user)
    old_instrument = buy.instrument_id
    inst = _upsert_instrument(db, user, body)
    _apply_buy(buy, body, inst)
    ensure_consistent(db, user.id, inst.id)
    if old_instrument != inst.id:
        ensure_consistent(db, user.id, old_instrument)
        _drop_if_orphan(db, old_instrument)
    db.commit()
    return buy


@router.delete("/buys/{buy_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_buy(buy_id: int, user: User, db: DB) -> None:
    buy = _owned(db, Buy, buy_id, user)
    instrument_id = buy.instrument_id
    db.delete(buy)
    ensure_consistent(db, user.id, instrument_id)
    _drop_if_orphan(db, instrument_id)
    db.commit()


# --------------------------------------------------------------------------- sells


def _with_result(sells: list[Sell], db: Session, user: User) -> list[SellOut]:
    ledgers = load_ledgers(db, user.id, {s.instrument_id for s in sells}) if sells else {}
    results = {sale.sell_id: sale for ledger in ledgers.values() for sale in ledger.sales}
    out = []
    for sell in sells:
        item = SellOut.model_validate(sell)
        sale = results.get(sell.id)
        if sale is not None:
            item.cost_eur = money(sale.cost_eur)
            item.gain_eur = money(sale.gain_eur)
            item.computable_eur = money(sale.computable_eur)
        out.append(item)
    return out


@router.get("/sells", response_model=list[SellOut])
def list_sells(user: User, db: DB, year: int | None = Query(default=None, ge=1990, le=2200)) -> list[SellOut]:
    q = select(Sell).where(Sell.user_id == user.id).order_by(Sell.trade_date.desc(), Sell.id.desc())
    return _with_result(list(db.scalars(_year_filter(q, Sell.trade_date, year))), db, user)


@router.get("/sells/{sell_id}", response_model=SellOut)
def get_sell(sell_id: int, user: User, db: DB) -> SellOut:
    return _with_result([_owned(db, Sell, sell_id, user)], db, user)[0]


@router.get("/instruments/{instrument_id}/lots")
def lots_to_sell(
    instrument_id: int,
    user: User,
    db: DB,
    on: date = Query(default_factory=date.today),
    sell: int | None = Query(default=None),
) -> dict:
    """Purchases a sale on a day can use, oldest first. `sell` is the sale being edited."""
    inst = _instrument(db, instrument_id, user)
    if sell is not None:
        _owned(db, Sell, sell, user)
    lots = load_lots_for_sale(db, user.id, inst.id, on, sell)
    buys = {b.id: b for b in db.scalars(select(Buy).where(Buy.id.in_([lot.buy_id for lot in lots])))}
    return {
        "instrument_id": inst.id,
        "on": on.isoformat(),
        "lots": [
            {
                "buy_id": lot.buy_id,
                "date": lot.date.isoformat(),
                "shares": f"{lot.shares:f}",
                "bought_shares": f"{buys[lot.buy_id].shares:f}",
                "price": f"{lot.price:f}",
                "cost_eur": f"{lot.cost_eur:f}",
                "order_number": buys[lot.buy_id].order_number,
            }
            for lot in lots
        ],
    }


def _sells_whole_lots(db: Session, sell: Sell) -> bool:
    lots = load_lots_for_sale(db, sell.user_id, sell.instrument_id, sell.trade_date, sell.id)
    return takes_whole_lots(lots, sell.shares)


def _require_whole_lots(db: Session, sell: Sell) -> None:
    """Sales typed in the app. The import does not check it: older exports have partial sales."""
    if not _sells_whole_lots(db, sell):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Solo se pueden vender compras enteras, de la más antigua a la más reciente. "
            "Revisa las compras marcadas y la fecha.",
        )


def _apply_sell(sell: Sell, body: SellIn) -> None:
    sell.instrument_id = body.instrument_id
    sell.trade_date = body.trade_date
    sell.shares = body.shares
    sell.price = body.price
    sell.fx_rate = body.fx_rate
    sell.amount_eur = body.amount_eur
    sell.total_eur = body.total_eur
    sell.order_number = (body.order_number or "").strip() or None
    sell.notes = (body.notes or "").strip() or None


@router.post("/sells", response_model=SellOut, status_code=status.HTTP_201_CREATED)
def create_sell(body: SellIn, user: User, db: DB) -> SellOut:
    _instrument(db, body.instrument_id, user)
    sell = Sell(user_id=user.id)
    _apply_sell(sell, body)
    db.add(sell)
    ensure_consistent(db, user.id, body.instrument_id)
    _require_whole_lots(db, sell)
    db.commit()
    db.refresh(sell)
    return _with_result([sell], db, user)[0]


@router.put("/sells/{sell_id}", response_model=SellOut)
def update_sell(sell_id: int, body: SellIn, user: User, db: DB) -> SellOut:
    sell = _owned(db, Sell, sell_id, user)
    _instrument(db, body.instrument_id, user)
    old_instrument = sell.instrument_id
    same_shares = (sell.instrument_id, sell.shares) == (body.instrument_id, body.shares)
    # A partial sale registered before this rule can still have its other data corrected.
    keeps_partial = same_shares and not _sells_whole_lots(db, sell)
    _apply_sell(sell, body)
    ensure_consistent(db, user.id, body.instrument_id)
    if not keeps_partial:
        _require_whole_lots(db, sell)
    if old_instrument != body.instrument_id:
        ensure_consistent(db, user.id, old_instrument)
    db.commit()
    db.refresh(sell)
    return _with_result([sell], db, user)[0]


@router.delete("/sells/{sell_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_sell(sell_id: int, user: User, db: DB) -> None:
    sell = _owned(db, Sell, sell_id, user)
    db.delete(sell)
    db.commit()


# --------------------------------------------------------------------------- dividends


@router.get("/dividends", response_model=list[DividendOut])
def list_dividends(user: User, db: DB, year: int | None = Query(default=None, ge=1990, le=2200)) -> list[Dividend]:
    q = select(Dividend).where(Dividend.user_id == user.id).order_by(Dividend.pay_date.desc(), Dividend.id.desc())
    return list(db.scalars(_year_filter(q, Dividend.pay_date, year)))


@router.get("/dividends/{dividend_id}", response_model=DividendOut)
def get_dividend(dividend_id: int, user: User, db: DB) -> Dividend:
    return _owned(db, Dividend, dividend_id, user)


def _apply_dividend(div: Dividend, body: DividendIn) -> None:
    div.instrument_id = body.instrument_id
    div.pay_date = body.pay_date
    div.shares = body.shares
    div.gross_eur = body.gross_eur
    div.net_eur = body.net_eur
    div.withholding_origin_eur = body.withholding_origin_eur
    div.withholding_dest_eur = body.withholding_dest_eur
    div.notes = (body.notes or "").strip() or None


@router.post("/dividends", response_model=DividendOut, status_code=status.HTTP_201_CREATED)
def create_dividend(body: DividendIn, user: User, db: DB) -> Dividend:
    _instrument(db, body.instrument_id, user)
    div = Dividend(user_id=user.id)
    _apply_dividend(div, body)
    db.add(div)
    db.commit()
    db.refresh(div)
    return div


@router.put("/dividends/{dividend_id}", response_model=DividendOut)
def update_dividend(dividend_id: int, body: DividendIn, user: User, db: DB) -> Dividend:
    div = _owned(db, Dividend, dividend_id, user)
    _instrument(db, body.instrument_id, user)
    _apply_dividend(div, body)
    db.commit()
    db.refresh(div)
    return div


@router.delete("/dividends/{dividend_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_dividend(dividend_id: int, user: User, db: DB) -> None:
    div = _owned(db, Dividend, dividend_id, user)
    instrument_id = div.instrument_id
    db.delete(div)
    db.flush()
    _drop_if_orphan(db, instrument_id)
    db.commit()


# --------------------------------------------------------------------------- holdings helper


@router.get("/holdings")
def holdings_on(user: User, db: DB, on: date = Query(default_factory=date.today)) -> dict[str, str]:
    """Shares held of each instrument at the end of a day; prefills dividend and sale forms."""
    ledgers = load_ledgers(db, user.id, until=on)
    return {str(iid): f"{ledger.shares:f}" for iid, ledger in ledgers.items() if ledger.shares > 0}
