from datetime import date, datetime
from decimal import Decimal as D
from io import BytesIO

import pytest
from openpyxl import Workbook, load_workbook

from app.excel import WorkbookError, build_workbook, parse_workbook

BUY = {
    "trade_date": date(2026, 2, 10), "kind": "ETF", "ticker": "IWDA", "isin": "IE00B4L5Y983", "name": "iShares",
    "market": "Xetra",
    "order_number": "000123456789012345", "shares": D("1.12345678"), "price": D("101.5"), "fx_rate": D("0.9214"),
    "amount_eur": D("105.07"), "total_eur": D("106.07"), "notes": "=1+1",
}


def workbook(title, *rows):
    wb = Workbook()
    wb.active.title = title
    for row in rows:
        wb.active.append(row)
    out = BytesIO()
    wb.save(out)
    return out.getvalue()


def test_round_trip_keeps_every_value():
    parsed = parse_workbook(build_workbook({"buys": [BUY]}))
    assert parsed.errors == []
    assert parsed.rows["buys"] == [(2, BUY)]


def test_text_is_never_written_as_a_formula():
    ws = load_workbook(BytesIO(build_workbook({"buys": [BUY]})))["Compras"]
    assert [c.data_type for c in ws[2] if c.value == "=1+1"] == ["s"]


def test_empty_export_is_a_valid_template():
    parsed = parse_workbook(build_workbook({}))
    assert parsed.errors == [] and not any(parsed.rows.values())


def test_hand_written_sheet_in_any_order_with_spanish_values():
    parsed = parse_workbook(
        workbook(
            "VENTAS",
            ["ticker", "FECHA", "Titulos", "Precio", "cambio usd-eur", "N.º de orden", "Importe bruto", "Otra"],
            ["MSFT", "31/12/2025", "1.234,5", 415.2, "0,92", 12345.0, "1,234.56", "x"],
            [None, None, None, None, None, None, None, None],
            ["AAPL", datetime(2026, 1, 2), 3, "100", 1, None, None, None],
        )
    )
    assert parsed.errors == []
    (first_row, first), (second_row, second) = parsed.rows["sells"]
    assert (first_row, second_row) == (2, 4)
    assert first["trade_date"] == date(2025, 12, 31)
    assert (first["shares"], first["price"], first["fx_rate"]) == (D("1234.5"), D("415.2"), D("0.92"))
    assert (first["order_number"], first["amount_eur"]) == ("12345", D("1234.56"))
    assert second["trade_date"] == date(2026, 1, 2) and second["amount_eur"] is None


def test_errors_name_sheet_row_and_column():
    parsed = parse_workbook(
        workbook("Dividendos", ["Fecha", "Ticker", "Títulos", "Bruto (€)"], ["ayer", "MSFT", None, "abc"])
    )
    assert parsed.rows["dividends"] == []
    assert parsed.errors == [
        "Dividendos, fila 2: «Fecha» no es una fecha. Usa el formato 31/12/2026.",
        "Dividendos, fila 2: «Títulos» es obligatorio.",
        "Dividendos, fila 2: «Bruto (€)» no es un número.",
    ]


def test_missing_columns_are_reported_once():
    parsed = parse_workbook(workbook("Ventas", ["Fecha", "Ticker"], ["01/01/2026", "MSFT"]))
    assert parsed.errors == ["Ventas: faltan las columnas Títulos, Precio (acciones en USD, ETFs en €)."]


def test_broker_headers_are_understood():
    parsed = parse_workbook(
        workbook(
            "Compras",
            ["FECHA", "TÍTULOS", "VALOR", "ISIN", "TICKET_SYMBOL", "MERCADO", "PRECIO", "IMPORTE_OPERACION", "IMPORTE_TOTAL", "COMISION", "TIPO"],
            ["10/02/2026", 10, "iShares Core", "IE00B4L5Y983", "IWDA", "XETRA", "102,35", 1023.5, 1026.5, 3, "ETF"],
        )
    )
    assert parsed.errors == []
    [(_, row)] = parsed.rows["buys"]
    assert (row["ticker"], row["name"], row["market"]) == ("IWDA", "iShares Core", "XETRA")
    assert (row["price"], row["amount_eur"], row["total_eur"]) == (D("102.35"), D("1023.50"), D("1026.50"))
    assert row["fx_rate"] is None


@pytest.mark.parametrize("header", ["Ticker symbol", "TICKER_SYMBOL", "Ticker", "TICKET_SYMBOL"])
def test_ticker_headers_old_and_new(header):
    parsed = parse_workbook(
        workbook("Ventas", ["Fecha", header, "Títulos", "Precio"], ["01/01/2026", "MSFT", 1, 100])
    )
    assert parsed.errors == [] and parsed.rows["sells"][0][1]["ticker"] == "MSFT"


@pytest.mark.parametrize("content", [b"", b"hola", workbook("Hoja1", ["Fecha"])])
def test_unusable_files(content):
    with pytest.raises(WorkbookError):
        parse_workbook(content)
