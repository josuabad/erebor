"""End-to-end check of the backups: makes, damages, expires and restores copies. Standard library only.

    python scripts/backup_test.py             both parts, at the same time
    python scripts/backup_test.py terminal    the scripts that run in a terminal, and the automatic copies
    python scripts/backup_test.py app         what is asked for in the app, notices, Excel files and OneDrive

It needs Docker and never touches the real app: each part starts its own stack (projects erebor-backup-test
and erebor-backup-test-app, ports 18090 and 18091) with random passwords, made-up data and a temporary backups
folder, and removes it at the end.
"""

import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import traceback
import urllib.error
import urllib.request
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from http.cookiejar import CookieJar
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent.parent
QUIET = 8
API = "/api/portfolio"
PASSWORD = "clave-inventada-1"


class Stack:
    def __init__(self, folder: Path, project: str, port: int, extra: dict[str, int] | None = None) -> None:
        self.project, self.base, self.port = project, f"http://localhost:{port}", port
        self.extra = extra or {}
        self.copies = folder / "backups"
        self.copies.mkdir()
        self.env_file = folder / "test.env"
        self.new_secrets()

    def new_secrets(self) -> None:
        names = ("POSTGRES_PASSWORD", "AUTH_DB_PASSWORD", "PORTFOLIO_DB_PASSWORD", "JWT_SECRET", "INTERNAL_API_KEY")
        lines = [f"{name}={secrets.token_urlsafe(24)}" for name in names]
        lines += [
            f"EREBOR_PORT={self.port}", "POSTGRES_USER=erebor_admin", "ADMIN_USERNAME=admin", f"ADMIN_PASSWORD={PASSWORD}",
            f"BACKUP_DIR={self.copies.as_posix()}", "BACKUP_POLL_SECONDS=1", f"BACKUP_QUIET_SECONDS={QUIET}", "BACKUP_MAX_WAIT_SECONDS=60",
            *(f"{name}={value}" for name, value in self.extra.items()),
        ]
        self.env_file.write_text("\n".join(lines) + "\n", encoding="utf-8")

    def compose(self, *args: str, ok: bool = True) -> str:
        # Variables of the shell win over the file, so none that could point to the real stack is passed on.
        env = {k: v for k, v in os.environ.items() if not re.match(r"BACKUP_|EREBOR_|COMPOSE_|POSTGRES_|ADMIN_", k)}
        env["MSYS_NO_PATHCONV"] = "1"
        run = subprocess.run(
            ["docker", "compose", "-p", self.project, "--env-file", str(self.env_file), *args],
            cwd=ROOT, env=env, capture_output=True, text=True, encoding="utf-8",
        )
        if ok and run.returncode:
            raise AssertionError(f"docker compose {' '.join(args)}\n{run.stdout}{run.stderr}")
        return f"{run.returncode}\n{run.stdout}{run.stderr}"

    def script(self, *args: str, ok: bool = True) -> str:
        return self.compose("exec", "-T", "backup", "sh", *args, ok=ok)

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
    def __init__(self, stack: Stack, user: str) -> None:
        self.base = stack.base
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))
        self("POST", "/api/auth/login", {"username": user, "password": PASSWORD})

    def __call__(self, method: str, path: str, body: dict | None = None):
        request = urllib.request.Request(
            f"{self.base}{path}", method=method, headers={"Content-Type": "application/json"},
            data=json.dumps(body).encode() if body is not None else None,
        )
        with self.opener.open(request, timeout=20) as response:
            raw = response.read()
        return json.loads(raw) if raw else None

    def error(self, method: str, path: str, body: dict | None = None) -> int:
        """The status of a call that must be refused; 0 if it is not."""
        try:
            self(method, path, body)
        except urllib.error.HTTPError as error:
            return error.code
        return 0


def snapshot(stack: Stack, user: str) -> dict:
    client = Client(stack, user)
    return {p: client("GET", f"{API}/{p}") for p in ("buys", "sells", "dividends", "instruments", "summary", "tax/2025")}


def check(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)
    print(f"  ok  {threading.current_thread().name:<8}  {message}", flush=True)


BUY = {
    "kind": "STOCK", "ticker": "MSFT", "name": "Microsoft", "order_number": "ORD-1", "trade_date": "2025-01-10", "shares": "10.12345678", "price": "100.5",
    "fx_rate": "0.92345678", "amount_eur": "920.00", "total_eur": "925.00", "notes": "Año, ñandú y €\nlínea 2",
}


def damaged(path: Path, target: Path, mark: bytes, offset: int) -> None:
    """A copy of `path` with one byte changed, `offset` bytes after the last `mark`."""
    content = bytearray(path.read_bytes())
    content[content.rindex(mark) + offset] ^= 0xFF
    target.write_bytes(content)


def run_terminal(stack: Stack) -> None:
    stack.compose("up", "-d", "--build", "--wait")
    stack.wait_copy([], 30)
    check(len(stack.files("mensual")) == 1, "monthly copy on the first start")

    before = stack.files()
    admin = Client(stack, "admin")
    for user in ("ana", "luis"):
        admin("POST", "/api/auth/users", {"username": user, "display_name": user, "password": PASSWORD})
    ana = Client(stack, "ana")
    buy = BUY
    first = ana("POST", f"{API}/buys", buy)
    second = ana("POST", f"{API}/buys", {**buy, "ticker": "KO"})
    asset = first["instrument"]["id"]
    sale = {"instrument_id": asset, "trade_date": "2025-06-10", "shares": buy["shares"], "price": "120", "fx_rate": "0.9",
            "amount_eur": "432.00", "total_eur": "427.00"}
    ana("POST", f"{API}/sells", sale)
    ana("POST", f"{API}/dividends", {
        "instrument_id": asset, "pay_date": "2025-03-12", "shares": "10", "gross_eur": "7.50", "net_eur": "5.42",
        "withholding_origin_eur": "1.13", "withholding_dest_eur": "0.95"})
    good = stack.wait_copy(before, QUIET + 25)
    check(good.endswith("-cambio.tar") and len(stack.files()) == len(before) + 1, "a burst of changes makes one copy")
    original = snapshot(stack, "ana")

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

    changed = snapshot(stack, "ana")
    whole = (stack.copies / good).read_bytes()
    damaged(stack.copies / good, stack.copies / "erebor-20250101T000000Z-manual.tar", b"PGDMP", 9000)
    (stack.copies / "erebor-20250102T000000Z-manual.tar").write_bytes(whole[: len(whole) * 95 // 100])
    for name, what in (("20250101", "one byte changed"), ("20250102", "cut at 95 %")):
        out = stack.script("/app/restore.sh", f"erebor-{name}T000000Z-manual.tar", ok=False)
        check(out.startswith("1\n") and "No se ha cambiado nada" in out, f"damaged copy rejected: {what}")
    check(snapshot(stack, "ana") == changed, "a rejected copy leaves the data as it was")

    out = stack.script("/app/restore.sh", good)
    check("La app ya funciona" in out, "after a restore, auth and portfolio restart on their own")
    check(snapshot(stack, "ana") == original, "restoring brings back every operation and the tax report")
    check(len(stack.files("antes-de-restaurar")) == 1, "the data before the restore was copied")
    check(Client(stack, "ana")("POST", f"{API}/sells", {**sale, "instrument_id": second["instrument"]["id"]})["shares"] is not None, "new operations can be saved")

    version = "psql -U $POSTGRES_USER -d erebor_portfolio -qAtc \"UPDATE alembic_version SET version_num = '%s' RETURNING 1\""
    current = stack.compose("exec", "-T", "db", "sh", "-c", "psql -U $POSTGRES_USER -d erebor_portfolio -qAtc 'SELECT version_num FROM alembic_version'").split()[1]
    stack.compose("exec", "-T", "db", "sh", "-c", version % "9999")
    stack.script("/app/backup.sh", "now")
    stack.compose("exec", "-T", "db", "sh", "-c", version % current)
    newer = stack.files("manual")[-1]
    out = stack.script("/app/restore.sh", newer, ok=False)
    check(out.startswith("1\n") and "versión más nueva" in out, "a copy of a newer version of EREBOR is refused")
    (stack.copies / newer).unlink()

    # A pair of files of the previous format.
    for part in ("auth", "portfolio"):
        stack.compose("exec", "-T", "backup", "sh", "-c",
                      f"PGPASSWORD=$POSTGRES_PASSWORD pg_dump -h db -U $POSTGRES_USER -Fc -f /backups/erebor_{part}-20261221-214623.dump erebor_{part}")
    older = snapshot(stack, "ana")

    # Expiry: twelve old copies, the oldest one with more operations than the current data.
    with_ops = stack.files("manual")[-1]
    names = [f"erebor-202401{day:02}T000000Z-cambio.tar" for day in range(1, 13)]
    for name in names[1:]:
        shutil.copy(stack.copies / with_ops, stack.copies / name)
    shutil.copy(stack.copies / good, stack.copies / names[0])

    print("  ..  terminal  new computer: empty volume and other passwords", flush=True)
    stack.compose("down", "-v")
    stack.new_secrets()
    before = stack.files()
    stack.compose("up", "-d", "--wait")
    stack.wait_copy(before, 30)
    check(set(before) <= set(stack.files()), "an empty database deletes no copy with operations")
    stack.script("/app/restore.sh", "20261221-214623")
    check(snapshot(stack, "ana") == older, "a pair of the previous format is restored on a new computer")
    out = stack.script("/app/restore.sh", good)
    check(snapshot(stack, "ana") == original, "a .tar is restored on a new computer")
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


def wait_for(condition: Callable[[], object], seconds: float, message: str):
    """Waits until the condition holds. The services may be restarting meanwhile."""
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            value = condition()
        except OSError:
            value = None
        if value:
            print(f"  ok  {threading.current_thread().name:<8}  {message}", flush=True)
            return value
        time.sleep(0.3)
    raise AssertionError(f"{message}: not after {seconds} s")


def run_app(stack: Stack) -> None:
    backups = "/api/auth/backups"
    month = datetime.now(UTC).strftime("%Y-%m")
    excel = stack.copies / "excel" / month

    def status(client: Client) -> dict:
        return client("GET", f"{backups}/status")

    def alerts() -> list[str]:
        return status(admin)["alerts"]

    def finished(request: dict, seconds: float = 90) -> dict:
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            try:
                last = status(admin)["request"]
                if last["id"] == request["id"] and last["state"] not in ("queued", "running"):
                    return last
            except OSError:
                pass  # The services restart after a restore.
            time.sleep(0.3)
        raise AssertionError(f"request without an answer: {status(admin)}")

    def restore(name: str, password: str = PASSWORD) -> dict:
        return finished(admin("POST", f"{backups}/restore", {"name": name, "password": password}))

    # First round of the month with the portfolio service down.
    stack.compose("up", "-d", "--build", "--wait", "db", "auth", "portfolio", "gateway")
    stack.compose("stop", "portfolio")
    stack.compose("up", "-d", "--no-deps", "--wait", "backup")
    admin = Client(stack, "admin")
    monthly = wait_for(lambda: stack.files("mensual"), 30, "the monthly copy does not wait for the portfolio service for ever")[0]
    with tarfile.open(stack.copies / monthly) as tar:
        check("excel" not in tar.getnames(), "it is made without the Excel files")
    wait_for(lambda: "excel" in alerts(), 20, "administrators are told that the Excel files are missing")
    stack.compose("up", "-d", "--wait")
    wait_for(lambda: (excel / "admin.xlsx").exists() and not alerts(), 30, "the Excel files are made when it comes back")
    check(stack.files("mensual") == [monthly], "and the monthly copy is not repeated")

    for user in ("ana", "luis"):
        admin("POST", "/api/auth/users", {"username": user, "display_name": user, "password": PASSWORD})
    ana, luis = Client(stack, "ana"), Client(stack, "luis")
    ana("POST", f"{API}/buys", BUY)
    ana("POST", f"{API}/buys", {**BUY, "ticker": "KO"})
    check(status(luis)["service"] == "ok", "the service answers")

    # Copies and permissions.
    asked = ana("POST", backups)
    check(admin.error("POST", backups) == 409, "a second request at the same time is refused")
    check(finished(asked)["state"] == "done" and len(stack.files("manual")) == 1, "a user makes a copy in the app")
    good = stack.files("manual")[0]
    check(admin.error("POST", backups) == 429, "one copy per minute at most")
    seen = status(ana)
    check(seen["last"]["operations"] == 2 and "name" not in seen["last"] and "onedrive" not in seen and ".tar" not in json.dumps(seen),
          "a user sees the state, but no file names")
    body = {"name": good, "password": PASSWORD}
    check([ana.error("GET", backups), ana.error("POST", f"{backups}/restore", body), ana.error("POST", f"{backups}/onedrive", {"name": good})]
          == [403] * 3, "a user can neither list, restore nor mark copies")
    check([c["name"] for c in admin("GET", backups)] == sorted(stack.files(), key=lambda f: f[7:23], reverse=True),
          "an administrator sees every copy")
    original = snapshot(stack, "ana")

    # Requests that must not go through.
    check(admin.error("POST", f"{backups}/restore", {**body, "password": "otra-clave"}) == 400, "wrong password")
    names = ("../../etc/passwd", "--forzar", f"{good}\n", "$(reboot).tar", f"/backups/{good}", ".estado")
    check(all(admin.error("POST", f"{backups}/restore", {**body, "name": name}) == 422 for name in names), "malicious names")
    check(admin.error("POST", f"{backups}/restore", {**body, "name": "erebor-20200101T000000Z-manual.tar"}) == 404, "unknown copy")
    before = stack.files()
    for index, line in enumerate(("copy: ../erebor-20200101T000000Z-manual.tar", "copy: $(touch /tmp/mal)", "copy: --forzar")):
        fake = f"{index:032x}"
        stack.compose("exec", "-T", "auth", "sh", "-c", 'printf "%s\n" "$@" >/control/inbox/r && mv /control/inbox/r /control/inbox/request',
                      "sh", f"id: {fake}", "action: restore", line)
        check(finished({"id": fake})["message"] == "La petición no es válida.", f"the backup service also refuses «{line}»")
    broken = "erebor-20250101T000000Z-manual.tar"
    damaged(stack.copies / good, stack.copies / broken, b"PGDMP", 9000)
    wait_for(lambda: any(c["name"] == broken for c in admin("GET", backups)), 10, "a copy put in the folder appears in the list")
    result = restore(broken)
    check(result["state"] == "failed" and "dañado" in result["message"] and snapshot(stack, "ana") == original, "a damaged copy changes nothing")
    (stack.copies / broken).unlink()
    check(not [f for f in stack.files() if f not in before and "cambio" not in f], "none of them has made a copy")

    # Restore.
    extra = ana("POST", f"{API}/buys", {**BUY, "ticker": "PEP"})
    changed = snapshot(stack, "ana")
    check(restore(good)["state"] == "done", "an administrator restores a copy in the app")
    check(snapshot(stack, "ana") == original != changed, "the data are the ones in the copy, with no help")
    check(extra["id"] not in [b["id"] for b in ana("GET", f"{API}/buys")] and ana("GET", "/api/auth/me")["username"] == "ana",
          "open sessions go on")

    def restarts() -> list[str]:
        ids = stack.compose("ps", "-q", "auth", "portfolio").split()[1:]
        return subprocess.run(["docker", "inspect", "-f", "{{.RestartCount}}", *ids], capture_output=True, text=True, check=True).stdout.split()

    count = restarts()
    time.sleep(4)
    check(count == restarts() == ["1", "1"], "each service has restarted once")

    # Excel files.
    for file in excel.iterdir():
        file.unlink()
    excel.rmdir()
    wait_for(lambda: (excel / "ana.xlsx").exists(), 20, "a monthly copy without its Excel files: only they are made")
    check(stack.files("mensual") == [monthly], "and that copy is not repeated")
    check(sorted(f.name for f in excel.iterdir()) == ["admin.xlsx", "ana.xlsx", "luis.xlsx"], "one Excel per person")
    upload = urllib.request.Request(f"{stack.base}{API}/import?dry_run=true", method="POST", data=(excel / "ana.xlsx").read_bytes())
    with ana.opener.open(upload, timeout=20) as response:
        report = json.loads(response.read())
    check(report["skipped"]["buys"] == 2 and not report["added"]["buys"] and not report["errors"], "it has every operation")
    (excel / "luis.xlsx").write_bytes(b"mio")
    (stack.copies / monthly).unlink()
    wait_for(lambda: stack.files("mensual"), 30, "a deleted monthly copy is made again")
    monthly = stack.files("mensual")[0]
    with tarfile.open(stack.copies / monthly) as tar:
        inside = sorted(n for n in tar.getnames() if n.endswith(".xlsx"))
    check(inside == ["excel/admin.xlsx", "excel/ana.xlsx", "excel/luis.xlsx"], "with the Excel files inside")
    check((excel / "luis.xlsx").read_bytes() == b"mio", "an Excel that is already there is not replaced")
    broken = "erebor-20250102T000000Z-mensual.tar"
    damaged(stack.copies / monthly, stack.copies / broken, b"xl/workbook.xml", -200)
    out = stack.script("/app/restore.sh", broken)
    check("AVISO: los Excel" in out and "Datos restaurados" in out, "damaged Excel files are noticed and do not prevent a restore")
    (stack.copies / broken).unlink()

    # A copy that fails, and changes that wait too long.
    (stack.copies / ".nueva.tar.tmp").mkdir()
    ana("POST", f"{API}/buys", {**BUY, "ticker": "V"})
    wait_for(lambda: "failed" in status(ana)["alerts"], QUIET + 30, "a copy that fails is told to everyone")
    stack.compose("exec", "-T", "backup", "sh", "-c", "echo $(($(date +%s) - 7200)) >/control/pending-since")
    wait_for(lambda: "pending" in status(ana)["alerts"], 15, "and so are changes without a copy for over an hour")
    (stack.copies / ".nueva.tar.tmp").rmdir()
    wait_for(lambda: not status(ana)["alerts"], 30, "the notices go away with the next good copy")

    # Notices that must not stay for ever: nothing was pending, so no other copy would have cleared them.
    (stack.copies / ".nueva.tar.tmp").mkdir()
    wait_for(lambda: admin.error("POST", backups) == 0, 70, "a copy is asked for while the disk fails")
    wait_for(lambda: "failed" in status(ana)["alerts"], 30, "it fails")
    (stack.copies / ".nueva.tar.tmp").rmdir()
    wait_for(lambda: not status(ana)["alerts"], 30, "a failed copy is tried again on its own")
    before = stack.files()
    stack.compose("stop", "db")
    wait_for(lambda: "No se pueden leer" in stack.script("/app/backup.sh", "health", ok=False), 60, "the database is down")
    stack.compose("start", "db")
    wait_for(lambda: not status(ana)["alerts"], 30, "that notice goes away when the database is back")
    check(stack.files() == before, "with no need for another copy")

    # OneDrive.
    old = (datetime.now(UTC) - timedelta(days=20)).strftime("erebor-%Y%m%dT%H%M%SZ-manual.tar")
    shutil.copy(stack.copies / good, stack.copies / old)
    wait_for(lambda: "onedrive" in alerts(), 15, "14 days without taking a copy to OneDrive: administrators are told")
    check("onedrive" not in status(ana)["alerts"], "the others are not")
    finished(admin("POST", f"{backups}/onedrive", {"name": old}))
    check("onedrive" not in alerts() and status(admin)["onedrive"]["pending_since"], "the term starts with the first change after the marked copy")
    finished(admin("POST", f"{backups}/onedrive", {"name": status(admin)["last"]["name"]}))
    marked = status(admin)["onedrive"]
    check(marked["marked"] and marked["pending_since"] is None, "with the last copy marked, nothing is pending")

    # Interrupted requests, and the backup service down with an empty volume.
    asked = admin("POST", f"{backups}/restore", body)
    wait_for(lambda: status(admin)["request"]["state"] == "running", 10, "a restore is under way")
    stack.compose("kill", "backup")
    stack.compose("up", "-d", "--no-deps", "backup")
    check(finished(asked)["state"] == "interrupted", "a request cut short by a restart is not repeated")
    wait_for(lambda: Client(stack, "ana")("GET", f"{API}/buys"), 40, "and the app goes on working")

    stack.compose("down")
    subprocess.run(["docker", "volume", "rm", f"{stack.project}_control"], check=True, capture_output=True)
    stack.compose("up", "-d", "--wait", "db", "auth", "portfolio", "gateway")
    admin = Client(stack, "admin")
    check(admin.error("POST", backups) == 503, "without the backup service, no request is accepted")
    wait_for(lambda: alerts() == ["silent"], 30, "its silence is told")
    stack.compose("up", "-d", "--wait")
    wait_for(lambda: status(admin)["service"] == "ok" and alerts() == [], 30, "and the notice goes away when it is back")
    check(status(admin)["onedrive"]["marked"] == marked["marked"], "the OneDrive mark survives the loss of the volume")

    stack.compose("restart", "auth", "backup")
    raised, end = set(), time.monotonic() + 15
    while time.monotonic() < end:
        try:
            raised.update(alerts())
        except OSError:
            pass
        time.sleep(0.3)
    check(not raised, f"no false alarm while the services start {sorted(raised) or ''}".strip())

    key = re.search("INTERNAL_API_KEY=(.+)", stack.env_file.read_text(encoding="utf-8"))[1]
    check(key not in stack.compose("logs"), "the internal key is not in the logs")
    check([admin.error("POST", f"{backups}/restore", {**body, "password": "mala"}) for _ in range(6)] == [400] * 5 + [429],
          "wrong passwords lock the restore for a while")


def run_part(name: str, run: Callable[[Stack], None], errors: list[str], *stack_args) -> None:
    started = time.monotonic()
    folder = Path(tempfile.mkdtemp(prefix="erebor-backup-test-"))
    stack = Stack(folder, *stack_args)
    try:
        run(stack)
        print(f"  ..  {name:<8}  {time.monotonic() - started:.0f} s", flush=True)
    except BaseException:
        errors.append(f"{name}:\n{traceback.format_exc()}\n{stack.compose('logs', '--tail', '40', 'backup', 'auth', ok=False)}")
    finally:
        stack.compose("down", "-v", "--rmi", "local", ok=False)
        shutil.rmtree(folder, ignore_errors=True)


def main() -> None:
    quick = {"BACKUP_SILENCE_SECONDS": 12, "BACKUP_RETRY_SECONDS": 4, "BACKUP_EXCEL_WAIT_SECONDS": 4, "BACKUP_UNREADABLE_SECONDS": 4}
    parts = {
        "terminal": (run_terminal, "erebor-backup-test", 18090),
        "app": (run_app, "erebor-backup-test-app", 18091, quick),
    }
    chosen = sys.argv[1:] or list(parts)
    if not set(chosen) <= set(parts):
        sys.exit("Uso: python scripts/backup_test.py [terminal] [app]")
    errors: list[str] = []
    threads = [
        threading.Thread(target=run_part, name=name, args=(name, parts[name][0], errors, *parts[name][1:])) for name in chosen
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    if errors:
        sys.exit("\n".join(errors))
    print("\nTodo correcto.")


if __name__ == "__main__":
    main()
