"""Static fiscal reference data."""

import re
from decimal import Decimal

# Maximum withholding on portfolio dividends allowed by Spain's tax treaties. Above it the
# excess must be reclaimed from the source country, it is not deductible in Spain.
# The user can override it per instrument. Unknown countries fall back to 15 %.
TREATY_RATES: dict[str, Decimal] = {
    "US": Decimal("0.15"),
    "IE": Decimal("0.15"),
    "DE": Decimal("0.15"),
    "FR": Decimal("0.15"),
    "NL": Decimal("0.15"),
    "CH": Decimal("0.15"),
    "IT": Decimal("0.15"),
    "BE": Decimal("0.15"),
    "LU": Decimal("0.15"),
    "PT": Decimal("0.15"),
    "AT": Decimal("0.15"),
    "DK": Decimal("0.15"),
    "SE": Decimal("0.15"),
    "NO": Decimal("0.15"),
    "FI": Decimal("0.15"),
    "CA": Decimal("0.15"),
    "AU": Decimal("0.15"),
    "GB": Decimal("0.10"),
    "ES": Decimal("0"),
}
DEFAULT_TREATY_RATE = Decimal("0.15")

COUNTRY_NAMES: dict[str, str] = {
    "US": "Estados Unidos",
    "IE": "Irlanda",
    "DE": "Alemania",
    "FR": "Francia",
    "NL": "Países Bajos",
    "CH": "Suiza",
    "IT": "Italia",
    "BE": "Bélgica",
    "LU": "Luxemburgo",
    "PT": "Portugal",
    "AT": "Austria",
    "DK": "Dinamarca",
    "SE": "Suecia",
    "NO": "Noruega",
    "FI": "Finlandia",
    "CA": "Canadá",
    "AU": "Australia",
    "GB": "Reino Unido",
    "ES": "España",
}


def treaty_rate_for(country: str) -> Decimal:
    return TREATY_RATES.get(country.upper(), DEFAULT_TREATY_RATE)


_ISIN_RE = re.compile(r"^[A-Z]{2}[A-Z0-9]{9}[0-9]$")


def isin_is_valid(isin: str) -> bool:
    """ISO 6166 check digit (Luhn over the letters expanded to numbers)."""
    if not _ISIN_RE.match(isin):
        return False
    digits = "".join(str(int(c, 36)) for c in isin[:-1])
    total = 0
    for i, ch in enumerate(reversed(digits)):
        n = int(ch)
        if i % 2 == 0:
            n *= 2
            if n > 9:
                n -= 9
        total += n
    return (10 - total % 10) % 10 == int(isin[-1])


# Thresholds worth surfacing to the user.
MODELO_720_THRESHOLD = Decimal("50000")
