#!/usr/bin/env bash
# ==============================================================================
# SCRIPT CẬP NHẬT TỰ ĐỘNG HỆ THỐNG EMS TRÊN VPS (1-CLICK / CI-CD UPDATE)
# Hỗ trợ chạy từ mọi thư mục (/srv/apps/ems hoặc /opt/ems-management-system)
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(dirname "$SCRIPT_DIR")"
cd "$APP_DIR"

echo "📂 Thư mục ứng dụng: $APP_DIR"
echo "🚀 [1/5] Kéo mã nguồn mới nhất từ GitHub (origin/main)..."
git fetch origin main
git reset --hard origin/main
chmod +x "$APP_DIR/scripts/"*.sh 2>/dev/null || true

echo "📦 [2/5] Build và khởi động lại các Container (Backend, Frontend)..."
export DOCKER_BUILDKIT=1
docker compose build
docker compose up -d

echo "🗄️ [3/5] Chờ Backend sẵn sàng & tự động cập nhật Schema PostgreSQL..."
sleep 3
docker compose exec -T backend npx prisma db push

echo "🧹 [4/5] Dọn dẹp các Docker image cũ để tiết kiệm ổ cứng SSD..."
docker image prune -f >/dev/null 2>&1 || true

echo "✅ [5/5] Trạng thái các dịch vụ EMS đang chạy:"
docker compose ps

echo "🎉 CẬP NHẬT HỆ THỐNG EMS THÀNH CÔNG lúc $(date)!"
