#!/bin/sh
# Restores a copy into new databases, checks them and only then swaps them with the real ones, both at once.
# If anything fails before the swap, the real data has not been touched.
#   restore.sh                          lists the copies
#   restore.sh erebor-...-cambio.tar    restores one
#   restore.sh 20261221-214623          restores a pair of .dump files made by older versions
#   --forzar                            goes on although the content does not match the manifest
set -u
. "$(dirname "$0")/lib.sh"
. "$(dirname "$0")/control.sh"

name=
force=
for arg in "$@"; do
  case "$arg" in
    --forzar) force=1 ;;
    -* | */*) echo "Escribe solo el nombre de la copia, sin carpetas." >&2; exit 2 ;;
    *) name=$arg ;;
  esac
done
if [ -z "$name" ]; then
  echo "Copias disponibles (la hora de los .tar es UTC):"
  for file in "$BACKUPS"/erebor-*.tar; do
    [ -f "$file" ] && echo "  $(basename "$file")  $(manifest "$file" operaciones) operaciones"
  done
  for file in "$BACKUPS"/erebor_portfolio-*.dump; do
    stamp=$(basename "$file" .dump)
    stamp=${stamp#erebor_portfolio-}
    [ -f "$BACKUPS/erebor_auth-$stamp.dump" ] && echo "  $stamp  (formato antiguo)"
  done
  echo "Para restaurar una: docker compose exec backup sh /app/restore.sh NOMBRE"
  exit 0
fi

fail() { echo "ERROR: $*" >&2; echo "No se ha cambiado nada: tus datos siguen como estaban." >&2; exit 1; }
folder=$(mktemp -d /tmp/restaurar.XXXXXX) || exit 1
swapping= # Set from the moment the services lose their connections until they have restarted.
finish() {
  rm -rf "/tmp/restaurar.${folder#/tmp/restaurar.}"
  reopen
  drop erebor_nueva_
  [ -z "$swapping" ] || date -u "+%Y%m%dT%H%M%SZ-$$-x" | publish restored # Cut short: restarting them is harmless.
}
trap finish EXIT
trap 'exit 1' HUP INT TERM
step() { echo "$1"; report running "$1"; }
lock

step "1/4 Comprobando la copia..."
expected=
case "$name" in
  *.tar)
    [ -f "$BACKUPS/$name" ] || fail "no existe backups/$name"
    unpack "$BACKUPS/$name" "$folder" || fail "el archivo está dañado o incompleto. Prueba con otra copia."
    unpack_excel "$BACKUPS/$name" "$folder" || echo "    AVISO: los Excel que acompañan a esta copia están dañados. No hacen falta para restaurar."
    expected=$(sed -n 's/^huella: //p' "$folder/manifiesto.txt")
    ;;
  *)
    for part in auth portfolio; do
      cp "$BACKUPS/erebor_$part-$name.dump" "$folder/$part.dump" 2>/dev/null || fail "falta backups/erebor_$part-$name.dump"
    done
    ;;
esac
load "$folder" erebor_nueva_ || fail "la copia no se puede restaurar. Prueba con otra."
restored=$(fingerprint erebor_nueva_) || fail "la copia no contiene las tablas de EREBOR."
if [ -z "$expected" ]; then
  echo "    Formato antiguo: se puede leer, pero no lleva con qué comprobar su contenido. Compara los totales."
elif [ "$(digest "$restored")" != "$expected" ]; then
  [ -n "$force" ] || fail "el contenido no coincide con su manifiesto. Para restaurarla igualmente, añade --forzar."
  echo "    AVISO: el contenido no coincide con su manifiesto."
fi
# An older version of EREBOR could not start with those databases.
for part in auth portfolio; do
  theirs=$(sql "erebor_nueva_$part" -c "SELECT max(version_num) FROM alembic_version" 2>/dev/null)
  ours=$(sql "erebor_$part" -c "SELECT max(version_num) FROM alembic_version" 2>/dev/null)
  [ -z "$ours" ] || [ "$(printf '%s\n%s\n' "$ours" "$theirs" | LC_ALL=C sort | tail -n 1)" = "$ours" ] ||
    fail "la copia es de una versión más nueva de EREBOR. Actualiza EREBOR en este ordenador y vuelve a intentarlo."
done
summary erebor_nueva_

step "2/4 Guardando los datos actuales..."
copied=
if make_copy antes-de-restaurar; then
  copied=$(field "$STATE" huella)
else
  echo "    No se han podido copiar: se conservarán dentro de PostgreSQL."
fi
old="erebor_previa_$(date -u +%Y%m%d%H%M%S)_"

step "3/4 Cambiando los datos..."
swapping=1
for part in auth portfolio; do
  sql postgres -c "ALTER DATABASE erebor_$part ALLOW_CONNECTIONS false" || fail "no se pueden cerrar las bases de datos."
done
for second in 1 2 3 4 5 6 7 8 9 10; do
  open=$(sql postgres -c "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname IN ('erebor_auth', 'erebor_portfolio')")
  [ "$open" = 0 ] && break
  sleep 1
done
sql postgres --single-transaction \
  -c "ALTER DATABASE erebor_auth RENAME TO ${old}auth" -c "ALTER DATABASE erebor_nueva_auth RENAME TO erebor_auth" \
  -c "ALTER DATABASE erebor_portfolio RENAME TO ${old}portfolio" \
  -c "ALTER DATABASE erebor_nueva_portfolio RENAME TO erebor_portfolio" || fail "no se han podido cambiar las bases de datos."

step "4/4 Adaptando los datos a la versión de la app..."
# Before anything else: until they restart, the services may not understand the restored data.
restarted=
! restart_app || restarted=1
swapping=
# Something may have been saved between that copy and the swap: then the old databases are not deleted.
for part in auth portfolio; do sql postgres -c "ALTER DATABASE ${old}$part ALLOW_CONNECTIONS true"; done
if [ -n "$copied" ] && last=$(fingerprint "$old") && [ "$(digest "$last")" = "$copied" ]; then
  drop "$old"
else
  echo "    AVISO: puede haber datos guardados durante la restauración que no están en la app ni en ninguna copia. Se conservan en PostgreSQL, en las bases ${old}auth y ${old}portfolio."
fi
if [ -n "$restarted" ]; then
  echo
  echo "Datos restaurados. La app ya funciona con ellos."
else
  echo "    AVISO: los datos están restaurados, pero la app no se ha reiniciado sola. Ejecuta: docker compose restart auth portfolio"
fi
