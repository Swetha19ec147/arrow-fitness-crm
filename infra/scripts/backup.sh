#!/usr/bin/env bash
# Nightly database backup: a compressed copy of the whole gym database in infra/backups/, keeping the last 30.
# Add to the server's crontab (crontab -e):
#   30 2 * * *  /opt/arrow-fitness/infra/scripts/backup.sh
# Then copy infra/backups/ off the server (another machine or cloud drive) so a dead server does not take the backups too.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p backups
FILE="backups/arrow-$(date +%Y%m%d-%H%M).sql.gz"
docker compose -f docker-compose.yml --env-file .env exec -T postgres pg_dump -U arrow_owner -d arrow | gzip > "$FILE"
# A tiny file means the dump failed.
[ "$(stat -c %s "$FILE")" -gt 2000 ] || { echo "Backup looks empty: $FILE" >&2; rm -f "$FILE"; exit 1; }
ls -1t backups/arrow-*.sql.gz | tail -n +31 | xargs -r rm -f
echo "Backup saved: $FILE"
