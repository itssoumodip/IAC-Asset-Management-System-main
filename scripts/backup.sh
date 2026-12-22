#!/usr/bin/env bash
# Saves the live database to ~/iac-backups, checks the file is readable and keeps the last 14 days.
# Usage (from the project folder on the server): bash scripts/backup.sh
#   BACKUP_DIR=...      another folder
#   BACKUP_S3_URI=s3://bucket/path   also copy it off the server (needs the AWS CLI set up)
# The file holds personal data: never put it in git or share it.
set -euo pipefail
cd "$(dirname "$0")/.."

DIR="${BACKUP_DIR:-$HOME/iac-backups}"
FILE="$DIR/iac-$(date +%F-%H%M%S).dump"
DB=(docker compose --env-file .env.production -f infra/docker-compose.prod.yml exec -T db)

umask 077
mkdir -p "$DIR"
trap 'rm -f "$FILE.part"' EXIT

"${DB[@]}" pg_dump -U iac_owner -Fc iac > "$FILE.part"
# An unreadable or cut-off file fails here and is not kept as a backup.
"${DB[@]}" pg_restore --list < "$FILE.part" > /dev/null
mv "$FILE.part" "$FILE"
echo "Saved $FILE ($(du -h "$FILE" | cut -f1))"

if [ -n "${BACKUP_S3_URI:-}" ]; then
  aws s3 cp --only-show-errors "$FILE" "${BACKUP_S3_URI%/}/$(basename "$FILE")"
  echo "Copied to $BACKUP_S3_URI"
fi

# Only this script's own files, and only after today's backup succeeded.
find "$DIR" -maxdepth 1 -name 'iac-*.dump' -mtime +14 -delete
