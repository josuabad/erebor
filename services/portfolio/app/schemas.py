import re
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .fiscal.reference import isin_is_valid

Kind = Literal["STOCK", "ETF"]
TICKER_RE = re.compile(r"^[A-Z0-9][A-Z0-9.\-]{0,15}$")

PositiveShares = Annotated[Decimal, Field(gt=0, max_digits=20, decimal_places=8)]
Price = Annotated[Decimal, Field(ge=0, max_digits=20, decimal_places=8)]
FxRate = Annotated[Decimal, Field(gt=0, max_digits=20, decimal_places=8)]
Money = Annotated[Decimal, Field(ge=0, max_digits=14, decimal_places=2)]
Notes = Annotated[str | None, Field(default=None, max_length=1000)]
OrderNumber = Annotated[str | None, Field(default=None, max_length=64)]


def _ticker(value: str) -> str:
    value = value.strip().upper()
    if not TICKER_RE.match(value):
        raise ValueError("El ticker symbol solo admite letras, números, punto y guion (máx. 16).")
    return value


def _isin(value: str | None) -> str | None:
    if value is None or not value.strip():
        return None
    value = value.strip().upper().replace(" ", "")
    if not isin_is_valid(value):
        raise ValueError("El ISIN no es válido: deben ser 12 caracteres y el dígito de control debe cuadrar.")
    return value


def _not_future(value: date) -> date:
    if value > date.today():
        raise ValueError("La fecha no puede ser futura.")
    return value


# --------------------------------------------------------------------------- instruments


class InstrumentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    kind: Kind
    ticker: str
    isin: str | None
    name: str | None
    country: str
    treaty_rate: Decimal


class InstrumentUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    isin: str | None = None
    country: str | None = Field(default=None, pattern=r"^[A-Za-z]{2}$")
    treaty_rate: Decimal | None = Field(default=None, ge=0, le=1)

    check_isin = field_validator("isin")(_isin)


# --------------------------------------------------------------------------- buys


class BuyIn(BaseModel):
    kind: Kind
    ticker: str
    isin: str | None = None
    name: str | None = Field(default=None, max_length=120)
    market: str | None = Field(default=None, max_length=60)
    trade_date: date
    shares: PositiveShares
    price: Price
    fx_rate: FxRate
    amount_eur: Money
    total_eur: Money
    order_number: OrderNumber
    notes: Notes

    check_ticker = field_validator("ticker")(_ticker)
    check_isin = field_validator("isin")(_isin)
    check_date = field_validator("trade_date")(_not_future)

    @model_validator(mode="after")
    def _check(self) -> "BuyIn":
        if self.kind == "ETF" and not self.isin:
            raise ValueError("Los ETFs necesitan el ISIN (12 caracteres, p. ej. IE00B4L5Y983).")
        if self.total_eur < self.amount_eur:
            raise ValueError("En una compra, el importe total (con comisiones) no puede ser menor que el de la operación.")
        return self


class NewBuyIn(BuyIn):
    """A purchase typed in the app. The import checks the same, but only on rows not registered yet."""

    @model_validator(mode="after")
    def _required(self) -> "NewBuyIn":
        if not (self.name or "").strip():
            raise ValueError("El nombre es obligatorio en las compras.")
        if not (self.order_number or "").strip():
            raise ValueError("El número de orden es obligatorio en las compras.")
        return self


class BuyOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    instrument: InstrumentOut
    market: str | None
    trade_date: date
    shares: Decimal
    price: Decimal
    fx_rate: Decimal
    amount_eur: Decimal
    total_eur: Decimal
    fees_eur: Decimal
    order_number: str | None
    notes: str | None


# --------------------------------------------------------------------------- sells


class SellIn(BaseModel):
    instrument_id: int
    trade_date: date
    shares: PositiveShares
    price: Price
    fx_rate: FxRate
    amount_eur: Money
    total_eur: Money
    order_number: OrderNumber
    notes: Notes

    check_date = field_validator("trade_date")(_not_future)

    @model_validator(mode="after")
    def _check(self) -> "SellIn":
        if self.total_eur > self.amount_eur:
            raise ValueError("En una venta, el importe neto recibido no puede superar al importe bruto.")
        return self


class SellOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    instrument: InstrumentOut
    trade_date: date
    shares: Decimal
    price: Decimal
    fx_rate: Decimal
    amount_eur: Decimal
    total_eur: Decimal
    fees_eur: Decimal
    order_number: str | None
    notes: str | None
    # Fiscal result (FIFO), filled in by the service.
    cost_eur: Decimal | None = None
    gain_eur: Decimal | None = None
    computable_eur: Decimal | None = None


# --------------------------------------------------------------------------- dividends


class DividendIn(BaseModel):
    instrument_id: int
    pay_date: date
    shares: PositiveShares
    gross_eur: Money
    net_eur: Money
    withholding_origin_eur: Money
    withholding_dest_eur: Money
    notes: Notes

    check_date = field_validator("pay_date")(_not_future)

    @model_validator(mode="after")
    def _check(self) -> "DividendIn":
        if self.net_eur > self.gross_eur:
            raise ValueError("El importe neto no puede superar al bruto.")
        if self.withholding_origin_eur + self.withholding_dest_eur > self.gross_eur:
            raise ValueError("Las retenciones no pueden superar al importe bruto.")
        return self


class DividendOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    instrument: InstrumentOut
    pay_date: date
    shares: Decimal
    gross_eur: Decimal
    net_eur: Decimal
    withholding_origin_eur: Decimal
    withholding_dest_eur: Decimal
    notes: str | None


# --------------------------------------------------------------------------- import


class ImportCounts(BaseModel):
    buys: int = 0
    sells: int = 0
    dividends: int = 0


class ImportReport(BaseModel):
    added: ImportCounts = Field(default_factory=ImportCounts)
    skipped: ImportCounts = Field(default_factory=ImportCounts)  # already registered
    order_numbers_filled: int = 0
    errors: list[str] = Field(default_factory=list)
