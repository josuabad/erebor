"""End-to-end check of the backups: makes, damages, expires and restores copies. Standard library only.

    python scripts/backup_test.py

It needs Docker and never touches the real app: it starts its own stack (project erebor-backup-test, port
18090) with random passwords, made-up data and a temporary backups folder, and removes it at the end.
"""

import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from http.cookiejar import CookieJar
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
PROJECT, PORT = "erebor-backup-test", "18090"
QUIET = 8
API = "/api/portfolio"
PASSWORD = "clave-inventada-1"


class Stack:
    def __init__(self, folder: Path) -> None:
        self.copies = folder / "backups"
        self.copies.mkdir()
        self.env_file = folder / "test.env"
        self.new_secrets()

    def new_secrets(self) -> None:
        names = ("POSTGRES_PASSWORD", "AUTH_DB_PASSWORD", "PORTFOLIO_DB_PASSWORD", "JWT_SECRET", "INTERNAL_API_KEY")
        lines = [f"{name}={secrets.token_urlsafe(24)}" for name in names]
        lines += [
            f"EREBOR_PORT={PORT}", "POSTGRES_USER=erebor_admin", "ADMIN_USERNAME=admin", f"ADMIN_PASSWORD={PASSWORD}",
            f"BACKUP_DIR={self.copies.as_posix()}", "BACKUP_POLL_SECONDS=1", f"BACKUP_QUIET_SECONDS={QUIET}", "BACKUP_MAX_WAIT_SECONDS=60",
        ]
        self.env_file.write_text("\n".join(lines) + "\n", encoding="utf-8")

    def compose(self, *args: str, ok: bool = True) -> str:
        # Variables of the shell win over the file, so none that could point to the real stack is passed on.
        env = {k: v for k, v in os.environ.items() if not re.match(r"BACKUP_|EREBOR_|COMPOSE_|POSTGRES_|ADMIN_", k)}
        env["MSYS_NO_PATHCONV"] = "1"
        run = subprocess.run(
            ["docker", "compose", "-p", PROJECT, "--env-file", str(self.env_file), *args],
            cwd=ROOT, env=env, capture_output=True, text=True, encoding="utf-8",
        )
        if ok and run.returncode:
            raise AssertionError(f"docker compose {' '.join(args)}\n{run.stdout}{run.stderr}")
        return f"{run.returncode}\n{run.stdout}{run.stderr}"

    def script(self, *args: str, ok: bool = True) -> str:
        return self.compose("exec", "-T", "backup", "sh", *args, ok=ok)

    def restart_app(self) -> None:
        self.compose("restart", "auth", "portfolio")
        end = time.monotonic() + 60
        for path in ("/api/auth/me", f"{API}/buys"):  # Quicker than waiting for the next health check.
            while True:
                try:
                    urllib.request.urlopen(f"http://localhost:{PORT}{path}", timeout=5)
                except urllib.error.HTTPError as error:
                    if error.code == 401:  # It answers, and asks to log in.
                        break
                except OSError:
                    pass
                if time.monotonic() > end:
                    raise AssertionError(f"{path} does not answer after the restart")
                time.sleep(0.5)

    def files(self, kind: str = "") -> list[str]:
        return sorted(p.name for p in self.copies.glob(f"erebor-*{kind}.tar"))

    def wait_copy(self, before: list[str], seconds: float) -> str:
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            new = [f for f in self.files() if f not in before]
            if new:
                return new[-1]
            time.sleep(0.5)
        logs = self.compose("logs", "--tail", "15", "backup")
        raise AssertionError(f"no copy after {seconds} s\n{logs}")


class Client:
    def __init__(self, user: str) -> None:
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))
        self("POST", "/api/auth/login", {"username": user, "password": PASSWORD})

    def __call__(self, method: str, path: str, body: dict | None = None):
        request = urllib.request.Request(
            f"http://localhost:{PORT}{path}", method=method, headers={"Content-Type": "application/json"},
            data=json.dumps(body).encode() if body is not None else None,
        )
        with self.opener.open(request, timeout=20) as response:
            raw = response.read()
        return json.loads(raw) if raw else None


def snapshot(user: str) -> dict:
    client = Client(user)
    return {p: client("GET", f"{API}/{p}") for p in ("buys", "sells", "dividends", "instruments", "summary", "tax/2025")}


def check(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)
    print(f"  ok  {message}", flush=True)


def run(stack: Stack) -> None:
    stack.compose("up", "-d", "--build", "--wait")
    stack.wait_copy([], 30)
    check(len(stack.files("mensual")) == 1, "monthly copy on the first start")

    before = stack.files()
    admin = Client("admin")
    for user in ("ana", "luis"):
        admin("POST", "/api/auth/users", {"username": user, "display_name": user, "password": PASSWORD})
    ana = Client("ana")
    buy = {
        "kind": "STOCK", "ticker": "MSFT", "trade_date": "2025-01-10", "shares": "10.12345678", "price": "100.5",
        "fx_rate": "0.92345678", "amount_eur": "920.00", "total_eur": "925.00", "notes": "Año, ñandú y €\nlínea 2",
    }
    first = ana("POST", f"{API}/buys", buy)
    second = ana("POST", f"{API}/buys", {**buy, "ticker": "KO"})
    asset = first["instrument"]["id"]
    sale = {"instrument_id": asset, "trade_date": "2025-06-10", "shares": "4", "price": "120", "fx_rate": "0.9",
            "amount_eur": "432.00", "total_eur": "427.00"}
    ana("POST", f"{API}/sells", sale)
    ana("POST", f"{API}/dividends", {
        "instrument_id": asset, "pay_date": "2025-03-12", "shares": "10", "gross_eur": "7.50", "net_eur": "5.42",
        "withholding_origin_eur": "1.13", "withholding_dest_eur": "0.95"})
    good = stack.wait_copy(before, QUIET + 25)
    check(good.endswith("-cambio.tar") and len(stack.files()) == len(before) + 1, "a burst of changes makes one copy")
    original = snapshot("ana")

    before = stack.files()
    time.sleep(QUIET + 6)
    check(stack.files() == before, "logging in makes no copy")

    ana("PUT", f"{API}/buys/{first['id']}", {**buy, "amount_eur": "92.00", "total_eur": "92.50"})
    stack.wait_copy(before, QUIET + 25)
    check(True, "editing an amount makes a copy")
    before = stack.files()
    ana("PATCH", f"{API}/instruments/{asset}", {"treaty_rate": "0.10"})
    stack.wait_copy(before, QUIET + 25)
    check(True, "changing the treaty rate of an asset makes a copy")
    before = stack.files()
    ana("DELETE", f"{API}/buys/{second['id']}")
    time.sleep(2)
    ana("POST", "/api/auth/logout")
    started = time.monotonic()
    stack.wait_copy(before, QUIET + 25)
    check(time.monotonic() - started < QUIET - 2, "logging out copies what was pending (a deletion) at once")

    check("copia verificada" in stack.script("/app/backup.sh", "now") and len(stack.files("manual")) == 1, "copy on demand")

    changed = snapshot("ana")
    whole = (stack.copies / good).read_bytes()
    flipped = bytearray(whole)
    flipped[whole.rindex(b"PGDMP") + 9000] ^= 0xFF
    (stack.copies / "erebor-20250101T000000Z-manual.tar").write_bytes(flipped)
    (stack.copies / "erebor-20250102T000000Z-manual.tar").write_bytes(whole[: len(whole) * 95 // 100])
    for name, what in (("20250101", "one byte changed"), ("20250102", "cut at 95 %")):
        out = stack.script("/app/restore.sh", f"erebor-{name}T000000Z-manual.tar", ok=False)
        check(out.startswith("1\n") and "No se ha cambiado nada" in out, f"damaged copy rejected: {what}")
    check(snapshot("ana") == changed, "a rejected copy leaves the data as it was")

    out = stack.script("/app/restore.sh", good)
    stack.restart_app()
    check(snapshot("ana") == original, "restoring brings back every operation and the tax report")
    check(len(stack.files("antes-de-restaurar")) == 1, "the data before the restore was copied")
    check(Client("ana")("POST", f"{API}/sells", {**sale, "shares": "1"})["shares"] is not None, "new operations can be saved")

    # A pair of files of the previous format.
    for part in ("auth", "portfolio"):
        stack.compose("exec", "-T", "backup", "sh", "-c",
                      f"PGPASSWORD=$POSTGRES_PASSWORD pg_dump -h db -U $POSTGRES_USER -Fc -f /backups/erebor_{part}-20261221-214623.dump erebor_{part}")
    older = snapshot("ana")

    # Expiry: twelve old copies, the oldest one with more operations than the current data.
    with_ops = stack.files("manual")[-1]
    names = [f"erebor-202401{day:02}T000000Z-cambio.tar" for day in range(1, 13)]
    for name in names[1:]:
        shutil.copy(stack.copies / with_ops, stack.copies / name)
    shutil.copy(stack.copies / good, stack.copies / names[0])

    print("  ..  new computer: empty volume and other passwords", flush=True)
    stack.compose("down", "-v")
    stack.new_secrets()
    before = stack.files()
    stack.compose("up", "-d", "--wait")
    stack.wait_copy(before, 30)
    check(set(before) <= set(stack.files()), "an empty database deletes no copy with operations")
    stack.script("/app/restore.sh", "20261221-214623")
    stack.restart_app()
    check(snapshot("ana") == older, "a pair of the previous format is restored on a new computer")
    out = stack.script("/app/restore.sh", good)
    stack.restart_app()
    check(snapshot("ana") == original, "a .tar is restored on a new computer")
    before = set(stack.files())
    stack.script("/app/backup.sh", "now")
    after = set(stack.files())
    gone = before - after
    check(0 < len(gone) <= len(after - before) and gone < set(names), "each copy deletes one expired copy at most")

    before = stack.files()
    stack.compose("stop", "db")
    check(stack.script("/app/backup.sh", "now", ok=False).startswith("1\n") and stack.files() == before,
          "without a database the copy fails and leaves no file")
    leftovers = [p.name for p in stack.copies.iterdir() if p.name.endswith(".tmp")]
    check(not leftovers, "no temporary files are left")


def main() -> None:
    folder = Path(tempfile.mkdtemp(prefix="erebor-backup-test-"))
    stack = Stack(folder)
    try:
        run(stack)
        print("\nTodo correcto.")
    finally:
        stack.compose("down", "-v", "--rmi", "local", ok=False)
        shutil.rmtree(folder, ignore_errors=True)


if __name__ == "__main__":
    main()
