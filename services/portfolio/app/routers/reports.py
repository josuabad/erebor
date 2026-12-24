"""Read-only aggregates: dashboard summary, instrument detail and the yearly tax report."""

from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal

from fastapi import APIRouter, Path, Query
from sqlalchemy import select

from ..deps import DB, User
from ..fiscal.engine import ZERO, dividend_double_taxation, estimate_tax, money, savings_brackets
from ..fiscal.quarters import quarterly_totals
from ..fiscal.reference import COUNTRY_NAMES, MODELO_720_THRESHOLD
from ..ledger import dividend_events, load_ledgers
from ..models import Buy, Dividend, Instrument, Sell
from ..schemas import BuyOut, DividendOut, InstrumentOut, Kind
from .operations import _instrument, _with_result

router = APIRouter(prefix="/api/portfolio")


def _m(value: Decimal) -> str:
    return f"{money(value):f}"


def _s(value: Decimal) -> str:
    text = f"{value:f}"
    return text.rstrip("0").rstrip(".") if "." in text else text


def _inst(inst: Instrument) -> dict:
    return InstrumentOut.model_validate(inst).model_dump(mode="json")


# --------------------------------------------------------------------------- dashboard


@router.get("/summary")
def summary(
    user: User,
    db: DB,
    kind: Kind | None = None,
    instrument: list[int] = Query(default=[], max_length=500),
) -> dict:
    """Portfolio metrics, optionally only for one kind of asset and/or some instruments.

    Weights are always over the whole portfolio, so they do not change with the filter.
    """
    instruments = {
        i.id: i
        for i in db.scalars(select(Instrument).where(Instrument.user_id == user.id))
        if (kind is None or i.kind == kind) and (not instrument or i.id in instrument)
    }
    ledgers = load_ledgers(db, user.id)
    portfolio_cost = sum((lg.cost_eur for lg in ledgers.values()), ZERO)
    ledgers = {iid: lg for iid, lg in ledgers.items() if iid in instruments}
    dividends = [
        d for d in db.scalars(select(Dividend).where(Dividend.user_id == user.id)) if d.instrument_id in instruments
    ]
    fees = ZERO
    for model, sign in ((Buy, 1), (Sell, -1)):
        for iid, amount, total in db.execute(
            select(model.instrument_id, model.amount_eur, model.total_eur).where(model.user_id == user.id)
        ):
            if iid in instruments:
                fees += sign * (total - amount)
    first_buy: dict[int, date] = {}
    buys: list[tuple[date, Decimal]] = []
    for iid, d, total in db.execute(
        select(Buy.instrument_id, Buy.trade_date, Buy.total_eur).where(Buy.user_id == user.id)
    ):
        if iid not in instruments:
            continue
        buys.append((d, total))
        first_buy[iid] = min(d, first_buy.get(iid, d))

    year_ago = date.today() - timedelta(days=365)
    div_12m: dict[int, Decimal] = defaultdict(lambda: ZERO)
    div_total: dict[int, Decimal] = defaultdict(lambda: ZERO)
    by_month: dict[str, dict[str, Decimal]] = defaultdict(lambda: defaultdict(lambda: ZERO))
    for d in dividends:
        div_total[d.instrument_id] += d.net_eur
        if d.pay_date > year_ago:
            div_12m[d.instrument_id] += d.net_eur
        bucket = by_month[d.pay_date.strftime("%Y-%m")]
        bucket["gross"] += d.gross_eur
        bucket["net"] += d.net_eur
        bucket["origin"] += d.withholding_origin_eur
        bucket["dest"] += d.withholding_dest_eur

    invested = sum((lg.cost_eur for lg in ledgers.values()), ZERO)
    positions = []
    realized_by_year: dict[int, Decimal] = defaultdict(lambda: ZERO)
    by_kind: dict[str, Decimal] = {"STOCK": ZERO, "ETF": ZERO}
    for iid, lg in ledgers.items():
        for sale in lg.sales:
            realized_by_year[sale.date.year] += sale.computable_eur
        if lg.shares <= 0:
            continue
        inst = instruments[iid]
        by_kind[inst.kind] += lg.cost_eur
        positions.append(
            {
                "instrument": _inst(inst),
                "shares": _s(lg.shares),
                "cost_eur": _m(lg.cost_eur),
                "avg_cost_eur": f"{(lg.cost_eur / lg.shares).quantize(Decimal('0.0001'))}",
                "avg_price": f"{lg.avg_price.quantize(Decimal('0.0001'))}",
                "weight": f"{(lg.cost_eur / portfolio_cost).quantize(Decimal('0.0001')) if portfolio_cost else 0}",
                "dividends_net_12m": _m(div_12m[iid]),
                "dividends_net_total": _m(div_total[iid]),
                "yield_on_cost_12m": f"{(div_12m[iid] / lg.cost_eur).quantize(Decimal('0.0001')) if lg.cost_eur else 0}",
                "first_buy_date": first_buy.get(iid).isoformat() if first_buy.get(iid) else None,
            }
        )
    positions.sort(key=lambda p: Decimal(p["cost_eur"]), reverse=True)

    years = {d.pay_date.year for d in dividends} | set(realized_by_year)
    years |= {d.year for d in first_buy.values()}
    for lg in ledgers.values():
        years |= {s.date.year for s in lg.sales}

    quarters = quarterly_totals(
        buys,
        [sale for lg in ledgers.values() for sale in lg.sales],
        [(d.pay_date, d.net_eur) for d in dividends],
    )

    return {
        "totals": {
            "invested_eur": _m(invested),
            "weight": f"{(invested / portfolio_cost).quantize(Decimal('0.0001')) if portfolio_cost else 0}",
            "fees_eur": _m(fees),
            "positions": len(positions),
            "instruments": len(instruments),
            "dividends_net_total": _m(sum((d.net_eur for d in dividends), ZERO)),
            "dividends_gross_total": _m(sum((d.gross_eur for d in dividends), ZERO)),
            "dividends_net_12m": _m(sum(div_12m.values(), ZERO)),
            "realized_total": _m(sum(realized_by_year.values(), ZERO)),
            # Real gains, not the computable ones: see fiscal/quarters.py.
            "earned_total": _m(sum((q.earned_eur for q in quarters), ZERO)),
            "sales_gain_total": _m(sum((q.sales_gain_eur for q in quarters), ZERO)),
        },
        "invested_by_kind": {k: _m(v) for k, v in by_kind.items()},
        "positions": positions,
        "dividends_by_month": [
            {"month": month, **{k: _m(v) for k, v in values.items()}} for month, values in sorted(by_month.items())
        ],
        "realized_by_year": [{"year": y, "computable_eur": _m(v)} for y, v in sorted(realized_by_year.items())],
        "quarters": [
            {
                "year": q.year,
                "quarter": q.quarter,
                "invested_eur": _m(q.invested_eur),
                "sales_gain_eur": _m(q.sales_gain_eur),
                "dividends_net_eur": _m(q.dividends_net_eur),
                "earned_eur": _m(q.earned_eur),
            }
            for q in quarters
        ],
        "years": sorted(years, reverse=True),
    }


# --------------------------------------------------------------------------- instrument detail


@router.get("/instruments/{instrument_id}/detail")
def instrument_detail(instrument_id: int, user: User, db: DB) -> dict:
    inst = _instrument(db, instrument_id, user)
    ledger = load_ledgers(db, user.id, {inst.id}).get(inst.id)
    buys = list(db.scalars(select(Buy).where(Buy.instrument_id == inst.id).order_by(Buy.trade_date.desc(), Buy.id.desc())))
    sells = list(
        db.scalars(select(Sell).where(Sell.instrument_id == inst.id).order_by(Sell.trade_date.desc(), Sell.id.desc()))
    )
    dividends = list(
        db.scalars(
            select(Dividend).where(Dividend.instrument_id == inst.id).order_by(Dividend.pay_date.desc(), Dividend.id.desc())
        )
    )
    lots = []
    if ledger:
        for lot in ledger.open_lots:
            lots.append(
                {
                    "buy_id": lot.buy_id,
                    "date": lot.date.isoformat(),
                    "shares": _s(lot.shares),
                    "cost_eur": _m(lot.cost_eur),
                    "unit_cost_eur": f"{(lot.cost_eur / lot.shares).quantize(Decimal('0.0001'))}",
                    "price": _s(lot.price),
                    "deferred_loss_eur": _m(lot.deferred_eur),
                }
            )
    shares = ledger.shares if ledger else ZERO
    cost = ledger.cost_eur if ledger else ZERO
    return {
        "instrument": _inst(inst),
        "country_name": COUNTRY_NAMES.get(inst.country, inst.country),
        "shares": _s(shares),
        "cost_eur": _m(cost),
        "avg_cost_eur": f"{(cost / shares).quantize(Decimal('0.0001'))}" if shares else "0",
        "avg_price": f"{ledger.avg_price.quantize(Decimal('0.0001'))}" if ledger else "0",
        "realized_eur": _m(sum((s.computable_eur for s in ledger.sales), ZERO)) if ledger else "0.00",
        "pending_deferred_loss_eur": _m(ledger.pending_deferred_loss_eur) if ledger else "0.00",
        "dividends_net_total": _m(sum((d.net_eur for d in dividends), ZERO)),
        "dividends_gross_total": _m(sum((d.gross_eur for d in dividends), ZERO)),
        "lots": lots,
        "buys": [BuyOut.model_validate(b).model_dump(mode="json") for b in buys],
        "sells": [s.model_dump(mode="json") for s in _with_result(sells, db, user)],
        "dividends": [DividendOut.model_validate(d).model_dump(mode="json") for d in dividends],
    }


# --------------------------------------------------------------------------- tax report


@router.get("/tax/{year}")
def tax_report(user: User, db: DB, year: int = Path(ge=1990, le=2200)) -> dict:
    instruments = {i.id: i for i in db.scalars(select(Instrument).where(Instrument.user_id == user.id))}
    year_end = date(year, 12, 31)
    # Sales need the whole history: a purchase in January or February can defer a loss of
    # November or December (two-month rule). Only the year-end holdings stop on 31 December.
    ledgers = load_ledgers(db, user.id)
    year_end_ledgers = load_ledgers(db, user.id, until=year_end)
    pending = {iid: lg.pending_deferred_loss_on(year_end) for iid, lg in ledgers.items()}

    sales = []
    sale_results = []
    totals = {k: defaultdict(lambda: ZERO) for k in ("STOCK", "ETF")}
    for iid, lg in ledgers.items():
        inst = instruments[iid]
        for sale in lg.sales:
            if sale.date.year != year:
                continue
            sale_results.append(sale)
            t = totals[inst.kind]
            t["proceeds"] += sale.proceeds_eur
            t["cost"] += sale.cost_eur
            t["computable"] += sale.computable_eur
            t["deferred"] += sale.deferred_loss_eur
            t["released"] += sale.released_loss_eur
            if sale.computable_eur >= 0:
                t["gains"] += sale.computable_eur
            else:
                t["losses"] += -sale.computable_eur
            sales.append(
                {
                    "sell_id": sale.sell_id,
                    "instrument": _inst(inst),
                    "date": sale.date.isoformat(),
                    "shares": _s(sale.shares),
                    "proceeds_eur": _m(sale.proceeds_eur),
                    "cost_eur": _m(sale.cost_eur),
                    "gain_eur": _m(sale.gain_eur),
                    "deferred_loss_eur": _m(sale.deferred_loss_eur),
                    "released_loss_eur": _m(sale.released_loss_eur),
                    "computable_eur": _m(sale.computable_eur),
                    "matches": [
                        {"buy_id": m.buy_id, "date": m.buy_date.isoformat(), "shares": _s(m.shares), "cost_eur": _m(m.cost_eur)}
                        for m in sale.matches
                    ],
                }
            )
    sales.sort(key=lambda s: (s["date"], s["sell_id"]))

    dividends = list(
        db.scalars(
            select(Dividend)
            .where(Dividend.user_id == user.id, Dividend.pay_date >= date(year, 1, 1), Dividend.pay_date <= year_end)
            .order_by(Dividend.pay_date)
        )
    )
    events = dividend_events(dividends)
    by_inst: dict[int, dict] = {}
    for d, ev in zip(dividends, events, strict=True):
        row = by_inst.setdefault(
            d.instrument_id,
            {"instrument": _inst(d.instrument), "count": 0, **{k: ZERO for k in ("gross", "origin", "dest", "net", "ddi")}},
        )
        row["count"] += 1
        row["gross"] += d.gross_eur
        row["origin"] += d.withholding_origin_eur
        row["dest"] += d.withholding_dest_eur
        row["net"] += d.net_eur
        row["ddi"] += dividend_double_taxation(ev)
    div_rows = sorted(by_inst.values(), key=lambda r: r["gross"], reverse=True)
    div_totals = {k: sum((r[k] for r in div_rows), ZERO) for k in ("gross", "origin", "dest", "net", "ddi")}

    estimate = estimate_tax(year, events, sale_results)

    holdings = []
    for iid, lg in year_end_ledgers.items():
        if lg.shares > 0:
            holdings.append(
                {
                    "instrument": _inst(instruments[iid]),
                    "shares": _s(lg.shares),
                    "cost_eur": _m(lg.cost_eur),
                    "pending_deferred_loss_eur": _m(pending[iid]),
                }
            )
    holdings.sort(key=lambda h: Decimal(h["cost_eur"]), reverse=True)
    holdings_cost = sum((Decimal(h["cost_eur"]) for h in holdings), ZERO)

    return {
        "year": year,
        "sales": sales,
        "sales_totals": {kind: {k: _m(v) for k, v in t.items()} for kind, t in totals.items()},
        "dividends": [
            {"instrument": r["instrument"], "count": r["count"], **{k: _m(r[k]) for k in ("gross", "origin", "dest", "net", "ddi")}}
            for r in div_rows
        ],
        "dividends_totals": {k: _m(v) for k, v in div_totals.items()},
        "estimate": {
            k: (f"{v:f}" if isinstance(v, Decimal) else v) for k, v in estimate.__dict__.items()
        },
        "brackets": [
            {"up_to": f"{upper:f}" if upper is not None else None, "rate": f"{rate:f}"}
            for upper, rate in savings_brackets(year)
        ],
        "year_end_holdings": holdings,
        "year_end_cost_eur": _m(holdings_cost),
        "pending_deferred_loss_eur": _m(sum(pending.values(), ZERO)),
        "modelo_720_threshold_eur": _m(MODELO_720_THRESHOLD),
    }


@router.get("/tax")
def tax_years(user: User, db: DB) -> dict:
    years: set[int] = set()
    for col, model in ((Sell.trade_date, Sell), (Dividend.pay_date, Dividend), (Buy.trade_date, Buy)):
        years |= {d.year for d in db.scalars(select(col).where(model.user_id == user.id))}
    years.add(date.today().year)
    return {"years": sorted(years, reverse=True)}

