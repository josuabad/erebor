"""Spanish IRPF engine for listed shares and ETFs. Pure functions: no database access.

Rules applied (Ley 35/2006 del IRPF):

* Art. 37.1.a and 37.2: homogeneous securities are sold FIFO (first in, first out).
  Acquisition value = price paid + inherent costs (commissions); transmission value =
  amount received - inherent costs. We use IMPORTE_TOTAL for both, which already
  includes commissions.
* Art. 33.5.f ("regla de los dos meses"): a loss on listed securities is not computable
  when homogeneous securities are bought within the two months before or after the
  sale. It is integrated later, as the replacement securities are sold.
* Art. 46, 49 and 66/76: the savings base is taxed by brackets; capital losses can offset
  up to 25 % of the positive balance of rendimientos del capital mobiliario.
* Art. 80: deduction for international double taxation, limited to the tax paid abroad
  under the treaty and to the Spanish tax on that income.
"""

from __future__ import annotations

import calendar
from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

ZERO = Decimal("0")
CENT = Decimal("0.01")


def money(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def add_months(d: date, months: int) -> date:
    month_index = d.month - 1 + months
    year = d.year + month_index // 12
    month = month_index % 12 + 1
    day = min(d.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


# --------------------------------------------------------------------------- inputs


@dataclass(frozen=True)
class BuyEvent:
    id: int
    instrument_id: int
    date: date
    shares: Decimal
    total_eur: Decimal  # acquisition value, commissions included
    price: Decimal = ZERO  # unit price, only averaged: USD for stocks, EUR for ETFs


@dataclass(frozen=True)
class SellEvent:
    id: int
    instrument_id: int
    date: date
    shares: Decimal
    total_eur: Decimal  # transmission value, commissions already deducted


@dataclass(frozen=True)
class DividendEvent:
    id: int
    instrument_id: int
    date: date
    gross_eur: Decimal
    net_eur: Decimal
    withholding_origin_eur: Decimal
    withholding_dest_eur: Decimal
    treaty_rate: Decimal  # max tax the source country may keep under the treaty (0.15 = 15 %)


# --------------------------------------------------------------------------- outputs


@dataclass
class LotMatch:
    buy_id: int
    buy_date: date
    shares: Decimal
    cost_eur: Decimal


@dataclass
class SaleResult:
    sell_id: int
    instrument_id: int
    date: date
    shares: Decimal
    proceeds_eur: Decimal
    cost_eur: Decimal
    matches: list[LotMatch] = field(default_factory=list)
    # Part of this sale's loss that is not computable now (art. 33.5.f), as a positive number.
    deferred_loss_eur: Decimal = ZERO
    # Losses deferred by earlier sales that become computable with this sale (positive number).
    released_loss_eur: Decimal = ZERO
    replacement_buy_ids: list[int] = field(default_factory=list)

    @property
    def gain_eur(self) -> Decimal:
        return self.proceeds_eur - self.cost_eur

    @property
    def computable_eur(self) -> Decimal:
        return self.gain_eur + self.deferred_loss_eur - self.released_loss_eur


@dataclass
class OpenLot:
    buy_id: int
    date: date
    shares: Decimal  # remaining shares
    cost_eur: Decimal  # remaining acquisition value
    price: Decimal
    # Deferred losses waiting for these shares to be sold.
    deferred_shares: Decimal = ZERO
    deferred_eur: Decimal = ZERO


@dataclass
class InstrumentLedger:
    instrument_id: int
    open_lots: list[OpenLot]
    sales: list[SaleResult]

    @property
    def shares(self) -> Decimal:
        return sum((lot.shares for lot in self.open_lots), ZERO)

    @property
    def cost_eur(self) -> Decimal:
        return sum((lot.cost_eur for lot in self.open_lots), ZERO)

    @property
    def pending_deferred_loss_eur(self) -> Decimal:
        return sum((lot.deferred_eur for lot in self.open_lots), ZERO)

    def pending_deferred_loss_on(self, on: date) -> Decimal:
        """Losses of sales up to a day that are not computable yet at the end of that day.

        The replacement shares may be bought after that day, so call it on a full ledger.
        """
        return sum((s.deferred_loss_eur - s.released_loss_eur for s in self.sales if s.date <= on), ZERO)

    @property
    def avg_price(self) -> Decimal:
        shares = self.shares
        if not shares:
            return ZERO
        return sum((lot.price * lot.shares for lot in self.open_lots), ZERO) / shares


class OversoldError(ValueError):
    def __init__(self, instrument_id: int, sell_id: int, on: date, wanted: Decimal, held: Decimal) -> None:
        self.instrument_id = instrument_id
        self.sell_id = sell_id
        self.on = on
        self.wanted = wanted
        self.held = held
        super().__init__(f"Sale {sell_id} on {on} sells {wanted} shares but only {held} are held")


# --------------------------------------------------------------------------- FIFO ledger


def build_ledger(
    instrument_id: int,
    buys: Iterable[BuyEvent],
    sells: Iterable[SellEvent],
    until: date | None = None,
) -> InstrumentLedger:
    """Replays one instrument's history. Buys settle before sells on the same day."""
    buys = sorted((b for b in buys if until is None or b.date <= until), key=lambda b: (b.date, b.id))
    sells = sorted((s for s in sells if until is None or s.date <= until), key=lambda s: (s.date, s.id))
    buy_by_id = {b.id: b for b in buys}

    events: list[tuple[date, int, int, BuyEvent | SellEvent]] = [(b.date, 0, b.id, b) for b in buys]
    events += [(s.date, 1, s.id, s) for s in sells]
    events.sort(key=lambda e: (e[0], e[1], e[2]))

    lots: list[OpenLot] = []
    lot_by_buy: dict[int, OpenLot] = {}
    # Shares of each buy not yet used as a replacement for a deferred loss.
    replacement_capacity = {b.id: b.shares for b in buys}
    # Deferred losses assigned to buys that have not happened yet in the replay.
    future_deferrals: dict[int, list[tuple[Decimal, Decimal]]] = defaultdict(list)
    sales: list[SaleResult] = []

    for _, kind, _, event in events:
        if kind == 0:
            assert isinstance(event, BuyEvent)
            lot = OpenLot(event.id, event.date, event.shares, event.total_eur, event.price)
            for shares, amount in future_deferrals.pop(event.id, []):
                lot.deferred_shares += shares
                lot.deferred_eur += amount
            lots.append(lot)
            lot_by_buy[event.id] = lot
            continue

        assert isinstance(event, SellEvent)
        held = sum((lot.shares for lot in lots), ZERO)
        if event.shares > held:
            raise OversoldError(instrument_id, event.id, event.date, event.shares, held)

        result = SaleResult(event.id, instrument_id, event.date, event.shares, event.total_eur, ZERO)
        remaining = event.shares
        while remaining > 0:
            lot = lots[0]
            take = min(remaining, lot.shares)
            if take == lot.shares:
                cost = lot.cost_eur
            else:
                cost = lot.cost_eur * take / lot.shares
            if lot.deferred_shares > 0:
                released_shares = min(take, lot.deferred_shares)
                released = lot.deferred_eur * released_shares / lot.deferred_shares
                result.released_loss_eur += released
                lot.deferred_eur -= released
                lot.deferred_shares -= released_shares
            result.matches.append(LotMatch(lot.buy_id, lot.date, take, cost))
            result.cost_eur += cost
            lot.shares -= take
            lot.cost_eur -= cost
            remaining -= take
            if lot.shares == 0:
                lots.pop(0)
                lot_by_buy.pop(lot.buy_id, None)

        if result.gain_eur < 0:
            _apply_two_month_rule(result, buys, buy_by_id, lot_by_buy, replacement_capacity, future_deferrals)
        sales.append(result)

    return InstrumentLedger(instrument_id, lots, sales)


def lots_for_sale(
    instrument_id: int,
    buys: Iterable[BuyEvent],
    sells: Iterable[SellEvent],
    on: date,
    sell_id: int | None = None,
) -> list[OpenLot]:
    """Open lots, oldest first, that a sale on a day finds: those left by the sales before it.

    `sell_id` is the sale being edited: it does not count, nor do later sales of the same day.
    A new sale goes after all the sales of its day.
    """
    before = [s for s in sells if s.date < on or (s.date == on and (sell_id is None or s.id < sell_id))]
    return build_ledger(instrument_id, buys, (s for s in before if s.id != sell_id), on).open_lots


def takes_whole_lots(lots: Iterable[OpenLot], shares: Decimal) -> bool:
    """Whether selling these shares uses up every lot it touches."""
    for lot in lots:
        if shares <= 0:
            break
        shares -= lot.shares
    return shares == 0


def _apply_two_month_rule(
    sale: SaleResult,
    buys: Sequence[BuyEvent],
    buy_by_id: dict[int, BuyEvent],
    lot_by_buy: dict[int, OpenLot],
    capacity: dict[int, Decimal],
    future_deferrals: dict[int, list[tuple[Decimal, Decimal]]],
) -> None:
    start, end = add_months(sale.date, -2), add_months(sale.date, 2)
    loss = -sale.gain_eur
    needed = sale.shares
    assigned: list[tuple[int, Decimal]] = []
    for buy in buys:
        if needed <= 0:
            break
        if not (start <= buy.date <= end):
            continue
        if buy.date <= sale.date:
            # Bought before (or the same day): only the shares still held count.
            lot = lot_by_buy.get(buy.id)
            available = min(capacity[buy.id], lot.shares - lot.deferred_shares) if lot else ZERO
        else:
            available = capacity[buy.id]
        take = min(available, needed)
        if take <= 0:
            continue
        assigned.append((buy.id, take))
        capacity[buy.id] -= take
        needed -= take

    for buy_id, shares in assigned:
        amount = loss * shares / sale.shares
        sale.deferred_loss_eur += amount
        sale.replacement_buy_ids.append(buy_id)
        lot = lot_by_buy.get(buy_id)
        if lot is not None and buy_by_id[buy_id].date <= sale.date:
            lot.deferred_shares += shares
            lot.deferred_eur += amount
        else:
            future_deferrals[buy_id].append((shares, amount))


# --------------------------------------------------------------------------- tax


# Savings-base brackets (state + regional share combined): (upper limit, rate).
_BRACKETS: list[tuple[int, list[tuple[Decimal | None, Decimal]]]] = [
    (
        2025,
        [
            (Decimal(6000), Decimal("0.19")),
            (Decimal(50000), Decimal("0.21")),
            (Decimal(200000), Decimal("0.23")),
            (Decimal(300000), Decimal("0.27")),
            (None, Decimal("0.30")),
        ],
    ),
    (
        2023,
        [
            (Decimal(6000), Decimal("0.19")),
            (Decimal(50000), Decimal("0.21")),
            (Decimal(200000), Decimal("0.23")),
            (Decimal(300000), Decimal("0.27")),
            (None, Decimal("0.28")),
        ],
    ),
    (
        2021,
        [
            (Decimal(6000), Decimal("0.19")),
            (Decimal(50000), Decimal("0.21")),
            (Decimal(200000), Decimal("0.23")),
            (None, Decimal("0.26")),
        ],
    ),
    (
        0,
        [
            (Decimal(6000), Decimal("0.19")),
            (Decimal(50000), Decimal("0.21")),
            (None, Decimal("0.23")),
        ],
    ),
]


def savings_brackets(year: int) -> list[tuple[Decimal | None, Decimal]]:
    for since, brackets in _BRACKETS:
        if year >= since:
            return brackets
    return _BRACKETS[-1][1]


def savings_tax(base: Decimal, year: int) -> Decimal:
    if base <= 0:
        return ZERO
    tax = ZERO
    lower = ZERO
    for upper, rate in savings_brackets(year):
        top = base if upper is None else min(base, upper)
        if top > lower:
            tax += (top - lower) * rate
        if upper is None or base <= upper:
            break
        lower = upper
    return tax


@dataclass
class TaxEstimate:
    dividends_gross: Decimal
    gains_net: Decimal  # computable gains minus losses of the year
    losses_offset_against_dividends: Decimal
    savings_base: Decimal
    tax: Decimal
    effective_rate: Decimal
    double_taxation_raw: Decimal
    double_taxation_deduction: Decimal
    withholding_dest: Decimal
    result: Decimal  # positive = to pay, negative = refund
    losses_carry_forward: Decimal


def dividend_double_taxation(div: DividendEvent) -> Decimal:
    """Foreign tax that can be deducted: what was withheld, up to the treaty rate."""
    return min(div.withholding_origin_eur, div.gross_eur * div.treaty_rate)


def estimate_tax(
    year: int,
    dividends: Sequence[DividendEvent],
    sales: Sequence[SaleResult],
) -> TaxEstimate:
    dividends_gross = sum((d.gross_eur for d in dividends), ZERO)
    foreign_gross = sum((d.gross_eur for d in dividends if d.withholding_origin_eur > 0), ZERO)
    withholding_dest = sum((d.withholding_dest_eur for d in dividends), ZERO)
    ddi_raw = sum((dividend_double_taxation(d) for d in dividends), ZERO)
    gains = sum((s.computable_eur for s in sales), ZERO)

    offset = ZERO
    carry = ZERO
    if gains < 0:
        offset = min(-gains, dividends_gross * Decimal("0.25"))
        carry = -gains - offset
        base = dividends_gross - offset
    else:
        base = dividends_gross + gains

    tax = savings_tax(base, year)
    rate = tax / base if base > 0 else ZERO
    # Art. 80: never more than the Spanish tax on that same foreign income.
    ddi = min(ddi_raw, rate * foreign_gross, tax)
    result = tax - ddi - withholding_dest

    return TaxEstimate(
        dividends_gross=money(dividends_gross),
        gains_net=money(gains),
        losses_offset_against_dividends=money(offset),
        savings_base=money(base),
        tax=money(tax),
        effective_rate=rate.quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP),
        double_taxation_raw=money(ddi_raw),
        double_taxation_deduction=money(ddi),
        withholding_dest=money(withholding_dest),
        result=money(result),
        losses_carry_forward=money(carry),
    )
