"""Excel workbook <-> plain rows. No database access: see routers/excel.py for the import rules.

The same columns are written and read, so an exported file can be imported back. Cells are
converted here (dates, Spanish or English decimals); business rules are checked by the schemas.
"""

import re
import unicodedata
import zipfile
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from io import BytesIO
from typing import Literal

from openpyxl import Workbook, load_workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

ColumnType = Literal["date", "text", "quantity", "money"]
MAX_UNCOMPRESSED = 50 * 1024 * 1024


@dataclass(frozen=True)
class Column:
    field: str
    header: str
    type: ColumnType = "text"
    width: int = 14
    required: bool = False
    aliases: tuple[str, ...] = ()  # other headers accepted when reading


# The aliases are the headers of brokers' statements.
_TICKER = Column("ticker", "Ticker symbol", width=14, required=True, aliases=("Ticker", "Ticket symbol"))
_NAME = Column("name", "Nombre", width=32, aliases=("Valor",))
_TRADE = (
    Column("order_number", "Nº de orden", width=20),
    Column("shares", "Títulos", "quantity", required=True),
    Column("price", "Precio (acciones en USD, ETFs en €)", "quantity", 34, required=True),
    # Required for stocks only: checked on import, where the kind is known.
    Column("fx_rate", "Cambio USD-EUR", "quantity", 16),
)
_NOTES = Column("notes", "Notas", width=36)

SHEETS: dict[str, tuple[str, tuple[Column, ...]]] = {
    "buys": (
        "Compras",
        (
            Column("trade_date", "Fecha", "date", required=True),
            Column("kind", "Tipo", width=10, required=True),
            _TICKER,
            Column("isin", "ISIN", width=16),
            _NAME,
            Column("market", "Mercado", width=20),
            *_TRADE,
            Column("amount_eur", "Importe (€)", "money", aliases=("Importe operación",)),
            Column("total_eur", "Total con comisiones (€)", "money", 24, aliases=("Importe total",)),
            _NOTES,
        ),
    ),
    "sells": (
        "Ventas",
        (
            Column("trade_date", "Fecha", "date", required=True),
            _TICKER,
            *_TRADE,
            Column("amount_eur", "Importe bruto (€)", "money", 18),
            Column("total_eur", "Neto recibido (€)", "money", 18),
            _NOTES,
        ),
    ),
    "dividends": (
        "Dividendos",
        (
            Column("pay_date", "Fecha", "date", required=True),
            _TICKER,
            Column("shares", "Títulos", "quantity", required=True),
            Column("gross_eur", "Bruto (€)", "money", required=True),
            Column("withholding_origin_eur", "Retención en origen (€)", "money", 23),
            Column("withholding_dest_eur", "Retención en España (€)", "money", 23),
            Column("net_eur", "Neto (€)", "money"),
            _NOTES,
        ),
    ),
    # Only used to create assets that are not in the portfolio yet.
    "instruments": (
        "Activos",
        (
            _TICKER,
            Column("kind", "Tipo", width=10, required=True),
            Column("isin", "ISIN", width=16),
            _NAME,
            Column("country", "País", width=8),
            Column("treaty_pct", "Límite del convenio (%)", "quantity", 23),
        ),
    ),
}

_FORMATS = {"date": "dd/mm/yyyy", "text": "@", "quantity": "#,##0.########", "money": "#,##0.00"}
_STEPS = {"quantity": Decimal("0.00000001"), "money": Decimal("0.01")}


def column_label(sheet: str, name: str) -> str:
    return next((c.header for c in SHEETS[sheet][1] if c.field == name), name)


# --------------------------------------------------------------------------- write


def build_workbook(data: dict[str, Iterable[dict]]) -> bytes:
    wb = Workbook()
    wb.remove(wb.active)
    for key, (title, columns) in SHEETS.items():
        ws = wb.create_sheet(title)
        ws.freeze_panes = "A2"
        for index, col in enumerate(columns, 1):
            cell = ws.cell(1, index, col.header)
            cell.font = Font(bold=True)
            cell.fill = PatternFill("solid", fgColor="F2EEE6")
            cell.alignment = Alignment(vertical="center")
            ws.column_dimensions[get_column_letter(index)].width = col.width
        last = 1
        for last, row in enumerate(data.get(key, ()), 2):
            for index, col in enumerate(columns, 1):
                value = row.get(col.field)
                if value is None:
                    continue
                if isinstance(value, str):
                    value = ILLEGAL_CHARACTERS_RE.sub("", value)
                cell = ws.cell(last, index, value)
                cell.number_format = _FORMATS[col.type]
                if col.type == "text":
                    cell.data_type = "s"  # A note such as "=1+1" is text, never a formula.
        ws.auto_filter.ref = f"A1:{get_column_letter(len(columns))}{last}"
    out = BytesIO()
    wb.save(out)
    return out.getvalue()


# --------------------------------------------------------------------------- read


class WorkbookError(ValueError):
    """The file as a whole cannot be read."""


@dataclass
class ParsedWorkbook:
    # Sheet key -> (Excel row number, values by field)
    rows: dict[str, list[tuple[int, dict]]] = field(default_factory=lambda: {key: [] for key in SHEETS})
    errors: list[str] = field(default_factory=list)


def _slug(value: object) -> str:
    """'Precio (USD)' -> 'precio': headers match whatever their accents, case or unit."""
    text = re.sub(r"\(.*?\)", "", str(value or ""))
    text = unicodedata.normalize("NFKD", text).lower()
    return re.sub(r"[^a-z0-9]", "", text)


def _parse_date(value: object) -> date:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value).strip()
    for fmt in ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%d.%m.%Y"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    raise ValueError("no es una fecha. Usa el formato 31/12/2026.")


def _parse_decimal(value: object, step: Decimal) -> Decimal:
    if isinstance(value, bool):
        raise ValueError("no es un número.")
    # repr of a float is its shortest exact form: 0.1, not 0.1000000000000000055.
    text = repr(value) if isinstance(value, float) else str(value)
    if isinstance(value, str):
        text = re.sub(r"[\s€$%]", "", text)
        if "," in text and "." in text:
            # The later separator is the decimal one.
            decimal_comma = text.rfind(",") > text.rfind(".")
            text = text.replace(".", "").replace(",", ".") if decimal_comma else text.replace(",", "")
        else:
            text = text.replace(",", ".")
    try:
        number = Decimal(text)
        if not number.is_finite():
            raise InvalidOperation
        return number.quantize(step, rounding=ROUND_HALF_UP)
    except InvalidOperation:
        raise ValueError("no es un número.") from None


def _parse_text(value: object) -> str:
    # Excel turns order numbers and numeric tickers into floats: 12345.0 -> "12345".
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value).strip()


def _convert(value: object, col: Column) -> object:
    if value is None or (isinstance(value, str) and not value.strip()):
        if col.required:
            raise ValueError("es obligatorio.")
        return None
    if col.type == "date":
        return _parse_date(value)
    if col.type == "text":
        return _parse_text(value)
    return _parse_decimal(value, _STEPS[col.type])


def parse_workbook(content: bytes) -> ParsedWorkbook:
    try:
        with zipfile.ZipFile(BytesIO(content)) as archive:
            if sum(item.file_size for item in archive.infolist()) > MAX_UNCOMPRESSED:
                raise WorkbookError("El archivo es demasiado grande.")
        wb = load_workbook(BytesIO(content), read_only=True, data_only=True)
    except WorkbookError:
        raise
    except Exception as exc:  # openpyxl raises many different types on damaged files
        raise WorkbookError("No se puede leer el archivo. Tiene que ser un Excel .xlsx (no .xls ni .csv).") from exc

    parsed = ParsedWorkbook()
    by_title = {_slug(ws.title): ws for ws in wb.worksheets}
    if not any(_slug(SHEETS[key][0]) in by_title for key in ("buys", "sells", "dividends")):
        raise WorkbookError("El Excel no tiene ninguna hoja llamada Compras, Ventas o Dividendos.")

    for key, (title, columns) in SHEETS.items():
        ws = by_title.get(_slug(title))
        if ws is None:
            continue
        ws.reset_dimensions()  # Some programs save wrong sheet dimensions.
        positions: dict[str, int] | None = None
        for number, cells in enumerate(ws.iter_rows(values_only=True), 1):
            if all(c is None or (isinstance(c, str) and not c.strip()) for c in cells):
                continue
            if positions is None:
                headers = [_slug(c) for c in cells]
                positions = {}
                for c in columns:
                    found = next((s for s in map(_slug, (c.header, *c.aliases)) if s in headers), None)
                    if found is not None:
                        positions[c.field] = headers.index(found)
                missing = [c.header for c in columns if c.required and c.field not in positions]
                if missing:
                    parsed.errors.append(f"{title}: faltan las columnas {', '.join(missing)}.")
                    break
                continue
            values: dict = {}
            failed = False
            for col in columns:
                index = positions.get(col.field)
                raw = cells[index] if index is not None and index < len(cells) else None
                try:
                    values[col.field] = _convert(raw, col)
                except ValueError as exc:
                    parsed.errors.append(f"{title}, fila {number}: «{col.header}» {exc}")
                    failed = True
            if not failed:
                parsed.rows[key].append((number, values))
    wb.close()
    return parsed
