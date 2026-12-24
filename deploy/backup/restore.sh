#!/bin/sh
set -eu
umask 077
if [ "${1:-}" != --yes ] || [ "$#" -lt 2 ]; then
  echo 'Usage: restore --yes /backups/db_....sql.gz [/backups/uploads_....tar.gz]   (stop web first; then: docker compose start web)' >&2
  exit 2
fi
shift

# Check every archive before changing anything.
db=''
media=''
for archive do
  case "$archive" in
    /backups/db_*.sql.gz)
      [ -z "$db" ] || { echo "Give one database archive only" >&2; exit 2; }
      gzip -t "$archive"
      db=$archive ;;
    /backups/uploads_*.tar.gz)
      [ -z "$media" ] || { echo "Give one media archive only" >&2; exit 2; }
      gzip -t "$archive"
      tar -tzf "$archive" >/dev/null
      media=$archive ;;
    *) echo "Unsupported archive: $archive" >&2; exit 2 ;;
  esac
done

work=$(mktemp -d /backups/.restore.XXXXXX)
staged=''
trap 'rm -rf "$work" ${staged:+"$staged"}' EXIT HUP INT TERM

# Unpack the media into the volume first; the files in use stay until everything has worked.
if [ -n "$media" ]; then
  staged=$(mktemp -d /restore-uploads/.restore.XXXXXX)
  tar -xzf "$media" -C "$staged"
fi

if [ -n "$db" ]; then
  gzip -dc "$db" > "$work/restore.sql"
  mariadb -h mariadb -u "$DB_USER" "$DB_NAME" < "$work/restore.sql"
fi

if [ -n "$staged" ]; then
  find /restore-uploads -mindepth 1 -maxdepth 1 ! -path "$staged" -exec rm -rf -- {} +
  find "$staged" -mindepth 1 -maxdepth 1 -exec mv -- {} /restore-uploads/ \;
  rmdir "$staged"
  staged=''
  chown -R 10001:10001 /restore-uploads
fi

echo "$(date -Iseconds) restore completed; run: docker compose start web"
