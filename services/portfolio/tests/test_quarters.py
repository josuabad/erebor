from datetime import date
from decimal import Decimal as D

from app.fiscal.engine import BuyEvent, SellEvent, build_ledger
from app.fiscal.quarters import quarterly_totals


def ledger_sales(buys, sells):
    return build_ledger(
        1,
        [BuyEvent(i, 1, d, D(shares), D(total)) for i, (d, shares, total) in enumerate(buys, 1)],
        [SellEvent(i, 1, d, D(shares), D(total)) for i, (d, shares, total) in enumerate(sells, 1)],
    ).sales


def test_no_operations_gives_no_quarters():
    assert quarterly_totals([], [], []) == []


def test_quarter_and_year_boundaries():
    days = [date(2025, 1, 1), date(2025, 3, 31), date(2025, 4, 1), date(2025, 12, 31), date(2024, 12, 31)]
    result = quarterly_totals([(d, D("10")) for d in days], [], [])
    assert [(q.year, q.quarter, q.invested_eur) for q in result] == [
        (2024, 4, D("10")),
        (2025, 1, D("20")),
        (2025, 2, D("10")),
        (2025, 4, D("10")),
    ]


def test_earned_adds_net_dividends_and_sale_losses():
    sales = ledger_sales([(date(2024, 1, 10), "10", "1000")], [(date(2025, 5, 5), "4", "300")])
    [q] = quarterly_totals([], sales, [(date(2025, 6, 30), D("25.50"))])
    assert (q.year, q.quarter) == (2025, 2)
    assert q.sales_gain_eur == D("-100")
    assert q.dividends_net_eur == D("25.50")
    assert q.earned_eur == D("-74.50")


def test_deferred_loss_counts_when_it_happens():
    sales = ledger_sales(
        [(date(2024, 1, 10), "10", "1000"), (date(2025, 2, 1), "10", "700")],
        [(date(2025, 1, 15), "10", "600"), (date(2025, 8, 1), "10", "900")],
    )
    assert sales[0].computable_eur == 0  # the whole loss is deferred for IRPF
    first, second = quarterly_totals([], sales, [])
    assert first.earned_eur == D("-400")
    assert second.earned_eur == D("200")
