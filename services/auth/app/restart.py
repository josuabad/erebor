"""Restarts this service after a restore, so that Alembic migrates the restored database.

The backup service changes /control/restored after swapping the databases. This process ends in an orderly way
and Docker starts it again (`restart: unless-stopped`). The same file is in the auth and portfolio services.
"""

import logging
import os
import signal
import threading
import time
from pathlib import Path

log = logging.getLogger("uvicorn.error")
MARK = Path("/control/restored")
# Read by the container before migrating, so a restore that happens during the start-up is not missed.
STARTED_WITH = os.environ.get("RESTORE_MARK", "").strip()


def _watch() -> None:
    while True:
        time.sleep(1)
        try:
            mark = MARK.read_text(encoding="utf-8").strip()
        except (OSError, ValueError):
            continue  # The volume is not ready yet: nothing has been restored.
        if mark and mark != STARTED_WITH:
            log.warning("A copy has been restored: restarting to migrate it.")
            os.kill(os.getpid(), signal.SIGTERM)
            return


def watch_restores() -> None:
    threading.Thread(target=_watch, name="restores", daemon=True).start()
