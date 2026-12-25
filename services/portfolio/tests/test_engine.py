from datetime import date
from decimal import Decimal as D

import pytest

from app.fiscal.engine import (
    BuyEvent,
    DividendEvent,
    OversoldError,
    SellEvent,
    add_months,
    build_ledger,
    estimate_tax,
    lots_for_sale,
    savings_tax,
    takes_whole_lots,
)


def buy(id, d, shares, total):
    return BuyEvent(id, 1, d, D(shares), D(total), D("1"))


def sell(id, d, shares, total):
    return SellEvent(id, 1, d, D(shares), D(total))


def test_add_months_clamps_day():
    assert add_months(date(2026, 12, 31), 2) == date(2027, 2, 28)
    assert add_months(date(2026, 3, 31), -1) == date(2026, 2, 28)
    assert add_months(date(2024, 4, 30), -2) == date(2024, 2, 29)


def test_fifo_uses_oldest_lots_first():
    ledger = build_ledger(
        1,
        [buy(1, date(2024, 1, 10), "10", "1000"), buy(2, date(2024, 6, 10), "10", "2000")],
        [sell(1, date(2025, 1, 10), "15", "2400")],
    )
    sale = ledger.sales[0]
    assert [(m.buy_id, m.shares) for m in sale.matches] == [(1, D("10")), (2, D("5"))]
    assert sale.cost_eur == D("2000")
    assert sale.gain_eur == D("400")
    assert sale.computable_eur == D("400")
    assert ledger.shares == D("5")
    assert ledger.cost_eur == D("1000")


def test_cannot_sell_more_than_held():
    with pytest.raises(OversoldError) as err:
        build_ledger(1, [buy(1, date(2024, 1, 1), "5", "500")], [sell(1, date(2024, 2, 1), "6", "700")])
    assert err.value.held == D("5")


def test_buys_settle_before_sells_on_the_same_day():
    ledger = build_ledger(1, [buy(1, date(2024, 1, 1), "5", "500")], [sell(1, date(2024, 1, 1), "5", "600")])
    assert ledger.sales[0].gain_eur == D("100")


BLOCKS = [
    buy(1, date(2024, 1, 10), "10", "1000"),
    buy(2, date(2024, 3, 10), "5", "600"),
    buy(3, date(2024, 5, 10), "6", "900"),
]


def test_a_sale_takes_whole_purchases_from_the_oldest():
    lots = lots_for_sale(1, BLOCKS, [], date(2024, 6, 1))
    assert [lot.buy_id for lot in lots] == [1, 2, 3]
    assert [n for n in range(1, 23) if takes_whole_lots(lots, D(n))] == [10, 15, 21]


def test_lots_for_a_past_sale_ignore_later_operations():
    sells = [sell(1, date(2024, 6, 1), "10", "1100")]
    assert [lot.buy_id for lot in lots_for_sale(1, BLOCKS, sells, date(2024, 4, 1))] == [1, 2]
    assert [lot.buy_id for lot in lots_for_sale(1, BLOCKS, sells, date(2024, 6, 1))] == [2, 3]


def test_editing_a_sale_offers_its_own_lots_again():
    day = date(2024, 6, 1)
    sells = [sell(1, day, "10", "1100"), sell(2, day, "5", "700"), sell(3, day, "6", "950")]
    assert [lot.buy_id for lot in lots_for_sale(1, BLOCKS, sells, day, sell_id=2)] == [2, 3]
    # Moved to a later day, the other two sales go first.
    assert [lot.shares for lot in lots_for_sale(1, BLOCKS, sells, date(2024, 7, 1), sell_id=2)] == [D("5")]


def test_the_rest_of_a_purchase_sold_in_part_is_one_block():
    lots = lots_for_sale(1, BLOCKS, [sell(1, date(2024, 6, 1), "4", "500")], date(2024, 7, 1))
    assert (lots[0].shares, lots[0].cost_eur) == (D("6"), D("600"))
    assert takes_whole_lots(lots, D("6")) and not takes_whole_lots(lots, D("10"))


def test_loss_without_repurchase_is_computable():
    ledger = build_ledger(
        1,
        [buy(1, date(2024, 1, 10), "10", "1000")],
        [sell(1, date(2024, 6, 10), "10", "800")],
    )
    sale = ledger.sales[0]
    assert sale.gain_eur == D("-200")
    assert sale.deferred_loss_eur == 0
    assert sale.computable_eur == D("-200")


def test_two_month_rule_with_later_repurchase_defers_then_releases():
    ledger = build_ledger(
        1,
        [buy(1, date(2024, 1, 10), "10", "1000"), buy(2, date(2024, 7, 1), "10", "700")],
        [sell(1, date(2024, 6, 10), "10", "800"), sell(2, date(2025, 3, 1), "10", "900")],
    )
    first, second = ledger.sales
    assert first.gain_eur == D("-200")
    assert first.deferred_loss_eur == D("200")
    assert first.computable_eur == 0
    assert first.replacement_buy_ids == [2]
    # Selling the replacement shares integrates the deferred loss.
    assert second.gain_eur == D("200")
    assert second.released_loss_eur == D("200")
    assert second.computable_eur == 0


def test_pending_deferred_loss_at_year_end_with_repurchase_in_january():
    ledger = build_ledger(
        1,
        [buy(1, date(2024, 1, 10), "100", "5000"), buy(2, date(2025, 1, 20), "100", "4100")],
        [sell(1, date(2024, 12, 15), "100", "4000"), sell(2, date(2025, 6, 1), "100", "4500")],
    )
    assert [s.computable_eur for s in ledger.sales] == [D("0"), D("-600")]
    assert ledger.pending_deferred_loss_on(date(2024, 12, 14)) == D("0")
    assert ledger.pending_deferred_loss_on(date(2024, 12, 31)) == D("1000")
    assert ledger.pending_deferred_loss_on(date(2025, 12, 31)) == D("0")


def test_two_month_rule_partial_repurchase_defers_proportionally():
    ledger = build_ledger(
        1,
        [buy(1, date(2024, 1, 10), "10", "1000"), buy(2, date(2024, 5, 1), "4", "320")],
        [sell(1, date(2024, 6, 10), "10", "800")],
    )
    # FIFO sells lot 1 entirely; lot 2 (bought 40 days before) stays: 4 of 10 shares.
    sale = ledger.sales[0]
    assert sale.deferred_loss_eur == D("80")
    assert sale.computable_eur == D("-120")
    assert ledger.pending_deferred_loss_eur == D("80")


def test_two_month_rule_counts_remaining_shares_of_the_same_purchase():
    ledger = build_ledger(
        1,
        [buy(1, date(2024, 5, 1), "10", "1000")],
        [sell(1, date(2024, 6, 1), "5", "400")],
    )
    sale = ledger.sales[0]
    assert sale.gain_eur == D("-100")
    assert sale.deferred_loss_eur == D("100")
    assert ledger.pending_deferred_loss_eur == D("100")


def test_purchases_outside_window_do_not_block():
    ledger = build_ledger(
        1,
        [buy(1, date(2024, 1, 10), "10", "1000"), buy(2, date(2024, 8, 11), "10", "700")],
        [sell(1, date(2024, 6, 10), "10", "800")],
    )
    assert ledger.sales[0].deferred_loss_eur == 0


def test_savings_tax_brackets():
    assert savings_tax(D("6000"), 2025) == D("1140.00")
    assert savings_tax(D("10000"), 2025) == D("1140") + D("4000") * D("0.21")
    assert savings_tax(D("400000"), 2025) == (
        D("1140") + D("44000") * D("0.21") + D("150000") * D("0.23") + D("100000") * D("0.27") + D("100000") * D("0.30")
    )
    assert savings_tax(D("400000"), 2024) < savings_tax(D("400000"), 2025)


def test_estimate_offsets_losses_against_25_percent_of_dividends():
    dividends = [DividendEvent(1, 1, date(2025, 3, 1), D("1000"), D("722.50"), D("150"), D("127.50"), D("0.15"))]
    ledger = build_ledger(1, [buy(1, date(2024, 1, 1), "10", "1000")], [sell(1, date(2025, 6, 1), "10", "500")])
    est = estimate_tax(2025, dividends, ledger.sales)
    assert est.gains_net == D("-500.00")
    assert est.losses_offset_against_dividends == D("250.00")
    assert est.losses_carry_forward == D("250.00")
    assert est.savings_base == D("750.00")
    assert est.tax == D("142.50")
    # DDI: 150 withheld at origin, limited to 19 % of 1000 = 190 -> 150 fits, then capped by tax 142.50.
    assert est.double_taxation_deduction == D("142.50")
    assert est.result == D("-127.50")


def test_double_taxation_limited_to_treaty_rate():
    dividends = [DividendEvent(1, 1, date(2025, 3, 1), D("100"), D("54"), D("30"), D("16"), D("0.15"))]
    est = estimate_tax(2025, dividends, [])
    assert est.double_taxation_raw == D("15.00")
    assert est.double_taxation_deduction == D("15.00")
    assert est.tax == D("19.00")
    assert est.result == D("-12.00")
