#!/usr/bin/env bash
# Nightly Postgres backup. Cron: 0 2 * * * /opt/hinthar/deploy/backup-db.sh
# Set BACKUP_REMOTE (rclone remote, e.g. "gdrive:hinthar-backups") for the OFFSITE copy.
set -euo pipefail
DIR=${BACKUP_DIR:-/var/backups/hinthar}
STAMP=$(date +%Y%m%d-%H%M%S)
mkdir -p "$DIR"
docker compose -f /opt/hinthar/deploy/docker-compose.yml exec -T db \
  pg_dump -U hinthar_app -Fc hinthar_core > "$DIR/hinthar-$STAMP.dump"
find "$DIR" -name 'hinthar-*.dump' -mtime +14 -delete
if [ -n "${BACKUP_REMOTE:-}" ]; then rclone copy "$DIR/hinthar-$STAMP.dump" "$BACKUP_REMOTE"; fi
# Restore test (monthly!): pg_restore -U hinthar_app -d hinthar_test --clean <dump>
