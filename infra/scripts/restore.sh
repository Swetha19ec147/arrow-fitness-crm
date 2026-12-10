#!/usr/bin/env bash
# Puts a backup back. WARNING: it replaces everything in the database.  Usage:  ./restore.sh backups/arrow-20261210-0230.sql.gz
set -euo pipefail
cd "$(dirname "$0")/.."
FILE=${1:?Give the backup file, for example backups/arrow-20261210-0230.sql.gz}
read -r -p "This replaces ALL current gym data with $FILE. Type YES to continue: " ok
[ "$ok" = "YES" ] || { echo "Cancelled."; exit 1; }
DC="docker compose -f docker-compose.yml --env-file .env"
$DC stop api worker
$DC exec -T postgres psql -U arrow_owner -d postgres -c "DROP DATABASE IF EXISTS arrow WITH (FORCE)" -c "CREATE DATABASE arrow OWNER arrow_owner"
gunzip -c "$FILE" | $DC exec -T postgres psql -U arrow_owner -d arrow -v ON_ERROR_STOP=1 > /dev/null
$DC up -d
echo "Restored from $FILE"
