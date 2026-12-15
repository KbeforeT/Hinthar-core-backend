#!/usr/bin/env bash
# Nightly PostgreSQL backup (non-Docker).
# Cron example: 0 2 * * * /opt/hinthar/deploy/backup-db.sh
# Optional env vars:
#   DATABASE_URL   - PostgreSQL connection URI (or uses PGUSER/PGDATABASE defaults)
#   AGE_RECIPIENT  - age public key for encrypted .dump.age backups (recommended)
#   BACKUP_REMOTE  - rclone remote (e.g. "gdrive:hinthar-backups") for offsite copy
set -euo pipefail

DIR="${BACKUP_DIR:-/var/backups/hinthar}"
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$DIR"
chmod 700 "$DIR"

if [ -n "${DATABASE_URL:-}" ]; then
  DUMP_CMD=(pg_dump "$DATABASE_URL" -Fc)
else
  DUMP_CMD=(pg_dump -U "${PGUSER:-hinthar_app}" -Fc "${PGDATABASE:-hinthar_core}")
fi

if [ -n "${AGE_RECIPIENT:-}" ]; then
  OUT="$DIR/hinthar-$STAMP.dump.age"
  "${DUMP_CMD[@]}" | age -r "$AGE_RECIPIENT" -o "$OUT"
else
  OUT="$DIR/hinthar-$STAMP.dump"
  "${DUMP_CMD[@]}" > "$OUT"
fi

chmod 600 "$OUT"
find "$DIR" \( -name 'hinthar-*.dump' -o -name 'hinthar-*.dump.age' \) -mtime +14 -delete

if [ -n "${BACKUP_REMOTE:-}" ]; then
  rclone copy "$OUT" "$BACKUP_REMOTE"
fi

# Monthly restore drill:
#   Unencrypted: pg_restore -U hinthar_app -d hinthar_test --clean "$OUT"
#   Encrypted:   age -d -i /root/backup.key "$OUT" | pg_restore -U hinthar_app -d hinthar_test --clean
