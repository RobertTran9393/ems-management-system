#!/usr/bin/env bash
# ==============================================================================
# SCRIPT SAO LƯU TỰ ĐỘNG CƠ SỞ DỮ LIỆU POSTGRESQL CỦA EMS (DAILY BACKUP)
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(dirname "$SCRIPT_DIR")"

BACKUP_DIR="/var/backups/ems_database"
mkdir -p "$BACKUP_DIR"

TIMESTAMP=$(date +"%Y-%m-%d_%H%M%S")
BACKUP_FILE="$BACKUP_DIR/ems_backup_$TIMESTAMP.sql.gz"

echo "💾 [$(date)] Đang bắt đầu sao lưu cơ sở dữ liệu EMS..."

ENV_FILE="$APP_DIR/.env"
if [ -f "$ENV_FILE" ]; then
    set -a
    # shellcheck disable=SC1090
    source "$ENV_FILE"
    set +a
fi

DB_USER="${POSTGRES_USER:-ems_user}"
DB_NAME="${POSTGRES_DB:-ems_db}"

docker exec ems_postgres pg_dump -U "$DB_USER" "$DB_NAME" | gzip > "$BACKUP_FILE"

FILE_SIZE=$(du -h "$BACKUP_FILE" | cut -f1)
echo "✅ Sao lưu thành công: $BACKUP_FILE (Dung lượng: $FILE_SIZE)"

echo "🧹 Đang dọn dẹp các bản sao lưu cũ hơn 14 ngày..."
find "$BACKUP_DIR" -type f -name "ems_backup_*.sql.gz" -mtime +14 -delete

echo "🎉 Hoàn tất sao lưu lúc: $(date)"
