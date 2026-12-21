"""Money invested and earned per calendar quarter. Pure functions: no database access.

"Earned" is what actually came in: net dividends plus the real gain of each sale (`gain_eur`).
It is not the IRPF figure: losses deferred by the two-month rule count here when they happen.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from .engine import ZERO, SaleResult


@dataclass
class QuarterTotals:
    year: int
    quarter: int  # 1-4
    invested_eur: Decimal = ZERO  # purchases with commissions; sales are not subtracted
    sales_gain_eur: Decimal = ZERO
    dividends_net_eur: Decimal = ZERO

    @property
    def earned_eur(self) -> Decimal:
        return self.sales_gain_eur + self.dividends_net_eur


def quarterly_totals(
    buys: Iterable[tuple[date, Decimal]],
    sales: Iterable[SaleResult],
    dividends: Iterable[tuple[date, Decimal]],
) -> list[QuarterTotals]:
    """Totals of the quarters with activity, oldest first. Buys and dividends are (date, EUR) pairs."""
    totals: dict[tuple[int, int], QuarterTotals] = {}

    def bucket(on: date) -> QuarterTotals:
        key = (on.year, (on.month - 1) // 3 + 1)
        return totals.setdefault(key, QuarterTotals(*key))

    for on, amount in buys:
        bucket(on).invested_eur += amount
    for sale in sales:
        bucket(sale.date).sales_gain_eur += sale.gain_eur
    for on, amount in dividends:
        bucket(on).dividends_net_eur += amount
    return [totals[key] for key in sorted(totals)]
