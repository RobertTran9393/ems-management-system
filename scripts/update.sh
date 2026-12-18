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
sleep 4
docker compose exec -T backend npx prisma db push

# Nếu database chưa có tài khoản nào (lần cài đầu), tự động nạp dữ liệu khởi tạo an toàn
USER_COUNT=$(docker compose exec -T backend node -e "const {PrismaClient}=require('@prisma/client'); const p=new PrismaClient(); p.user.count().then(c=>{console.log(c); process.exit(0);}).catch(()=>process.exit(1));" 2>/dev/null | tr -d '[:space:]' || echo "1")
if [ "$USER_COUNT" = "0" ]; then
  echo "🌱 Phát hiện Database trống -> Đang nạp tài khoản quản trị ban đầu (Seed)..."
  docker compose exec -T backend npm run prisma:seed
fi

echo "🧹 [4/5] Dọn dẹp các Docker image cũ để tiết kiệm ổ cứng SSD..."
docker image prune -f >/dev/null 2>&1 || true

echo "✅ [5/5] Trạng thái các dịch vụ EMS đang chạy:"
docker compose ps

echo "🎉 CẬP NHẬT HỆ THỐNG EMS THÀNH CÔNG lúc $(date)!"
