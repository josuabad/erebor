# Shared by backup.sh and restore.sh. Sourced, never run. Messages are in Spanish: people run these scripts by hand.
export PGPASSWORD="$POSTGRES_PASSWORD" PGUSER="$POSTGRES_USER" PGHOST="${PGHOST:-db}" PGTZ=UTC PGCONNECT_TIMEOUT=5
: "${BACKUP_KEEP_CHANGES_DAYS:=365}"
: "${BACKUP_KEEP_MIN:=10}"
BACKUPS=/backups
STATE=/backups/.estado
PARTIAL=/backups/.nueva.tar.tmp
ONEDRIVE=/backups/.onedrive

say() { echo "$(date -Iseconds) $*"; }
sql() { database=$1; shift; psql -d "$database" -v ON_ERROR_STOP=1 -AtqX "$@"; }

# One writer at a time: the loop, a copy on demand or a restore.
lock() { exec 9>/tmp/erebor-backup.lock; flock 9; }
unlock() { flock -u 9; }

# "database.table|rows|hash" for every table of a pair of databases ($1: name prefix). It sees additions,
# edits and deletions. Logins and logouts are not changes worth a copy, so their columns are left out.
fingerprint() {
  for part in auth portfolio; do
    rows=$(sql "$1$part" <<'SQL'
SELECT string_agg(format(
  $q$SELECT %L, count(*), md5(coalesce(string_agg(line, E'\n' ORDER BY line COLLATE "C"), ''))
     FROM (SELECT (to_jsonb(t) - '{last_login_at,last_logout_at,updated_at}'::text[])::text AS line FROM public.%I t) q$q$,
  tablename, tablename), ' UNION ALL ')
FROM pg_tables WHERE schemaname = 'public' \gexec
SQL
    ) || return 1
    # No tables: the service has not run its migrations yet, so there is nothing to copy.
    [ -n "$rows" ] || return 1
    echo "$rows" | LC_ALL=C sort | sed "s/^/$part./"
  done
}

digest() { echo "$1" | sha256sum | cut -d' ' -f1; }
operations() { echo "$1" | awk -F'|' '$1 ~ /^portfolio\.(buys|sells|dividends)$/ {n += $2} END {print n + 0}'; }

# Loads the two dumps of folder $1 into new databases with prefix $2. All or nothing for each one.
load() {
  for part in auth portfolio; do
    sql postgres -c "DROP DATABASE IF EXISTS $2$part WITH (FORCE)" 2>/dev/null &&
      sql postgres -c "CREATE DATABASE $2$part OWNER erebor_$part" -c "REVOKE ALL ON DATABASE $2$part FROM PUBLIC" &&
      pg_restore -d "$2$part" --single-transaction --exit-on-error "$1/$part.dump" || return 1
  done
}

drop() {
  for part in auth portfolio; do
    sql postgres -c "DROP DATABASE IF EXISTS $1$part WITH (FORCE)" 2>/dev/null || return 1
  done
}

# A restore closes the databases for an instant while it swaps them.
reopen() {
  for part in auth portfolio; do sql postgres -c "ALTER DATABASE erebor_$part ALLOW_CONNECTIONS true" 2>/dev/null; done
}

# Extracts copy $1 into folder $2 and checks its SHA-256 sums.
unpack() {
  tar -xf "$1" -C "$2" auth.dump portfolio.dump manifiesto.txt LEEME.txt SHA256SUMS 2>/dev/null &&
    [ "$(wc -l <"$2/SHA256SUMS")" -eq 4 ] &&
    (cd "$2" && sha256sum -c SHA256SUMS >/dev/null 2>&1)
}

# The same for the Excel files of a monthly copy, if it has them. They have their own list of sums, so
# versions of EREBOR that know nothing about them can still restore the copy.
unpack_excel() {
  files=$(sed -n 's/^excel: //p' "$2/manifiesto.txt")
  [ -n "$files" ] || return 0
  tar -xf "$1" -C "$2" excel SHA256SUMS-excel 2>/dev/null &&
    [ "$(wc -l <"$2/SHA256SUMS-excel")" -eq "$files" ] &&
    (cd "$2" && sha256sum -c SHA256SUMS-excel >/dev/null 2>&1)
}

# Value of field $2 in the manifest of copy $1; empty if it cannot be read.
manifest() { tar -xOf "$1" manifiesto.txt 2>/dev/null | sed -n "s/^$2: //p"; }

# What each person has, to compare by eye with the app or an Excel. $1: prefix of the databases.
summary() {
  sql "$1auth" -F ' ' -c "SELECT id, username FROM users ORDER BY username" | while read -r id username; do
    figures=$(sql "$1portfolio" -c "SELECT format('compras %s (%s €), ventas %s (%s €), dividendos %s (%s € brutos)',
      (SELECT count(*) FROM buys WHERE user_id = '$id'), (SELECT coalesce(sum(total_eur), 0) FROM buys WHERE user_id = '$id'),
      (SELECT count(*) FROM sells WHERE user_id = '$id'), (SELECT coalesce(sum(total_eur), 0) FROM sells WHERE user_id = '$id'),
      (SELECT count(*) FROM dividends WHERE user_id = '$id'),
      (SELECT coalesce(sum(gross_eur), 0) FROM dividends WHERE user_id = '$id'))" </dev/null)
    echo "  $username: $figures"
  done
}

readme() {
  cat <<'TXT'
Copia completa de EREBOR (usuarios y operaciones de toda la familia). Guárdala en un sitio privado.

Para restaurarla:
1. Pon este archivo .tar, sin descomprimir ni cambiarle el nombre, en la carpeta "backups" de EREBOR.
2. Con la app en marcha (docker compose up -d --build), entra como administrador en Ajustes > Copias de seguridad y elígela.
   También puedes ejecutar en la carpeta de EREBOR:
     docker compose exec backup sh /app/restore.sh NOMBRE-DEL-ARCHIVO.tar

En un ordenador nuevo sirve igual, con un .env nuevo. manifiesto.txt indica qué contiene la copia. Las copias mensuales
llevan además, en la carpeta "excel", las operaciones de cada persona para verlas sin EREBOR.
TXT
}

# Deletes at most one old copy each time, so neither a wrong clock nor a lost database can empty the folder.
# Only copies of kind "cambio" expire, and never while they hold more operations than the new one ($1).
expire() {
  limit=$(($(date +%s) - BACKUP_KEEP_CHANGES_DAYS * 86400))
  for old in $(ls "$BACKUPS" | grep -E '^erebor-[0-9]{8}T[0-9]{6}Z-cambio\.tar$' | sort -r |
    tail -n +$((BACKUP_KEEP_MIN + 1)) | sort); do
    when=$(date -u -d "$(echo "$old" | sed -E 's/^erebor-(....)(..)(..)T(..)(..)(..)Z.*/\1-\2-\3 \4:\5:\6/')" +%s 2>/dev/null) || continue
    [ "$when" -lt "$limit" ] || return 0
    held=$(manifest "$BACKUPS/$old" operaciones)
    [ -n "$held" ] && [ "$held" -le "$1" ] || continue
    rm -f "/backups/${old:?}" && say "copia caducada borrada: $old"
    return 0
  done
}

saved_copy() { # The last verified copy, if the file is still there; if not, the newest one.
  file=$(sed -n 's/^archivo: //p' "$STATE" 2>/dev/null)
  [ -n "$file" ] && [ -f "$BACKUPS/$file" ] || file=$(ls "$BACKUPS" | grep -E '^erebor-[0-9]{8}T[0-9]{6}Z-[a-z-]+\.tar$' | sort | tail -n 1)
  echo "$file"
}

# Whether the Excel files can be made. On start-up, the services take longer than this one.
app_ready() {
  wget -q -T 3 -O /dev/null http://portfolio:8000/health 2>/dev/null && [ -n "$(sql erebor_auth -c "SELECT 1 FROM users LIMIT 1")" ]
}

# Writes one Excel per person into the new folder $1, the same one that the app exports.
fetch_excel() {
  people=$(sql erebor_auth -c "SELECT id, username FROM users ORDER BY username") && [ -n "$people" ] && mkdir -p "$1" || return 1
  echo "$people" | while IFS='|' read -r id username; do
    echo "$id" | grep -qxE '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}' && echo "$username" | grep -qxE '[a-z0-9._-]{3,32}' || exit 1
    # Windows does not allow some names, such as "aux.xlsx".
    file=$1/$(echo "$username" | sed -E 's/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/\1_\2/').xlsx
    wget -q -T 30 -O "$file" --header "X-Internal-Key: $INTERNAL_API_KEY" "http://portfolio:8000/internal/export/$id" </dev/null &&
      unzip -tq "$file" xl/workbook.xml </dev/null >/dev/null 2>&1 || exit 1
  done
}

has_excel() { [ -n "$(ls -A "$BACKUPS/excel/$1" 2>/dev/null)" ]; }

# Puts the files of folder $1 in backups/excel/$2 (a month), all at once. What is already there is never replaced.
place_excel() {
  ! has_excel "$2" || return 0
  rm -rf "/backups/excel/.${2:?}.tmp"
  mkdir -p "$BACKUPS/excel/.$2.tmp" && cp -r "$1/." "$BACKUPS/excel/.$2.tmp/" && diff -r "$1" "$BACKUPS/excel/.$2.tmp" >/dev/null || return 1
  rmdir "$BACKUPS/excel/$2" 2>/dev/null
  [ ! -e "$BACKUPS/excel/$2" ] && mv "$BACKUPS/excel/.$2.tmp" "$BACKUPS/excel/$2" && say "Excel de $2 guardados en backups/excel/$2"
}

# The Excel files of month $1, when the monthly copy exists but could not include them.
make_excel() {
  work=$(mktemp -d /tmp/copia.XXXXXX) || return 1
  result=1
  for attempt in 1 2 3; do
    rm -rf "/tmp/copia.${work#/tmp/copia.}/excel"
    before=$(fingerprint erebor_) && fetch_excel "$work/excel" || break
    [ "$before" = "$(fingerprint erebor_)" ] || continue
    place_excel "$work/excel" "$1"
    result=$?
    break
  done
  rm -rf "/tmp/copia.${work#/tmp/copia.}"
  return $result
}

# Makes a copy of kind $1 (cambio, manual, mensual or antes-de-restaurar). It only gets its final name
# after being read back, restored into temporary databases and found equal to the real ones.
make_copy() {
  work=$(mktemp -d /tmp/copia.XXXXXX) || return 1
  copy_into "$work" "$1"
  result=$?
  rm -rf "/tmp/copia.${work#/tmp/copia.}"
  rm -f /backups/.nueva.tar.tmp
  drop erebor_prueba_ || true
  return $result
}

copy_into() {
  for attempt in 1 2 3; do
    before=$(fingerprint erebor_) || { say "ERROR: no se pueden leer las bases de datos" >&2; return 1; }
    stamp=$(date -u +%Y%m%dT%H%M%SZ)
    mkdir -p "$1/new" "$1/read"
    for part in auth portfolio; do
      pg_dump -Fc -f "$1/new/$part.dump" "erebor_$part" || { say "ERROR: falla el volcado de $part" >&2; return 1; }
    done
    load "$1/new" erebor_prueba_ && restored=$(fingerprint erebor_prueba_) ||
      { say "ERROR: la copia no se puede restaurar" >&2; return 1; }
    if [ "$restored" != "$before" ]; then
      [ "$restored" = "$(fingerprint erebor_)" ] || { say "los datos han cambiado durante la copia: se repite"; continue; }
    fi
    excel=
    if [ "$2" = mensual ]; then
      rm -rf "${1:?}/new/excel"
      if ! fetch_excel "$1/new/excel"; then
        say "AVISO: la copia mensual se guarda sin los Excel, que se intentarán generar después" >&2
      elif [ "$(fingerprint erebor_)" = "$restored" ]; then
        excel=$(ls -A "$1/new/excel" | wc -l)
      elif [ "$attempt" -lt 3 ]; then
        say "los datos han cambiado durante la copia: se repite"
        continue
      fi
    fi
    {
      echo "formato: 1"
      echo "tipo: $2"
      echo "fecha: $stamp"
      echo "huella: $(digest "$restored")"
      echo "operaciones: $(operations "$restored")"
      [ -z "$excel" ] || echo "excel: $excel"
      echo "tablas (nombre|filas|resumen):"
      echo "$restored" | sed 's/^/  /'
      echo "personas:"
      summary erebor_prueba_
    } >"$1/new/manifiesto.txt"
    readme >"$1/new/LEEME.txt"
    [ -z "$excel" ] || (cd "$1/new" && find excel -type f -exec sha256sum {} + >SHA256SUMS-excel)
    (cd "$1/new" && sha256sum auth.dump portfolio.dump manifiesto.txt LEEME.txt >SHA256SUMS) &&
      tar -cf "$PARTIAL" -C "$1/new" LEEME.txt manifiesto.txt auth.dump portfolio.dump SHA256SUMS ${excel:+SHA256SUMS-excel excel} &&
      sync "$PARTIAL" && unpack "$PARTIAL" "$1/read" && cmp -s "$1/new/SHA256SUMS" "$1/read/SHA256SUMS" && unpack_excel "$PARTIAL" "$1/read" ||
      { say "ERROR: no se puede escribir la copia. ¿Queda espacio en el disco?" >&2; return 1; }
    copy="erebor-$stamp-$2.tar"
    [ ! -e "$BACKUPS/$copy" ] && mv "$PARTIAL" "$BACKUPS/$copy" || { say "ERROR: no se puede guardar $copy" >&2; return 1; }
    printf 'huella: %s\narchivo: %s\n' "$(digest "$restored")" "$copy" >"$STATE.tmp" && mv "$STATE.tmp" "$STATE"
    say "copia verificada: $copy ($(operations "$restored") operaciones)"
    [ -z "$excel" ] || place_excel "$1/new/excel" "$(echo "$stamp" | cut -c1-4)-$(echo "$stamp" | cut -c5-6)" ||
      say "AVISO: no se ha podido escribir la carpeta de los Excel" >&2
    expire "$(operations "$restored")" || true
    return 0
  done
  say "ERROR: tres intentos sin una copia igual a los datos reales" >&2
  return 1
}
