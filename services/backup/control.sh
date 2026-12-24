# What the backup service and the app tell each other, through the volume "control". Sourced, never run.
#   inbox/request  written by auth (the only thing it can write): what a person has asked for
#   running        that request while it is carried out
#   result.json    how the last request went
#   status.json    last copy, pending changes, errors
#   copies.json    the copies in the folder
#   heartbeat      changes every few seconds while this service works
#   restored       changes after each restore: auth and portfolio restart to migrate the new databases
CONTROL=/control
INBOX=/control/inbox
CACHE=/tmp/erebor-backup.copies # name|date|kind|operations|fingerprint of every readable copy
TAR_NAME='erebor-[0-9]{8}T[0-9]{6}Z-(cambio|mensual|manual|antes-de-restaurar)\.tar'
PAIR_NAME='[0-9]{8}-[0-9]{6}'
APP_UID=10001

prepare_control() {
  mkdir -p "$INBOX" && chmod 755 "$CONTROL" && chown "$APP_UID:$APP_UID" "$INBOX" && chmod 700 "$INBOX"
}

# Replaces file $1 of the volume with the standard input, at once.
publish() { cat >"$CONTROL/$1.tmp" && mv "$CONTROL/$1.tmp" "$CONTROL/$1"; }

# $1 as a JSON string, or null if it is empty.
json() {
  if [ -z "$1" ]; then printf null; else printf '"%s"' "$(printf %s "$1" | tr -d '\000-\037\177' | sed 's/[\\"]/\\&/g')"; fi
}

now_iso() { date -u +%Y-%m-%dT%H:%M:%SZ; }
# 20261224T101500Z -> 2026-12-24T10:15:00Z
stamp_iso() { echo "$1" | sed -E 's/^(....)(..)(..)T(..)(..)(..)Z$/\1-\2-\3T\4:\5:\6Z/'; }
# Reads "$2: value" from file $1.
field() { sed -n "s/^$2: //p" "$1" 2>/dev/null | head -n 1; }

# State ($1: running, done, failed or interrupted) and message ($2) of the request in REQUEST_*.
# It does nothing when a person runs the script in a terminal.
report() {
  [ -n "${REQUEST_ID:-}" ] || return 0
  finished=
  [ "$1" = running ] || finished=$(now_iso)
  printf '{"id":%s,"action":%s,"state":%s,"message":%s,"started":%s,"finished":%s}\n' "$(json "$REQUEST_ID")" \
    "$(json "$REQUEST_ACTION")" "$(json "$1")" "$(json "$2")" "$(json "$REQUEST_STARTED")" "$(json "$finished")" | publish result.json
}

# Loads request file $1 into REQUEST_*. The content is not trusted: whatever does not match stays empty.
read_request() {
  REQUEST_ID= REQUEST_ACTION= REQUEST_COPY=
  REQUEST_STARTED=$(now_iso)
  if [ -f "$1" ] && [ ! -L "$1" ]; then
    text=$(head -c 300 "$1")
    REQUEST_ID=$(echo "$text" | sed -n 's/^id: //p' | head -n 1 | grep -xE '[0-9a-f]{32}')
    REQUEST_ACTION=$(echo "$text" | sed -n 's/^action: //p' | head -n 1 | grep -xE 'copy|restore|onedrive')
    REQUEST_COPY=$(echo "$text" | sed -n 's/^copy: //p' | head -n 1 | grep -xE "$TAR_NAME|$PAIR_NAME")
  fi
  export REQUEST_ID REQUEST_ACTION REQUEST_STARTED
}

# Publishes the list of copies when the folder has changed. Only the manifests of new files are read.
publish_copies() {
  listing=$(ls "$BACKUPS")
  [ "$listing" != "${listed:-}" ] || [ -n "${unread:-}" ] || return 0
  unread=
  touch "$CACHE"
  names=$(echo "$listing" | grep -xE "$TAR_NAME"
    echo "$listing" | sed -nE "s/^erebor_portfolio-($PAIR_NAME)\.dump$/\1/p" | while read -r stamp; do
      [ ! -f "$BACKUPS/erebor_auth-$stamp.dump" ] || echo "$stamp"
    done)
  echo "$names" | awk -F'|' 'pass == 1 {here[$0]; next} $1 in here' pass=1 - pass=2 "$CACHE" >"$CACHE.new"
  damaged=
  for name in $(echo "$names" | awk -F'|' 'pass == 1 {known[$1]; next} !($1 in known)' pass=1 "$CACHE.new" pass=2 -); do
    case "$name" in
      *.tar)
        stamp=${name#erebor-}
        kind=${stamp#*-}
        text=$(tar -xOf "$BACKUPS/$name" manifiesto.txt 2>/dev/null)
        held=$(echo "$text" | sed -n 's/^operaciones: //p' | grep -xE '[0-9]{1,9}')
        print=$(echo "$text" | sed -n 's/^huella: //p' | grep -xE '[0-9a-f]{64}')
        line="$name|$(stamp_iso "${stamp%%-*}")|${kind%.tar}|$held|$print"
        if [ -n "$held" ] && [ -n "$print" ]; then
          echo "$line" >>"$CACHE.new"
        else
          unread=1 # Perhaps it is still being pasted: it is read again next time.
          damaged="$damaged$line
"
        fi
        ;;
      *) # The names of the old pairs carry the local time.
        when=$(date -d "$(echo "$name" | sed -E 's/^(....)(..)(..)-(..)(..)(..)$/\1-\2-\3 \4:\5:\6/')" +%s 2>/dev/null) || continue
        echo "$name|$(date -u -d "@$when" +%Y-%m-%dT%H:%M:%SZ)|antigua||" >>"$CACHE.new"
        ;;
    esac
  done
  mv "$CACHE.new" "$CACHE"
  { cat "$CACHE"; printf %s "$damaged"; } | sort -t'|' -k2,2r | awk -F'|' '
    BEGIN {printf "["}
    {printf "%s{\"name\":\"%s\",\"date\":\"%s\",\"kind\":\"%s\",\"operations\":%s}", (NR > 1 ? "," : ""), $1, $2, $3, ($4 == "" ? "null" : $4)}
    END {print "]"}' | publish copies.json
  listed=$listing
}

# When the first change that is not in OneDrive was copied here; empty if everything is there.
# $1: current fingerprint. $2: since when there are changes without a copy, if there are any.
onedrive_since() {
  marked=$(field "$ONEDRIVE" copia | grep -xE '[0-9TZ:-]{20}')
  print=$(field "$ONEDRIVE" huella)
  if [ -z "$marked" ]; then
    sort -t'|' -k2,2 "$CACHE" 2>/dev/null | head -n 1 | cut -d'|' -f2
  elif [ "$1" != "$print" ]; then
    first=$(sort -t'|' -k2,2 "$CACHE" 2>/dev/null |
      awk -F'|' -v marked="$marked" -v print_="$print" '$2 > marked && $5 != "" && $5 != print_ {print $2; exit}')
    echo "${first:-$2}"
  fi
}

# $1: current fingerprint. $2: epoch since when there are changes without a copy. $3: error. $4: error of the Excel files.
publish_status() {
  since=
  [ -z "$2" ] || since=$(date -u -d "@$2" +%Y-%m-%dT%H:%M:%SZ)
  last=$(grep "^$(saved_copy)|" "$CACHE" 2>/dev/null | head -n 1 |
    awk -F'|' '{printf "{\"name\":\"%s\",\"date\":\"%s\",\"kind\":\"%s\",\"operations\":%s}", $1, $2, $3, ($4 == "" ? "null" : $4)}')
  status=$(printf '{"last":%s,"pending_since":%s,"error":%s,"excel_error":%s,"onedrive":{"marked":%s,"pending_since":%s}}' \
    "${last:-null}" "$(json "$since")" "$(json "$3")" "$(json "$4")" \
    "$(json "$(field "$ONEDRIVE" marcada | grep -xE '[0-9TZ:-]{20}')")" "$(json "$(onedrive_since "$1" "$since")")")
  [ "$status" != "${published:-}" ] || return 0
  echo "$status" | publish status.json && published=$status
}

# Records that copy $1 is already in OneDrive. It is kept next to the copies, so that losing a volume does not lose it.
mark_onedrive() {
  print=$(manifest "$BACKUPS/$1" huella | grep -xE '[0-9a-f]{64}') || return 1
  stamp=${1#erebor-}
  printf 'huella: %s\narchivo: %s\ncopia: %s\nmarcada: %s\n' "$print" "$1" "$(stamp_iso "${stamp%%-*}")" "$(now_iso)" >"$ONEDRIVE.tmp" &&
    mv "$ONEDRIVE.tmp" "$ONEDRIVE"
}

# After a restore: tells auth and portfolio to restart and waits until both work with the restored data.
restart_app() {
  mark="$(date -u +%Y%m%dT%H%M%SZ)-$$"
  mkdir -p "$CONTROL" && echo "$mark" | publish restored || return 1
  tries=0
  for service in auth portfolio; do
    until wget -q -T 2 -O - "http://$service:8000/health" 2>/dev/null | grep -qF "\"$mark\""; do
      tries=$((tries + 1))
      [ "$tries" -lt 90 ] || return 1
      sleep 1
    done
  done
}
