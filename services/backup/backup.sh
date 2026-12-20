#!/bin/sh
# Dumps every EREBOR database once a day and keeps the newest $BACKUP_KEEP_DAYS days.
set -eu
: "${BACKUP_INTERVAL_SECONDS:=86400}"
: "${BACKUP_KEEP_DAYS:=30}"
export PGPASSWORD="$POSTGRES_PASSWORD"

until pg_isready -h db -U "$POSTGRES_USER" -q; do sleep 2; done

while true; do
  stamp=$(date +%Y%m%d-%H%M%S)
  for database in erebor_auth erebor_portfolio; do
    file="/backups/${database}-${stamp}.dump"
    if pg_dump -h db -U "$POSTGRES_USER" -Fc -f "$file.tmp" "$database"; then
      mv "$file.tmp" "$file"
      echo "$(date -Iseconds) backup ok: $file"
    else
      rm -f "$file.tmp"
      echo "$(date -Iseconds) backup FAILED: $database" >&2
    fi
  done
  find /backups -name 'erebor_*.dump' -mtime +"$BACKUP_KEEP_DAYS" -delete
  sleep "$BACKUP_INTERVAL_SECONDS"
done
