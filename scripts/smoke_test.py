"""End-to-end check of the EREBOR API. Standard library only.

Usage:
    python scripts/smoke_test.py http://localhost:8080 admin <password>

Creates a throwaway user, registers operations as that user, checks the fiscal maths and
deletes the user (and its data) at the end.
"""

import json
import sys
import urllib.error
import urllib.request
import uuid
from http.cookiejar import CookieJar

BASE = sys.argv[1].rstrip("/") if len(sys.argv) > 1 else "http://localhost:8080"
ADMIN, ADMIN_PASSWORD = (sys.argv[2], sys.argv[3]) if len(sys.argv) > 3 else ("admin", "")


class Client:
    def __init__(self) -> None:
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))

    def call(self, method: str, path: str, body: dict | None = None, expect: int | None = None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(BASE + path, data=data, method=method, headers={"Content-Type": "application/json"})
        try:
            with self.opener.open(req) as resp:
                status, raw = resp.status, resp.read()
        except urllib.error.HTTPError as err:
            status, raw = err.code, err.read()
        payload = json.loads(raw) if raw else None
        if expect is not None and status != expect:
            raise AssertionError(f"{method} {path} -> {status}, expected {expect}: {payload}")
        return payload

    def raw(self, method: str, path: str, data: bytes | None = None) -> bytes:
        with self.opener.open(urllib.request.Request(BASE + path, data=data, method=method)) as resp:
            return resp.read()


def check(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)
    print(f"  ok  {message}")


def main() -> None:
    admin = Client()
    admin.call("GET", "/api/portfolio/summary", expect=401)
    admin.call("POST", "/api/auth/login", {"username": ADMIN, "password": "wrong"}, expect=401)
    admin.call("POST", "/api/auth/login", {"username": ADMIN, "password": ADMIN_PASSWORD}, expect=200)
    check(admin.call("GET", "/api/auth/me", expect=200)["role"] == "admin", "admin logs in")

    username = f"smoke-{uuid.uuid4().hex[:8]}"
    password = "smoke-test-password-1"
    created = admin.call(
        "POST", "/api/auth/users", {"username": username, "display_name": "Smoke", "password": password}, expect=201
    )
    user = Client()
    user.call("POST", "/api/auth/login", {"username": username, "password": password}, expect=200)
    user.call("GET", "/api/auth/users", expect=403)
    print("  ok  non-admin cannot list users")

    try:
        empty = user.call("GET", "/api/portfolio/summary", expect=200)
        check(empty["quarters"] == [] and empty["totals"]["earned_total"] == "0.00", "empty portfolio has no quarters")

        buy = {
            "kind": "STOCK", "ticker": "msft", "name": "Microsoft", "trade_date": "2024-01-10", "shares": "6", "price": "100",
            "fx_rate": "0.92", "amount_eur": "552.00", "total_eur": "555.00", "order_number": "ORD-1",
        }
        for missing in ("name", "order_number"):
            user.call("POST", "/api/portfolio/buys", {**buy, missing: " "}, expect=422)
        print("  ok  a buy without name or order number is rejected")
        b1 = user.call("POST", "/api/portfolio/buys", buy, expect=201)
        check(b1["instrument"]["ticker"] == "MSFT" and b1["fees_eur"] == "3.00", "stock buy registered")
        check(b1["order_number"] == "ORD-1", "order number saved")
        b2 = user.call(
            "POST", "/api/portfolio/buys",
            {**buy, "trade_date": "2024-02-10", "shares": "4", "amount_eur": "368.00", "total_eur": "370.00"}, expect=201,
        )

        user.call("POST", "/api/portfolio/buys", {**buy, "kind": "ETF", "isin": "IE00B4L5Y983"}, expect=409)
        print("  ok  same ticker with another kind is rejected")
        user.call("POST", "/api/portfolio/buys", {**buy, "kind": "ETF", "ticker": "IWDA"}, expect=422)
        print("  ok  ETF without ISIN is rejected")
        etf = user.call(
            "POST", "/api/portfolio/buys",
            {**buy, "kind": "ETF", "ticker": "IWDA", "isin": "IE00B4L5Y983", "market": "Xetra", "shares": "10",
             "price": "92", "fx_rate": "1", "amount_eur": "920.00", "total_eur": "925.00"},
            expect=201,
        )
        check(etf["instrument"]["country"] == "IE", "ETF country taken from ISIN")
        check(etf["market"] == "Xetra", "ETF market saved")

        iid = b1["instrument"]["id"]
        user.call(
            "POST", "/api/portfolio/sells",
            {"instrument_id": iid, "trade_date": "2024-06-10", "shares": "11", "price": "120", "fx_rate": "0.92",
             "amount_eur": "1214.40", "total_eur": "1209.40"},
            expect=409,
        )
        print("  ok  overselling is rejected")
        lots = user.call("GET", f"/api/portfolio/instruments/{iid}/lots?on=2025-06-10", expect=200)["lots"]
        check([lot["buy_id"] for lot in lots] == [b1["id"], b2["id"]], "purchases to sell, oldest first")
        lots = user.call("GET", f"/api/portfolio/instruments/{iid}/lots?on=2024-02-01", expect=200)["lots"]
        check([lot["buy_id"] for lot in lots] == [b1["id"]], "a past sale cannot use later purchases")
        body = {"instrument_id": iid, "trade_date": "2025-06-10", "shares": "6", "price": "114.26", "fx_rate": "0.90",
                "amount_eur": "617.00", "total_eur": "612.00"}
        for shares in ("4", "5", "7"):
            user.call("POST", "/api/portfolio/sells", {**body, "shares": shares}, expect=409)
        print("  ok  a sale of part of a purchase is rejected")
        sale = user.call("POST", "/api/portfolio/sells", body, expect=201)
        check(sale["cost_eur"] == "555.00" and sale["gain_eur"] == "57.00", "FIFO gain = 612 - 555 = 57")
        path = f"/api/portfolio/sells/{sale['id']}"
        lots = user.call("GET", f"/api/portfolio/instruments/{iid}/lots?on=2025-06-10&sell={sale['id']}", expect=200)["lots"]
        check([lot["shares"][0] for lot in lots] == ["6", "4"], "editing a sale offers its purchases again")
        check(user.call("PUT", path, {**body, "shares": "10"}, expect=200)["cost_eur"] == "925.00", "a sale of two purchases")
        user.call("PUT", path, {**body, "shares": "7"}, expect=409)
        user.call("PUT", path, body, expect=200)
        # With 8 shares in the first purchase, the sale of 6 is like the partial ones registered in older versions.
        user.call("PUT", f"/api/portfolio/buys/{b1['id']}", {**buy, "shares": "8"}, expect=200)
        user.call("PUT", path, {**body, "notes": "x"}, expect=200)
        user.call("PUT", path, {**body, "shares": "5"}, expect=409)
        user.call("PUT", f"/api/portfolio/buys/{b1['id']}", buy, expect=200)
        user.call("PUT", path, body, expect=200)
        print("  ok  an old partial sale can be edited, but not its shares")

        user.call("DELETE", f"/api/portfolio/buys/{b1['id']}", expect=409)
        print("  ok  deleting a buy a sale depends on is rejected")

        user.call(
            "POST", "/api/portfolio/dividends",
            {"instrument_id": iid, "pay_date": "2025-03-12", "shares": "10", "gross_eur": "7.50",
             "net_eur": "5.42", "withholding_origin_eur": "1.13", "withholding_dest_eur": "0.95"},
            expect=201,
        )
        report = user.call("GET", "/api/portfolio/tax/2025", expect=200)
        check(report["sales_totals"]["STOCK"]["computable"] == "57.00", "tax report gains")
        check(report["dividends_totals"]["gross"] == "7.50", "tax report dividends")
        check(report["estimate"]["savings_base"] == "64.50", "savings base = 57 + 7.50")
        summary = user.call("GET", "/api/portfolio/summary", expect=200)
        check(summary["totals"]["positions"] == 2, "summary lists both positions")
        quarters = {(q["year"], q["quarter"]): q for q in summary["quarters"]}
        check(quarters[2024, 1]["invested_eur"] == "1850.00", "quarterly investment adds every buy")
        check(
            quarters[2025, 2]["earned_eur"] == "57.00" and quarters[2025, 1]["earned_eur"] == "5.42",
            "quarterly earnings: sale gain and net dividend",
        )
        check(summary["totals"]["earned_total"] == "62.42", "total earned = 57 + 5.42")
        detail = user.call("GET", f"/api/portfolio/instruments/{iid}/detail", expect=200)
        check(detail["shares"] == "4", "instrument detail holds 4 shares")
        holdings = user.call("GET", "/api/portfolio/holdings?on=2024-03-01", expect=200)
        check(holdings.get(str(iid)) == "10.00000000" or holdings.get(str(iid)) == "10", "holdings on a date")

        only = user.call("GET", f"/api/portfolio/summary?instrument={iid}", expect=200)
        check(
            only["totals"]["invested_eur"] == "370.00" and only["totals"]["earned_total"] == "62.42"
            and only["totals"]["fees_eur"] == "10.00" and only["totals"]["weight"] == "0.2857",
            "summary filtered by one asset",
        )
        etfs = user.call("GET", "/api/portfolio/summary?kind=ETF", expect=200)
        check([p["instrument"]["ticker"] for p in etfs["positions"]] == ["IWDA"], "summary filtered by kind")

        exported = user.raw("GET", "/api/portfolio/export")
        report = json.loads(user.raw("POST", "/api/portfolio/import", exported))
        check(
            report["added"] == {"buys": 0, "sells": 0, "dividends": 0}
            and report["skipped"] == {"buys": 3, "sells": 1, "dividends": 1} and not report["errors"],
            "importing your own export adds nothing",
        )
        before = user.call("GET", "/api/portfolio/tax/2025", expect=200)["estimate"]
        for kind in ("dividends", "sells", "buys"):
            for op in user.call("GET", f"/api/portfolio/{kind}", expect=200):
                user.call("DELETE", f"/api/portfolio/{kind}/{op['id']}", expect=204)
        preview = json.loads(user.raw("POST", "/api/portfolio/import?dry_run=true", exported))
        check(preview["added"] == {"buys": 3, "sells": 1, "dividends": 1}, "import preview counts the operations")
        check(user.call("GET", "/api/portfolio/buys", expect=200) == [], "import preview saves nothing")
        user.raw("POST", "/api/portfolio/import", exported)
        check(user.call("GET", "/api/portfolio/tax/2025", expect=200)["estimate"] == before, "export and import round trip")

        # A loss of December with a repurchase in January belongs to the year the new shares are sold.
        late = {**buy, "ticker": "LATE", "shares": "100", "price": "50", "fx_rate": "1", "order_number": "ORD-2"}
        first = user.call(
            "POST", "/api/portfolio/buys",
            {**late, "trade_date": "2023-01-10", "amount_eur": "5000", "total_eur": "5000"}, expect=201,
        )
        user.call(
            "POST", "/api/portfolio/buys",
            {**late, "trade_date": "2024-01-20", "amount_eur": "4100", "total_eur": "4100"}, expect=201,
        )
        for day, amount in (("2023-12-15", "4000"), ("2024-06-01", "4500")):
            user.call(
                "POST", "/api/portfolio/sells",
                {"instrument_id": first["instrument"]["id"], "trade_date": day, "shares": "100", "price": "40",
                 "fx_rate": "1", "amount_eur": amount, "total_eur": amount},
                expect=201,
            )
        tax = {y: user.call("GET", f"/api/portfolio/tax/{y}", expect=200) for y in (2023, 2024)}
        check(
            tax[2023]["sales_totals"]["STOCK"]["computable"] == "0.00"
            and tax[2023]["pending_deferred_loss_eur"] == "1000.00"
            and tax[2024]["sales_totals"]["STOCK"]["computable"] == "-600.00"
            and tax[2024]["pending_deferred_loss_eur"] == "0.00",
            "a repurchase in January defers a loss of December, counted once",
        )

        # Data is per user: the admin sees nothing of it.
        check(admin.call("GET", "/api/portfolio/buys", expect=200) == [], "portfolios are isolated per user")
    finally:
        admin.call("DELETE", f"/api/auth/users/{created['id']}", expect=204)
        print("  ok  test user and its data deleted")
    user.call("GET", "/api/auth/me", expect=401)
    print("\nTodo correcto.")


if __name__ == "__main__":
    main()
