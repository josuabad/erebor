#!/bin/sh
# Verified full copies of both EREBOR databases, one .tar each:
#   cambio   BACKUP_QUIET_SECONDS after the last change, or BACKUP_MAX_WAIT_SECONDS after the first one;
#            at once on logout and on start-up, if something is pending
#   mensual  the first time this runs in each (UTC) month, with an Excel per person (also in backups/excel)
#   manual   `backup.sh now`, or the button in Ajustes
# It also attends to what people ask for in the app (see control.sh).
# `backup.sh health` is the container's health check.
set -u
: "${BACKUP_POLL_SECONDS:=10}"
: "${BACKUP_RETRY_SECONDS:=300}"
: "${BACKUP_QUIET_SECONDS:=120}"
: "${BACKUP_MAX_WAIT_SECONDS:=600}"
: "${BACKUP_EXCEL_WAIT_SECONDS:=90}"
: "${BACKUP_UNREADABLE_SECONDS:=120}"
. "$(dirname "$0")/lib.sh"
. "$(dirname "$0")/control.sh"
ERROR=/tmp/erebor-backup.error
ALIVE=/tmp/erebor-backup.alive
BUSY=/tmp/erebor-backup.busy
UNREADABLE="No se pueden leer las bases de datos: no hay copias nuevas"
PENDING=/control/pending-since # Survives a restart, unlike the variables.

# Seconds since boot: unlike the date, it never goes back or jumps.
uptime_seconds() { cut -d. -f1 /proc/uptime; }

# In one step: read while it was empty, the arithmetic of responding() would end the process that sends the heartbeat.
still_alive() { echo "$1" >"$ALIVE.new" && mv "$ALIVE.new" "$ALIVE"; }

# Whether the loop goes on. A copy or a restore may keep it busy for a long time.
responding() {
  limit=300
  [ ! -e "$BUSY" ] || limit=3600
  last=$(cat "$ALIVE" 2>/dev/null)
  [ $(($(uptime_seconds) - ${last:-0})) -lt "$limit" ]
}

# Fingerprint of the last copy. Empty if this service has no record of having verified it: then a new one is made.
saved_digest() {
  file=$(field "$STATE" archivo)
  [ -z "$file" ] || [ ! -f "$BACKUPS/$file" ] || field "$STATE" huella
}

last_logout() { sql erebor_auth -c "SELECT max(last_logout_at) FROM users" 2>/dev/null; }

# Makes a copy of kind $1 and keeps note of whether the last one failed.
copy() {
  lock
  touch "$BUSY"
  if make_copy "$1"; then
    rm -f /tmp/erebor-backup.error /control/pending-since
    logout=$(last_logout)
    pending=
    failed=
    outcome=0
  else
    echo "La última copia ha fallado. Mira: docker compose logs backup" >"$ERROR"
    retry=$(($(uptime_seconds) + BACKUP_RETRY_SECONDS))
    failed=$1
    outcome=1
  fi
  rm -f /tmp/erebor-backup.busy
  unlock
  return $outcome
}

publish_all() {
  publish_copies
  publish_status "$current" "$(cat "$PENDING" 2>/dev/null)" "$(cat "$ERROR" 2>/dev/null)" "$excel_error"
}

# Carries out the request that auth has left. It is validated again here: this service trusts nobody.
attend() {
  mv "$INBOX/request" "$CONTROL/running" 2>/dev/null || { sleep 1; return 0; }
  read_request "$CONTROL/running"
  state=failed
  message="La petición no es válida."
  case "$REQUEST_ACTION:$REQUEST_COPY" in
    copy:)
      report running "Haciendo y comprobando la copia..."
      if copy manual; then
        state=done message="Copia hecha y comprobada."
      else
        message="No se ha podido hacer la copia. Mira: docker compose logs backup"
      fi
      ;;
    restore:?*)
      report running "Empezando..."
      say "restauración pedida desde la app: $REQUEST_COPY"
      touch "$BUSY"
      sh "$(dirname "$0")/restore.sh" "$REQUEST_COPY" >/tmp/erebor-restore.log 2>&1 && state=done
      cat /tmp/erebor-restore.log
      warnings=$(sed -n 's/^ *AVISO: //p' /tmp/erebor-restore.log | tr '\n' ' ')
      if [ "$state" = done ]; then
        message="Datos restaurados. $warnings"
      else
        # psql writes "ERROR:" too, but with two spaces.
        message=$(sed -n 's/^ERROR: \([^ ].*\)$/\1/p' /tmp/erebor-restore.log | tail -n 1)
        message="${message:-La restauración se ha interrumpido. Comprueba tus datos.}${message:+ No se ha cambiado nada: los datos siguen como estaban.}"
      fi
      rm -f /tmp/erebor-backup.busy
      logout=$(last_logout) # The restored one is not a new logout.
      ;;
    onedrive:erebor-*)
      if mark_onedrive "$REQUEST_COPY"; then state=done message="Anotado."; else message="No se ha podido anotar."; fi
      ;;
  esac
  publish_all # First the new list and status, so that they are there when the result arrives.
  report "$state" "$message"
  rm -rf /control/running
}

# A request cut short by a restart is never repeated on its own.
discard_requests() {
  for file in "$CONTROL/running" "$INBOX/request"; do
    [ -e "$file" ] || [ -L "$file" ] || continue
    read_request "$file"
    # The databases may have been swapped without telling the app. Restarting it is harmless.
    [ "$REQUEST_ACTION" != restore ] || date -u "+%Y%m%dT%H%M%SZ-$$-x" | publish restored
    report interrupted "El servicio de copias se reinició antes de terminar y no lo ha repetido. Comprueba tus datos y las copias, y vuelve a pedirlo si hace falta."
  done
  rm -rf /control/running /control/inbox/request
}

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
    responding || { echo "backup no responde"; exit 1; }
    exit 0
    ;;
  loop) ;;
  *) echo "Uso: backup.sh [now|health]" >&2; exit 2 ;;
esac

trap 'exit 0' TERM INT
rm -f /tmp/erebor-backup.error /tmp/erebor-backup.busy /tmp/erebor-backup.copies
prepare_control || say "ERROR: no se puede escribir en el volumen control: la app no sabrá nada de las copias" >&2
rm -f /control/status.json # Yesterday's would raise alarms until the first round ends.
discard_requests

starting=1   # Whatever is pending on start-up is copied without waiting.
seen=        # Fingerprint in the previous round.
current=
pending=     # When the first change without a copy was seen.
changed=0    # When the last change was seen.
failing=     # Since when the databases cannot be read.
retry=0      # No copy before this moment, after a failure.
failed=      # Kind of the copy that failed: it is tried again even if there is nothing pending.
excel_error=
excel_wait=  # Since when the monthly copy waits for the portfolio service, which starts at the same time.
excel_retry=0
logout=$(last_logout)

still_alive "$(uptime_seconds)"
(while kill -0 $$ 2>/dev/null; do
  ! responding || uptime_seconds | publish heartbeat
  sleep 5
done) &

while true; do
  now=$(uptime_seconds)
  still_alive "$now"
  if tables=$(fingerprint erebor_ 2>/dev/null); then
    failing=
    [ "$(cat "$ERROR" 2>/dev/null)" != "$UNREADABLE" ] || rm -f /tmp/erebor-backup.error
    current=$(digest "$tables")
    kind=$failed
    if [ "$current" = "$(saved_digest)" ]; then
      pending=
      rm -f /control/pending-since
    else
      [ -n "$pending" ] || pending=$now
      [ -s "$PENDING" ] || date +%s | publish pending-since
      [ "$current" = "$seen" ] || changed=$now
      if [ -n "$starting" ] || [ "$(last_logout)" != "$logout" ] ||
        [ $((now - changed)) -ge "$BACKUP_QUIET_SECONDS" ] || [ $((now - pending)) -ge "$BACKUP_MAX_WAIT_SECONDS" ]; then
        kind=${failed:-cambio}
      fi
    fi

    monthly=
    ls "$BACKUPS" | grep -qE "^erebor-$(date -u +%Y%m)[0-9]{2}T[0-9]{6}Z-mensual\.tar$" || monthly=1
    if [ -n "$monthly" ] || ! has_excel "$(date -u +%Y-%m)"; then
      if app_ready || [ $((now - ${excel_wait:=$now})) -ge "$BACKUP_EXCEL_WAIT_SECONDS" ]; then
        [ -z "$monthly" ] || kind=mensual
        excel_ready=1
      else
        excel_ready=
      fi
    else
      excel_wait= excel_error= excel_ready=
    fi

    [ -z "$kind" ] || [ "$now" -lt "$retry" ] || copy "$kind" || true
    [ -n "$pending" ] || [ -n "$kind" ] || logout=$(last_logout)

    # The monthly copy is there but its Excel files are not: only they are made.
    if [ -n "$excel_ready" ] && [ "$now" -ge "$excel_retry" ] && ! has_excel "$(date -u +%Y-%m)" &&
      ls "$BACKUPS" | grep -qE "^erebor-$(date -u +%Y%m)[0-9]{2}T[0-9]{6}Z-mensual\.tar$"; then
      lock
      touch "$BUSY"
      if make_excel "$(date -u +%Y-%m)"; then
        excel_error=
      else
        [ -n "$excel_error" ] || say "ERROR: no se han podido generar los Excel del mes. Se volverá a intentar." >&2
        excel_error="No se ha podido generar el Excel mensual. Se volverá a intentar."
        excel_retry=$(($(uptime_seconds) + BACKUP_RETRY_SECONDS))
      fi
      rm -f /tmp/erebor-backup.busy
      unlock
    fi
    seen=$current
    starting=
  else
    [ -n "$failing" ] || failing=$now
    # A restore cut short (by a power failure, for example) may have left them closed. Not if one is running.
    (flock -n 9 && reopen) 9>/tmp/erebor-backup.lock
    if [ $((now - failing)) -ge "$BACKUP_UNREADABLE_SECONDS" ] && [ ! -e "$ERROR" ]; then
      echo "$UNREADABLE" >"$ERROR"
      say "ERROR: $UNREADABLE" >&2
    fi
  fi
  publish_all

  round=0
  while [ "$round" -lt "$BACKUP_POLL_SECONDS" ]; do
    [ ! -e "$INBOX/request" ] && [ ! -L "$INBOX/request" ] || { attend; break; }
    sleep 1 &
    wait $!
    round=$((round + 1))
  done
done
