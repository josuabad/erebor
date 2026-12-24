#!/bin/sh
# Verified full copies of both EREBOR databases, one .tar each:
#   cambio   BACKUP_QUIET_SECONDS after the last change, or BACKUP_MAX_WAIT_SECONDS after the first one;
#            at once on logout and on start-up, if something is pending
#   mensual  the first time this runs in each (UTC) month
#   manual   `backup.sh now`
# `backup.sh health` is the container's health check.
set -u
: "${BACKUP_POLL_SECONDS:=10}"
: "${BACKUP_RETRY_SECONDS:=300}"
: "${BACKUP_QUIET_SECONDS:=120}"
: "${BACKUP_MAX_WAIT_SECONDS:=600}"
. "$(dirname "$0")/lib.sh"
ERROR=/tmp/erebor-backup.error
ALIVE=/tmp/erebor-backup.alive

# Seconds since boot: unlike the date, it never goes back or jumps.
uptime_seconds() { cut -d. -f1 /proc/uptime; }

# Fingerprint of the last copy, if the file is still there; if not, of the newest one.
saved_digest() {
  file=$(sed -n 's/^archivo: //p' "$STATE" 2>/dev/null)
  if [ -n "$file" ] && [ -f "$BACKUPS/$file" ]; then
    sed -n 's/^huella: //p' "$STATE"
  else
    file=$(ls "$BACKUPS" | grep -E '^erebor-[0-9]{8}T[0-9]{6}Z-[a-z-]+\.tar$' | sort | tail -n 1)
    [ -z "$file" ] || manifest "$BACKUPS/$file" huella
  fi
}

last_logout() { sql erebor_auth -c "SELECT max(last_logout_at) FROM users" 2>/dev/null; }

case "${1:-loop}" in
  now)
    lock
    make_copy manual || exit 1
    rm -f /tmp/erebor-backup.error
    echo "Está en la carpeta backups. Cópiala a OneDrive."
    exit 0
    ;;
  health)
    [ ! -e "$ERROR" ] || { cat "$ERROR"; exit 1; }
    [ $(($(uptime_seconds) - $(cat "$ALIVE" 2>/dev/null || echo 0))) -lt 300 ] || { echo "backup no responde"; exit 1; }
    exit 0
    ;;
  loop) ;;
  *) echo "Uso: backup.sh [now|health]" >&2; exit 2 ;;
esac

trap 'exit 0' TERM INT
rm -f /tmp/erebor-backup.error

starting=1 # Whatever is pending on start-up is copied without waiting.
seen=      # Fingerprint in the previous round.
pending=   # When the first change without a copy was seen.
changed=0  # When the last change was seen.
failing=   # Since when the databases cannot be read.
retry=0    # No copy before this moment, after a failure.
logout=$(last_logout)
while true; do
  now=$(uptime_seconds)
  echo "$now" >"$ALIVE"
  if tables=$(fingerprint erebor_ 2>/dev/null); then
    failing=
    current=$(digest "$tables")
    kind=
    if [ "$current" = "$(saved_digest)" ]; then
      pending=
    else
      [ -n "$pending" ] || pending=$now
      [ "$current" = "$seen" ] || changed=$now
      if [ -n "$starting" ] || [ "$(last_logout)" != "$logout" ] ||
        [ $((now - changed)) -ge "$BACKUP_QUIET_SECONDS" ] || [ $((now - pending)) -ge "$BACKUP_MAX_WAIT_SECONDS" ]; then
        kind=cambio
      fi
    fi
    ls "$BACKUPS" | grep -qE "^erebor-$(date -u +%Y%m)[0-9]{2}T[0-9]{6}Z-mensual\.tar$" || kind=mensual
    if [ -n "$kind" ] && [ "$now" -ge "$retry" ]; then
      lock
      if make_copy "$kind"; then
        rm -f /tmp/erebor-backup.error
        logout=$(last_logout)
        pending=
      else
        echo "La última copia ha fallado. Mira: docker compose logs backup" >"$ERROR"
        retry=$((now + BACKUP_RETRY_SECONDS))
      fi
      unlock
    elif [ -z "$pending" ]; then
      logout=$(last_logout)
    fi
    seen=$current
    starting=
  else
    [ -n "$failing" ] || failing=$now
    # A restore cut short (by a power failure, for example) may have left them closed. Not if one is running.
    (flock -n 9 && reopen) 9>/tmp/erebor-backup.lock
    if [ $((now - failing)) -ge 120 ] && [ ! -e "$ERROR" ]; then
      echo "No se pueden leer las bases de datos: no hay copias nuevas" >"$ERROR"
      say "ERROR: $(cat "$ERROR")" >&2
    fi
  fi
  sleep "$BACKUP_POLL_SECONDS" &
  wait $!
done
