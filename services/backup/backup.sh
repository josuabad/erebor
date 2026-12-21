#!/bin/sh
# Dumps every EREBOR database whenever the newest copy is older than either:
#   - the last Sunday at 12:00 (local time), or
#   - the last time a user logged out (users.last_logout_at, written by the auth service).
# The same rule covers start-up: if the laptop was off on Sunday, the copy is made as soon as it is back.
set -eu
: "${BACKUP_POLL_SECONDS:=10}"
: "${BACKUP_RETRY_SECONDS:=300}"
: "${BACKUP_KEEP_DAYS:=30}"
export PGPASSWORD="$POSTGRES_PASSWORD"

# Epoch of the latest Sunday 12:00 that is not after $1 (epoch).
last_sunday_noon() {
  days=$(date -d "@$1" +%w)
  noon=$(date -d "$(date -d "@$1" +%F) 12:00:00" +%s)
  [ "$days" -eq 0 ] && [ "$noon" -gt "$1" ] && days=7
  # Going back whole days may land on 11:00 or 13:00 when the clocks change: set 12:00 again.
  date -d "$(date -d "@$((noon - days * 86400))" +%F) 12:00:00" +%s
}

# Epoch of the newest complete copy (both databases), taken from its file name; 0 if there is none.
newest_backup() {
  newest=0
  for file in /backups/erebor_auth-*.dump; do
    stamp=${file#/backups/erebor_auth-}
    stamp=${stamp%.dump}
    [ -f "/backups/erebor_portfolio-${stamp}.dump" ] || continue
    text=$(echo "$stamp" | sed -E 's/^(....)(..)(..)-(..)(..)(..)$/\1-\2-\3 \4:\5:\6/')
    epoch=$(date -d "$text" +%s 2>/dev/null) || continue
    [ "$epoch" -gt "$newest" ] && newest=$epoch
  done
  echo "$newest"
}

# Epoch of the latest logout, rounded up; 0 if none (or if auth has not created the column yet).
last_logout() {
  psql -h db -U "$POSTGRES_USER" -d erebor_auth -Atqc \
    "SELECT coalesce(ceil(extract(epoch FROM max(last_logout_at))), 0)::bigint FROM users" 2>/dev/null || echo 0
}

backup() {
  stamp=$(date +%Y%m%d-%H%M%S)
  for database in erebor_auth erebor_portfolio; do
    file="/backups/${database}-${stamp}.dump"
    if pg_dump -h db -U "$POSTGRES_USER" -Fc -f "$file.tmp" "$database"; then
      mv "$file.tmp" "$file"
      echo "$(date -Iseconds) backup ok: $file"
    else
      rm -f "$file.tmp"
      echo "$(date -Iseconds) backup FAILED: $database" >&2
      return 1
    fi
  done
  # Only after a good copy, so old ones are never deleted without a replacement.
  find /backups -name 'erebor_*.dump' -mtime +"$BACKUP_KEEP_DAYS" -delete
}

while true; do
  until pg_isready -h db -U "$POSTGRES_USER" -q; do sleep 2; done
  newest=$(newest_backup)
  reason=
  [ "$newest" -lt "$(last_sunday_noon "$(date +%s)")" ] && reason="no copy since last Sunday 12:00"
  [ "$newest" -lt "$(last_logout)" ] && reason="a user logged out"
  if [ -n "$reason" ]; then
    echo "$(date -Iseconds) backup due: $reason"
    backup || sleep "$BACKUP_RETRY_SECONDS"
  fi
  sleep "$BACKUP_POLL_SECONDS"
done
