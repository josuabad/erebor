"""Export the whole portfolio to Excel and import operations from the same format.

Importing only adds: it never changes or deletes an operation, except to fill in an order number
that was missing. Operations already registered are skipped, so re-importing an export is safe.
It is all or nothing: with a single error, nothing is saved.
"""

import uuid
from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..deps import DB, User
from ..excel import SHEETS, WorkbookError, build_workbook, column_label, parse_workbook
from ..fiscal.engine import ZERO, money
from ..fiscal.reference import treaty_rate_for
from ..ledger import ensure_consistent
from ..models import Buy, Dividend, Instrument, Sell
from ..schemas import BuyIn, DividendIn, ImportReport, InstrumentUpdate, SellIn
from .operations import _apply_buy, _apply_dividend, _apply_sell, _upsert_instrument

router = APIRouter(prefix="/api/portfolio")

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MAX_BYTES = 5 * 1024 * 1024
KIND_LABEL = {"STOCK": "Acción", "ETF": "ETF"}
KIND_BY_LABEL = {"accion": "STOCK", "acción": "STOCK", "stock": "STOCK", "etf": "ETF"}


# --------------------------------------------------------------------------- export


@router.get("/export")
def export_excel(user: User, db: DB) -> Response:
    return export_response(db, user.id)


def export_response(db: Session, user_id: uuid.UUID) -> Response:
    def rows(model, order) -> list:
        return list(db.scalars(select(model).where(model.user_id == user_id).order_by(order, model.id)))

    def base(op) -> dict:
        return {
            **{c.name: getattr(op, c.name) for c in op.__table__.columns},
            "kind": KIND_LABEL[op.instrument.kind],
            "ticker": op.instrument.ticker,
            "isin": op.instrument.isin,
            "name": op.instrument.name,
            # ETFs are in euros: no exchange rate to show.
            **({"fx_rate": None} if op.instrument.kind == "ETF" and getattr(op, "fx_rate", None) == 1 else {}),
        }

    content = build_workbook(
        {
            "buys": [base(b) for b in rows(Buy, Buy.trade_date)],
            "sells": [base(s) for s in rows(Sell, Sell.trade_date)],
            "dividends": [base(d) for d in rows(Dividend, Dividend.pay_date)],
            "instruments": [
                {
                    "ticker": i.ticker,
                    "kind": KIND_LABEL[i.kind],
                    "isin": i.isin,
                    "name": i.name,
                    "country": i.country,
                    "treaty_pct": i.treaty_rate * 100,
                }
                for i in rows(Instrument, Instrument.ticker)
            ],
        }
    )
    return Response(
        content,
        media_type=XLSX,
        headers={
            "Content-Disposition": f'attachment; filename="erebor-{date.today().isoformat()}.xlsx"',
            "Cache-Control": "no-store",
        },
    )


# --------------------------------------------------------------------------- import


async def _body(request: Request) -> bytes:
    chunks, size = [], 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_BYTES:
            raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "El archivo es demasiado grande (máximo 5 MB).")
        chunks.append(chunk)
    return b"".join(chunks)


def _messages(sheet: str, exc: ValidationError) -> list[str]:
    out = []
    for err in exc.errors():
        if err["type"] == "value_error":
            out.append(str(err["ctx"]["error"]))
        else:  # Pydantic's own messages are in English.
            out.append(f"«{column_label(sheet, str(err['loc'][0]))}» tiene un valor no válido.")
    return out


def _figures(sheet: str, op) -> tuple:
    """What makes two operations of the same asset the same one, order number aside."""
    if sheet == "dividends":
        return (op.pay_date, op.shares, op.gross_eur, op.net_eur, op.withholding_origin_eur, op.withholding_dest_eur)
    return (op.trade_date, op.shares, op.price, op.amount_eur, op.total_eur)


class _Importer:
    def __init__(self, db: Session, user) -> None:
        self.db = db
        self.user = user
        self.report = ImportReport()
        self.assets: dict[str, dict] = {}
        self.touched: set[int] = set()

    def fail(self, sheet: str, row: int, message: str) -> None:
        self.report.errors.append(f"{SHEETS[sheet][0]}, fila {row}: {message}")

    def kind(self, sheet: str, row: int, label: str) -> str | None:
        kind = KIND_BY_LABEL.get(label.lower())
        if kind is None:
            self.fail(sheet, row, f"«Tipo» debe ser Acción o ETF, no «{label}».")
        return kind

    def with_rate(self, sheet: str, row: int, kind: str, values: dict) -> dict | None:
        """ETFs are in euros, so their exchange rate is 1; stocks need one."""
        if values["fx_rate"] is None:
            if kind != "ETF":
                self.fail(sheet, row, "«Cambio USD-EUR» es obligatorio en las acciones. Si cotiza en euros, escribe 1.")
                return None
            values = {**values, "fx_rate": Decimal(1)}
        return _with_amounts(values)

    def find(self, ticker: str) -> Instrument | None:
        return self.db.scalar(
            select(Instrument).where(Instrument.user_id == self.user.id, Instrument.ticker == ticker)
        )

    def read_assets(self, rows: list[tuple[int, dict]]) -> None:
        for number, values in rows:
            kind = self.kind("instruments", number, values["kind"])
            pct = values.pop("treaty_pct")
            if kind is None:
                continue
            try:
                body = InstrumentUpdate(
                    name=values["name"],
                    isin=values["isin"],
                    country=values["country"],
                    treaty_rate=None if pct is None else pct / 100,
                )
            except ValidationError as exc:
                for message in _messages("instruments", exc):
                    self.fail("instruments", number, message)
                continue
            self.assets[values["ticker"].upper()] = {"kind": kind, "body": body}

    def apply_asset(self, inst: Instrument) -> None:
        """Country and treaty rate for an asset this import has just created."""
        asset = self.assets.get(inst.ticker)
        if asset is None:
            return
        body: InstrumentUpdate = asset["body"]
        if body.country:
            inst.country = body.country.upper()
            inst.treaty_rate = treaty_rate_for(inst.country)
        if body.treaty_rate is not None:
            inst.treaty_rate = body.treaty_rate
        inst.name = inst.name or body.name

    def match_existing(self, sheet: str, ticker_of: dict[int, str], bodies: list[tuple[int, str, object]]) -> list:
        """Pairs rows with registered operations one to one and returns the rows that are new."""
        model = {"buys": Buy, "sells": Sell, "dividends": Dividend}[sheet]
        existing: dict[tuple, list] = defaultdict(list)
        for op in self.db.scalars(select(model).where(model.user_id == self.user.id).order_by(model.id)):
            existing[(ticker_of[op.instrument_id], *_figures(sheet, op))].append(op)

        def take(ticker: str, body, same_order) -> bool:
            candidates = existing[(ticker, *_figures(sheet, body))]
            op = next((o for o in candidates if same_order(o)), None)
            if op is None:
                return False
            candidates.remove(op)
            number = getattr(body, "order_number", None)
            if number and not op.order_number:
                op.order_number = number
                self.report.order_numbers_filled += 1
            return True

        # Exact order numbers first, so a blank one cannot steal another row's match.
        def exact(body):
            return lambda op: getattr(op, "order_number", None) == getattr(body, "order_number", None)

        def blank(body):
            return lambda op: not getattr(op, "order_number", None) or not getattr(body, "order_number", None)

        pending = [item for item in bodies if not take(item[1], item[2], exact(item[2]))]
        new = [item for item in pending if not take(item[1], item[2], blank(item[2]))]
        setattr(self.report.skipped, sheet, len(bodies) - len(new))
        setattr(self.report.added, sheet, len(new))
        return new

    def validate(self, sheet: str, schema, number: int, values: dict):
        try:
            return schema(**values)
        except ValidationError as exc:
            for message in _messages(sheet, exc):
                self.fail(sheet, number, message)
            return None

    def buys(self, rows: list[tuple[int, dict]], ticker_of: dict[int, str]) -> None:
        bodies = []
        for number, values in rows:
            kind = self.kind("buys", number, values["kind"])
            filled = kind and self.with_rate("buys", number, kind, values)
            if not filled:
                continue
            body = self.validate("buys", BuyIn, number, {**filled, "kind": kind})
            if body is not None:
                bodies.append((number, body.ticker, body))
        for number, ticker, body in self.match_existing("buys", ticker_of, bodies):
            created = self.find(ticker) is None
            try:
                inst = _upsert_instrument(self.db, self.user, body, rename=False)
            except HTTPException as exc:
                self.fail("buys", number, exc.detail)
                continue
            if created:
                self.apply_asset(inst)
            # Only new purchases: older ones without these data must not block re-importing an export.
            if not inst.name:
                self.fail("buys", number, "«Nombre» es obligatorio en las compras.")
            if not body.order_number:
                self.fail("buys", number, "«Nº de orden» es obligatorio en las compras.")
            buy = Buy(user_id=self.user.id)
            _apply_buy(buy, body, inst)
            self.db.add(buy)
            self.touched.add(inst.id)

    def instrument_for(self, sheet: str, number: int, ticker: str) -> Instrument | None:
        inst = self.find(ticker)
        if inst is None and sheet == "dividends" and ticker in self.assets:
            # Dividends of an asset whose purchases were never registered.
            asset = self.assets[ticker]
            country = "US"
            inst = Instrument(
                user_id=self.user.id, kind=asset["kind"], ticker=ticker, isin=asset["body"].isin,
                country=country, treaty_rate=treaty_rate_for(country),
            )
            self.apply_asset(inst)
            self.db.add(inst)
            self.db.flush()
        if inst is None:
            self.fail(sheet, number, f"no hay ninguna compra de {ticker}, ni en tu cartera ni en la hoja Compras.")
        return inst

    def others(self, sheet: str, rows: list[tuple[int, dict]], ticker_of: dict[int, str]) -> None:
        schema, model, apply = (
            (SellIn, Sell, _apply_sell) if sheet == "sells" else (DividendIn, Dividend, _apply_dividend)
        )
        bodies = []
        for number, values in rows:
            inst = self.instrument_for(sheet, number, values["ticker"].upper())
            if inst is None:
                continue
            filled = self.with_rate(sheet, number, inst.kind, values) if sheet == "sells" else _with_net(values)
            if filled is None:
                continue
            body = self.validate(sheet, schema, number, {**filled, "instrument_id": inst.id})
            if body is not None:
                bodies.append((number, inst.ticker, body))
                ticker_of[inst.id] = inst.ticker
        for _, _, body in self.match_existing(sheet, ticker_of, bodies):
            op = model(user_id=self.user.id)
            apply(op, body)
            self.db.add(op)
            if sheet == "sells":
                self.touched.add(body.instrument_id)


def _with_amounts(values: dict) -> dict:
    """Same defaults as the form: amount = shares × price × fx; total = amount (no commissions)."""
    amount = values["amount_eur"]
    if amount is None:
        amount = money(values["shares"] * values["price"] * values["fx_rate"])
    total = values["total_eur"]
    return {**values, "amount_eur": amount, "total_eur": amount if total is None else total}


def _with_net(values: dict) -> dict:
    origin: Decimal = values["withholding_origin_eur"] or ZERO
    dest: Decimal = values["withholding_dest_eur"] or ZERO
    net = values["net_eur"]
    return {
        **values,
        "withholding_origin_eur": origin,
        "withholding_dest_eur": dest,
        "net_eur": values["gross_eur"] - origin - dest if net is None else net,
    }


@router.post("/import", response_model=ImportReport)
def import_excel(user: User, db: DB, content: Annotated[bytes, Depends(_body)], dry_run: bool = False) -> ImportReport:
    """With `dry_run`, reports what would happen (errors included) and saves nothing."""
    try:
        parsed = parse_workbook(content)
    except WorkbookError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc

    importer = _Importer(db, user)
    report = importer.report
    report.errors.extend(parsed.errors)
    ticker_of = {i.id: i.ticker for i in db.scalars(select(Instrument).where(Instrument.user_id == user.id))}
    importer.read_assets(parsed.rows["instruments"])
    importer.buys(parsed.rows["buys"], ticker_of)
    # With a wrong purchase, its sales would only add misleading errors.
    if not report.errors:
        importer.others("sells", parsed.rows["sells"], ticker_of)
        importer.others("dividends", parsed.rows["dividends"], ticker_of)
    if not report.errors:
        try:
            for instrument_id in sorted(importer.touched):
                ensure_consistent(db, user.id, instrument_id)
        except HTTPException as exc:
            report.errors.append(exc.detail)

    if dry_run or report.errors:
        db.rollback()
        if report.errors and not dry_run:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, " ".join(report.errors[:5]))
        return report
    db.commit()
    return report
