#!/bin/sh
set -eu
# Backups hold the whole database and every media file: readable by root only.
umask 077
export TZ=${TZ:-Asia/Bangkok}

keep_days=${BACKUP_KEEP_DAYS:-30}
media_keep_days=${UPLOADS_KEEP_DAYS:-7}
for value in "$keep_days" "$media_keep_days"; do
  case "$value" in
    ''|*[!0-9]*|0) echo 'BACKUP_KEEP_DAYS and UPLOADS_KEEP_DAYS must be whole numbers of days (1 or more)' >&2; exit 2 ;;
  esac
done

backup() {
  stamp=$(date +%F_%H%M%S)
  db="/backups/db_$stamp.sql.gz"
  media="/backups/uploads_$stamp.tar.gz"
  # Unique temporary names: a one-off "backup now" may run beside the daily one.
  work=$(mktemp -d /backups/.backup.XXXXXX)
  trap 'rm -rf "$work"' EXIT HUP INT TERM
  # A pipeline would hide a failed dump under POSIX sh; use a temporary SQL file.
  mariadb-dump -h mariadb -u "$DB_USER" --single-transaction --routines --events --triggers "$DB_NAME" > "$work/dump.sql"
  gzip -c "$work/dump.sql" > "$work/db.sql.gz"
  gzip -t "$work/db.sql.gz"
  tar -czf "$work/uploads.tar.gz" -C /uploads .
  mv "$work/db.sql.gz" "$db"
  mv "$work/uploads.tar.gz" "$media"
  rm -rf "$work"
  trap - EXIT HUP INT TERM
  # The database is small and kept for BACKUP_KEEP_DAYS; full media copies are large and kept
  # for UPLOADS_KEEP_DAYS (a database from further back can still be restored on its own).
  find /backups -maxdepth 1 -type f -name 'db_*.sql.gz' -mtime "+$keep_days" -delete
  find /backups -maxdepth 1 -type f -name 'uploads_*.tar.gz' -mtime "+$media_keep_days" -delete
  echo "$(date -Iseconds) backup completed: $stamp"
}

# Replace everything in the uploads volume with the contents of $1 (a folder inside the volume),
# removing the old files only once the new ones are fully in place.
swap_uploads() {
  staged=$1
  find /restore-uploads -mindepth 1 -maxdepth 1 ! -path "$staged" -exec rm -rf -- {} +
  find "$staged" -mindepth 1 -maxdepth 1 -exec mv -- {} /restore-uploads/ \;
  rmdir "$staged"
  chown -R 10001:10001 /restore-uploads
}

case "${1:-loop}" in
  now) backup; exit ;;
  restore) shift; exec sh /usr/local/bin/restore.sh "$@" ;;
  import)
    force=${2:-}
    cd /backups
    # Require checksums for both payloads, not just an arbitrary manifest.
    awk '$2 == "allar_db.sql.gz" || $2 == "*allar_db.sql.gz" { db=1 } $2 == "uploads.zip" || $2 == "*uploads.zip" { uploads=1 } END { exit !(db && uploads) }' SHA256SUMS.txt
    sha256sum -c SHA256SUMS.txt
    gzip -t allar_db.sql.gz
    unzip -t uploads.zip >/dev/null
    # The bundle is for a new installation. Its dump recreates every table, so importing it into
    # a running site would replace the content edited since and also remove the admin accounts,
    # the audit log and the visit statistics. "import --force" does it anyway.
    existing=$(mariadb -N -h mariadb -u "$DB_USER" "$DB_NAME" -e 'SELECT COUNT(*) FROM communities' 2>/dev/null || echo 0)
    if [ "$existing" != 0 ] && [ "$force" != --force ]; then
      echo "The database already has content ($existing learning sites). Importing the bundle would replace it" >&2
      echo "and remove the admin accounts, audit log and statistics." >&2
      echo "Back up first (backup now), then run: docker compose run --rm backup import --force" >&2
      exit 1
    fi
    # Unpack the media first, inside the volume: if anything fails, nothing has changed yet.
    staged=$(mktemp -d /restore-uploads/.import.XXXXXX)
    sql=$(mktemp /backups/.import.XXXXXX)
    trap 'rm -rf "$staged" "$sql"' EXIT HUP INT TERM
    unzip -q uploads.zip -d "$staged"
    gzip -dc allar_db.sql.gz > "$sql"
    mariadb -h mariadb -u "$DB_USER" "$DB_NAME" < "$sql"
    swap_uploads "$staged"
    rm -f "$sql"
    trap - EXIT HUP INT TERM
    echo "$(date -Iseconds) bundle imported"
    exit ;;
  loop)
    # The uploads volume may be created by this container first (owned by root);
    # the web container runs as uid 10001 and must be able to write to it.
    chown 10001:10001 /restore-uploads
    echo "$(date -Iseconds) backup scheduler started, daily at ${BACKUP_TIME:-02:00} (database kept $keep_days days, media $media_keep_days days)" ;;
  *) echo "Usage: backup [now|restore|import [--force]]" >&2; exit 2 ;;
esac
case "${BACKUP_TIME:-02:00}" in
  [01][0-9]:[0-5][0-9]|2[0-3]:[0-5][0-9]) ;;
  *) echo 'Invalid BACKUP_TIME (expected HH:MM, 00:00 to 23:59)' >&2; exit 2 ;;
esac
while :; do
  target=$(date -d "today ${BACKUP_TIME:-02:00}" +%s) || exit 1
  current=$(date +%s)
  if [ "$target" -le "$current" ]; then target=$(date -d "tomorrow ${BACKUP_TIME:-02:00}" +%s); fi
  sleep "$((target - current))"
  if ! sh /usr/local/bin/backup.sh now; then echo "$(date -Iseconds) backup failed" >&2; fi
done
