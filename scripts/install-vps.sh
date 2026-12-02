#!/usr/bin/env bash
# ==============================================================================
# TOOL CÀI ĐẶT TỰ ĐỘNG HỆ THỐNG EMS LÊN VPS UBUNTU (1-CLICK INSTALLER)
# Tự động cấu hình: Timezone VN, SWAP 2GB, Docker + Log Limit, UFW Firewall,
# PostgreSQL 16, Backend, Frontend, Nginx Reverse Proxy, SSL HTTPS & Daily Backup
# ==============================================================================

set -euo pipefail

REPO_URL="https://github.com/RobertTran9393/ems-management-system.git"
APP_DIR="/opt/ems-management-system"

GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BOLD='\033[1m'
NC='\033[0m'

log_step() { echo -e "\n${BLUE}${BOLD}▶ [$1/10] $2${NC}"; }
log_ok()   { echo -e "${GREEN}  ✅ $1${NC}"; }
log_warn() { echo -e "${YELLOW}  ⚠️  $1${NC}"; }
log_err()  { echo -e "${RED}  ❌ $1${NC}"; }

# 0. Kiểm tra quyền root
if [ "$(id -u)" -ne 0 ]; then
  log_err "Vui lòng chạy script này bằng quyền root (sudo bash install-vps.sh)!"
  exit 1
fi

clear
echo -e "${BLUE}${BOLD}=================================================================${NC}"
echo -e "${BLUE}${BOLD}   TOOL CÀI ĐẶT TỰ ĐỘNG HỆ THỐNG QUẢN LÝ TRUNG TÂM EMS v2.0     ${NC}"
echo -e "${BLUE}${BOLD}   (Dành cho VPS Ubuntu 22.04 / 24.04 LTS - Chỉ cần nhấn Enter)  ${NC}"
echo -e "${BLUE}${BOLD}=================================================================${NC}\n"

# Tự động nhận diện IP công cộng của VPS
PUBLIC_IP=$(curl -4 -s --max-time 5 ifconfig.me || curl -4 -s --max-time 5 api.ipify.org || hostname -I | awk '{print $1}')
echo -e "🌐 Địa chỉ IP của VPS hiện tại: ${GREEN}${BOLD}${PUBLIC_IP}${NC}"
echo -e "💻 Tài nguyên máy chủ: $(nproc) CPU Core | RAM $(free -h | awk '/^Mem:/{print $2}') | Ổ cứng trống $(df -h / | awk 'NR==2{print $4}')\n"

# ==============================================================================
# HỎI THÔNG TIN CƠ BẢN (NGƯỜI DÙNG CHỈ CẦN NHẬP HOẶC NHẤN ENTER)
# ==============================================================================
echo -e "${YELLOW}${BOLD}--- BƯỚC NHẬP THÔNG TIN CƠ BẢN (Có thể nhấn Enter để dùng mặc định) ---${NC}"
read -rp "1. Nhập TÊN MIỀN của trung tâm (VD: ems.trungtam.vn) [Bỏ trống nếu muốn chạy thẳng bằng IP ${PUBLIC_IP}]: " DOMAIN_NAME
DOMAIN_NAME=$(echo "${DOMAIN_NAME:-}" | tr -d '[:space:]' | sed 's|^https\?://||' | sed 's|/$||')

SSL_EMAIL=""
if [ -n "$DOMAIN_NAME" ]; then
  read -rp "2. Nhập Email nhận thông báo chứng chỉ SSL miễn phí [vd: admin@${DOMAIN_NAME}]: " SSL_EMAIL
  SSL_EMAIL="${SSL_EMAIL:-admin@${DOMAIN_NAME}}"
  ACCESS_URL="https://${DOMAIN_NAME}"
else
  ACCESS_URL="http://${PUBLIC_IP}"
  echo -e "   👉 Hệ thống sẽ cài đặt chạy trực tiếp qua địa chỉ: ${GREEN}${ACCESS_URL}${NC}"
fi

echo ""
echo -e "3. Thông tin tài khoản ngân hàng tạo mã ${BOLD}VietQR tự động${NC} (có thể sửa lại sau trong giao diện Admin):"
echo -e "   (Gợi ý mã ngân hàng: MB Bank=970422, Vietcombank=970436, Techcombank=970407, BIDV=970418, ACB=970416, VPBank=970432)"
read -rp "   - Mã ngân hàng [mặc định 970422 - MB Bank]: " VIETQR_BANK_ID
VIETQR_BANK_ID="${VIETQR_BANK_ID:-970422}"

read -rp "   - Tên ngân hàng [mặc định MB Bank]: " VIETQR_BANK_NAME
VIETQR_BANK_NAME="${VIETQR_BANK_NAME:-MB Bank}"

read -rp "   - Số tài khoản nhận học phí [mặc định 123456789]: " VIETQR_ACCOUNT_NO
VIETQR_ACCOUNT_NO="${VIETQR_ACCOUNT_NO:-123456789}"

read -rp "   - Tên chủ tài khoản (IN HOA KHÔNG DẤU) [mặc định TRUNG TAM TOAN TRI TUE SBR]: " VIETQR_ACCOUNT_NAME
VIETQR_ACCOUNT_NAME="${VIETQR_ACCOUNT_NAME:-TRUNG TAM TOAN TRI TUE SBR}"

read -rp "4. Nạp sẵn tài khoản mẫu & cấu hình khởi tạo ban đầu (Seed)? [Y/n]: " DO_SEED
DO_SEED="${DO_SEED:-Y}"

echo -e "\n${GREEN}${BOLD}✅ Đã nhận đủ thông tin! Bắt đầu tự động cài đặt toàn bộ hệ thống...${NC}"
sleep 1

# ==============================================================================
# BƯỚC 1: CẬP NHẬT HỆ THỐNG & CÀI MÚI GIỜ VIỆT NAM
# ==============================================================================
log_step 1 "Thiết lập múi giờ Việt Nam (Asia/Ho_Chi_Minh) & cài công cụ cần thiết..."
timedatectl set-timezone Asia/Ho_Chi_Minh || true
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl wget git ufw nano htop openssl ca-certificates gnupg nginx certbot python3-certbot-nginx
log_ok "Đã thiết lập múi giờ $(date) và cài đặt gói nền tảng."

# ==============================================================================
# BƯỚC 2: TẠO BỘ NHỚ ẢO SWAP 2GB (CHỐNG TRÀN RAM CHO VPS 2GB)
# ==============================================================================
log_step 2 "Kiểm tra & thiết lập bộ nhớ ảo SWAP 2GB (Chống đứng máy khi build)..."
if [ "$(swapon --show | wc -l)" -eq 0 ] && [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=20 >/dev/null
  grep -q 'vm.swappiness' /etc/sysctl.conf || echo 'vm.swappiness=20' >> /etc/sysctl.conf
  log_ok "Đã tạo thành công 2GB SWAP ảo (vm.swappiness=20)."
else
  log_ok "Máy chủ đã có sẵn SWAP ($(swapon --show --noheadings | awk '{print $3}' | head -n1))."
fi

# ==============================================================================
# BƯỚC 3: CÀI ĐẶT DOCKER & GIỚI HẠN LOG (CHỐNG ĐẦY Ổ CỨNG 20GB)
# ==============================================================================
log_step 3 "Cài đặt Docker Engine, Docker Compose & cấu hình giới hạn dung lượng Log..."
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
  sh /tmp/get-docker.sh
  rm -f /tmp/get-docker.sh
fi
mkdir -p /etc/docker
cat <<'EOF' > /etc/docker/daemon.json
{
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "10m",
    "max-file": "3"
  }
}
EOF
systemctl enable docker >/dev/null 2>&1 || true
systemctl restart docker
log_ok "Docker $(docker --version | awk '{print $3}') & Compose đã sẵn sàng (giới hạn log 10MB x 3 file)."

# ==============================================================================
# BƯỚC 4: CẤU HÌNH TƯỜNG LỬA BẢO MẬT UFW
# ==============================================================================
log_step 4 "Thiết lập tường lửa UFW (Chỉ mở cổng SSH 22, HTTP 80, HTTPS 443)..."
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow 22/tcp >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null
log_ok "Đã khóa an toàn cổng Database 5432, chỉ mở 22 / 80 / 443."

# ==============================================================================
# BƯỚC 5: TẢI MÃ NGUỒN DỰ ÁN VỀ /opt/ems-management-system
# ==============================================================================
log_step 5 "Tải mã nguồn hệ thống EMS mới nhất từ GitHub..."
if [ -d "$APP_DIR/.git" ]; then
  cd "$APP_DIR"
  git fetch origin
  git reset --hard origin/main
  log_ok "Đã cập nhật mã nguồn mới nhất tại $APP_DIR."
else
  mkdir -p "$(dirname "$APP_DIR")"
  git clone "$REPO_URL" "$APP_DIR"
  cd "$APP_DIR"
  log_ok "Đã tải mã nguồn thành công vào $APP_DIR."
fi
chmod +x "$APP_DIR/scripts/"*.sh 2>/dev/null || true

# ==============================================================================
# BƯỚC 6: SINH FILE CẤU HÌNH BẢO MẬT .env
# ==============================================================================
log_step 6 "Tạo tệp cấu hình môi trường (.env) với khóa mã hóa ngẫu nhiên..."
if [ -f "$APP_DIR/.env" ]; then
  log_warn "Phát hiện file .env cũ — giữ nguyên mật khẩu DB & JWT cũ để bảo toàn dữ liệu, chỉ cập nhật URL & VietQR."
  # shellcheck disable=SC1090
  source "$APP_DIR/.env" || true
fi

DB_USER="${POSTGRES_USER:-ems_admin}"
DB_NAME="${POSTGRES_DB:-ems_production}"
DB_PASS="${POSTGRES_PASSWORD:-$(openssl rand -hex 16)}"
JWT_KEY="${JWT_SECRET:-$(openssl rand -hex 32)}"

cat <<EOF > "$APP_DIR/.env"
# Tự động tạo bởi EMS 1-Click VPS Installer lúc $(date)
POSTGRES_USER=${DB_USER}
POSTGRES_PASSWORD=${DB_PASS}
POSTGRES_DB=${DB_NAME}
DATABASE_PORT=5432
DATABASE_URL="postgresql://${DB_USER}:${DB_PASS}@postgres:5432/${DB_NAME}?schema=public"

NODE_ENV=production
PORT=8000
JWT_SECRET=${JWT_KEY}

VIETQR_BANK_ID="${VIETQR_BANK_ID}"
VIETQR_BANK_NAME="${VIETQR_BANK_NAME}"
VIETQR_ACCOUNT_NO="${VIETQR_ACCOUNT_NO}"
VIETQR_ACCOUNT_NAME="${VIETQR_ACCOUNT_NAME}"

VITE_API_URL=${ACCESS_URL}
EOF
chmod 600 "$APP_DIR/.env"
log_ok "Đã tạo file .env bảo mật (chmod 600)."

# ==============================================================================
# BƯỚC 7: BUILD & KHỞI CHẠY TOÀN BỘ DOCKER CONTAINERS
# ==============================================================================
log_step 7 "Build & khởi chạy PostgreSQL 16 + Backend Node.js + Frontend React (mất ~1-3 phút)..."
cd "$APP_DIR"
docker compose up -d --build

echo "  ⏳ Đang chờ Backend và Database sẵn sàng..."
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

if curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1; then
  log_ok "Backend API đã hoạt động ổn định tại 127.0.0.1:8000."
else
  log_warn "Backend đang khởi động chậm — bạn có thể xem chi tiết bằng lệnh: docker compose logs -f backend"
fi

if [[ "$DO_SEED" =~ ^[Yy]$ ]]; then
  echo "  🌱 Đang đồng bộ bảng CSDL & nạp dữ liệu tài khoản khởi tạo..."
  docker compose exec -T backend npx prisma db push >/dev/null
  docker compose exec -T backend npm run prisma:seed || true
  log_ok "Đã nạp xong tài khoản quản trị & dữ liệu mẫu ban đầu."
fi

# ==============================================================================
# BƯỚC 8: CẤU HÌNH NGINX REVERSE PROXY & SSL (HTTPS)
# ==============================================================================
log_step 8 "Cấu hình Nginx Reverse Proxy & chứng chỉ bảo mật SSL..."
SERVER_NAME="${DOMAIN_NAME:-_}"

cat <<EOF > /etc/nginx/sites-available/ems.conf
server {
    listen 80;
    listen [::]:80;
    server_name ${SERVER_NAME};

    client_max_body_size 25M;

    gzip on;
    gzip_vary on;
    gzip_proxied any;
    gzip_comp_level 6;
    gzip_types text/plain text/css text/xml application/json application/javascript application/rss+xml image/svg+xml;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-XSS-Protection "1; mode=block" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    location /api/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 90;
    }

    location /uploads/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        expires 7d;
        add_header Cache-Control "public, max-age=604800, immutable";
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF

ln -sf /etc/nginx/sites-available/ems.conf /etc/nginx/sites-enabled/ems.conf
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable nginx >/dev/null 2>&1 || true
systemctl reload nginx
log_ok "Nginx Reverse Proxy đã hoạt động (hỗ trợ tải ảnh biên lai 25MB + Gzip)."

if [ -n "$DOMAIN_NAME" ]; then
  echo "  🔒 Đang đăng ký chứng chỉ SSL HTTPS miễn phí từ Let's Encrypt cho ${DOMAIN_NAME}..."
  if certbot --nginx -d "$DOMAIN_NAME" --non-interactive --agree-tos -m "$SSL_EMAIL" --redirect; then
    log_ok "Đã cấp chứng chỉ SSL HTTPS thành công cho https://${DOMAIN_NAME}!"
  else
    log_warn "Chưa cấp được SSL ngay (có thể DNS tên miền ${DOMAIN_NAME} chưa trỏ về IP ${PUBLIC_IP})."
    log_warn "Tạm thời truy cập bằng http://${DOMAIN_NAME}. Sau khi trỏ DNS xong, gõ 'ems-menu' -> chọn mục 5 để bật SSL!"
    # Fallback Frontend API URL to http if SSL failed so site still works immediately
    sed -i "s|^VITE_API_URL=https://${DOMAIN_NAME}|VITE_API_URL=http://${DOMAIN_NAME}|" "$APP_DIR/.env"
    docker compose up -d --build frontend >/dev/null
    ACCESS_URL="http://${DOMAIN_NAME}"
  fi
fi

# ==============================================================================
# BƯỚC 9: CÀI LỊCH SAO LƯU TỰ ĐỘNG (2:00 SÁNG) & LỆNH QUẢN TRỊ 'ems-menu'
# ==============================================================================
log_step 9 "Cài đặt tự động sao lưu CSDL 2:00 sáng hàng ngày & lệnh quản trị 'ems-menu'..."
CRON_JOB="0 2 * * * /bin/bash ${APP_DIR}/scripts/backup.sh >> /var/log/ems_backup.log 2>&1"
(crontab -l 2>/dev/null | grep -v "ems-management-system/scripts/backup.sh" || true; echo "$CRON_JOB") | crontab -

ln -sf "${APP_DIR}/scripts/ems-menu.sh" /usr/local/bin/ems-menu
chmod +x /usr/local/bin/ems-menu
log_ok "Đã đặt lịch sao lưu tự động 02:00 sáng & cài lệnh nhanh: gõ 'ems-menu' để quản lý VPS."

# ==============================================================================
# BƯỚC 10: DỌN RÁC DOCKER & BÁO CÁO KẾT QUẢ
# ==============================================================================
log_step 10 "Dọn dẹp bộ nhớ tạm & hoàn tất cài đặt..."
docker image prune -f >/dev/null 2>&1 || true

echo -e "\n${GREEN}${BOLD}=================================================================${NC}"
echo -e "${GREEN}${BOLD}         🎉 CÀI ĐẶT HỆ THỐNG EMS LÊN VPS THÀNH CÔNG! 🎉         ${NC}"
echo -e "${GREEN}${BOLD}=================================================================${NC}"
echo -e "🌐 Địa chỉ truy cập ứng dụng : ${BOLD}${ACCESS_URL}${NC}"
echo -e "🔑 Tài khoản Quản Trị (Admin): ${BOLD}admin@sbr.edu.vn${NC} / Mật khẩu: ${BOLD}123456${NC}"
echo -e "💰 Tài khoản Kế Toán         : ${BOLD}ketoan@sbr.edu.vn${NC} / Mật khẩu: ${BOLD}123456${NC}"
echo -e "📚 Tài khoản Giáo Vụ         : ${BOLD}giaovu@sbr.edu.vn${NC} / Mật khẩu: ${BOLD}123456${NC}"
echo -e "🎓 Tài khoản Giáo Viên       : ${BOLD}gv.ngoc@sbr.edu.vn${NC} / Mật khẩu: ${BOLD}123456${NC}"
echo -e "🎯 Tài khoản Sale Tuyển Sinh : ${BOLD}sale@sbr.edu.vn${NC} / Mật khẩu: ${BOLD}123456${NC}"
echo -e "${YELLOW}👉 LƯU Ý: Hãy đăng nhập và bấm biểu tượng 🔑 ở góc dưới trái để đổi mật khẩu ngay!${NC}"
echo -e "${BLUE}🛠️  Mẹo quản trị dễ dàng: Từ nay mỗi khi vào VPS chỉ cần gõ lệnh: ${BOLD}ems-menu${NC}"
echo -e "${GREEN}${BOLD}=================================================================${NC}\n"
