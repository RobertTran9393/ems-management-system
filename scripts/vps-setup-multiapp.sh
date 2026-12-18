#!/usr/bin/env bash
# ==============================================================================
# TOOL CÀI ĐẶT NỀN TẢNG VPS ĐA ỨNG DỤNG (MULTI-APP VPS PLATFORM)
# Tối ưu cho: Ubuntu 24.04 LTS • 4 vCPU Core • 8 GB RAM • 50 GB SSD
# Cho phép chạy song song nhiều ứng dụng độc lập trong /srv/apps/<ten-app>
# ==============================================================================

set -euo pipefail

REPO_RAW="https://raw.githubusercontent.com/RobertTran9393/ems-management-system/main"
APPS_ROOT="/srv/apps"
DEPLOY_KEY="/root/.ssh/github_actions_deploy"

GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BOLD='\033[1m'
NC='\033[0m'

log_step() { echo -e "\n${BLUE}${BOLD}▶ [$1/9] $2${NC}"; }
log_ok()   { echo -e "${GREEN}  ✅ $1${NC}"; }
log_warn() { echo -e "${YELLOW}  ⚠️  $1${NC}"; }
log_err()  { echo -e "${RED}  ❌ $1${NC}"; }

if [ "$(id -u)" -ne 0 ]; then
  log_err "Vui lòng chạy bằng quyền root (sudo bash vps-setup-multiapp.sh)!"
  exit 1
fi

clear
echo -e "${BLUE}${BOLD}======================================================================${NC}"
echo -e "${BLUE}${BOLD}   CÀI ĐẶT NỀN TẢNG VPS ĐA ỨNG DỤNG (UBUNTU 24.04 - 4 CORE / 8GB)     ${NC}"
echo -e "${BLUE}${BOLD}   Hỗ trợ chạy nhiều ứng dụng song song + Auto-Deploy từ GitHub       ${NC}"
echo -e "${BLUE}${BOLD}======================================================================${NC}\n"

PUBLIC_IP=$(curl -4 -s --max-time 5 ifconfig.me || curl -4 -s --max-time 5 api.ipify.org || hostname -I | awk '{print $1}')
echo -e "🌐 IP VPS hiện tại : ${GREEN}${BOLD}${PUBLIC_IP}${NC}"
echo -e "💻 Phần cứng VPS   : $(nproc) Core CPU | RAM $(free -h | awk '/^Mem:/{print $2}') | SSD trống $(df -h / | awk 'NR==2{print $4}')"
echo -e "🐧 Hệ điều hành    : $(lsb_release -ds 2>/dev/null || grep PRETTY_NAME /etc/os-release | cut -d'"' -f2)\n"

# ==============================================================================
# BƯỚC 1: CẬP NHẬT HỆ THỐNG & MÚI GIỜ VIỆT NAM
# ==============================================================================
log_step 1 "Cài đặt múi giờ Việt Nam (Asia/Ho_Chi_Minh) & cập nhật Ubuntu 24.04..."
timedatectl set-timezone Asia/Ho_Chi_Minh || true
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get upgrade -y -qq
apt-get install -y -qq \
  curl wget git ufw fail2ban nano htop unzip jq openssl \
  ca-certificates gnupg lsb-release nginx certbot python3-certbot-nginx
log_ok "Hệ điều hành đã cập nhật • Giờ máy chủ: $(date)"

# ==============================================================================
# BƯỚC 2: TẠO SWAP 4GB & TỐI ƯU HIỆU NĂNG MẠNG / RAM 8GB
# ==============================================================================
log_step 2 "Thiết lập bộ nhớ ảo SWAP 4GB & tối ưu tham số Kernel cho 4 Core / 8GB RAM..."
if [ "$(swapon --show | wc -l)" -eq 0 ] && [ ! -f /swapfile ]; then
  fallocate -l 4G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=4096 status=none
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  log_ok "Đã tạo 4GB SWAP bảo vệ tràn RAM khi build đồng thời nhiều ứng dụng."
else
  SWAP_SIZE=$(swapon --show --noheadings | awk 'NR==1{print $3}')
  log_ok "Đã có sẵn SWAP (${SWAP_SIZE:-OK})."
fi

cat <<'EOF' > /etc/sysctl.d/99-vps-multiapp.conf
# Ưu tiên dùng RAM thật 8GB cho tốc độ cao, chỉ dùng SWAP khi thật sự cần
vm.swappiness = 10
vm.vfs_cache_pressure = 50
# Tăng giới hạn kết nối mạng cho Nginx khi phục vụ nhiều ứng dụng cùng lúc
net.core.somaxconn = 4096
net.ipv4.tcp_max_syn_backlog = 4096
EOF
sysctl --system >/dev/null 2>&1 || true
log_ok "Đã áp dụng tối ưu RAM & kết nối mạng."

# ==============================================================================
# BƯỚC 3: CÀI ĐẶT DOCKER ENGINE + COMPOSE V2 + BUILDKIT + LOG LIMIT
# ==============================================================================
log_step 3 "Cài đặt Docker Engine, Docker Compose v2 & giới hạn dung lượng Log..."
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
  sh /tmp/get-docker.sh
  rm -f /tmp/get-docker.sh
fi

mkdir -p /etc/docker
cat <<'EOF' > /etc/docker/daemon.json
{
  "features": { "buildkit": true },
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "20m",
    "max-file": "3"
  }
}
EOF
systemctl enable docker >/dev/null 2>&1 || true
systemctl restart docker

# Tạo mạng Docker dùng chung cho các ứng dụng nếu cần liên kết nội bộ
docker network inspect vps_shared_net >/dev/null 2>&1 || docker network create vps_shared_net >/dev/null
log_ok "Docker $(docker --version | awk '{print $3}') & Compose v2 sẵn sàng."

# ==============================================================================
# BƯỚC 4: BẢO MẬT TƯỜNG LỬA UFW & CHỐNG DÒ MẬT KHẨU SSH (FAIL2BAN)
# ==============================================================================
log_step 4 "Thiết lập Tường lửa UFW (22/80/443) & Fail2ban chống tấn công SSH..."
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow 22/tcp >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

# Cấu hình Fail2ban chuẩn cho Ubuntu 24.04 (dùng systemd backend)
cat <<'EOF' > /etc/fail2ban/jail.d/sshd.local
[sshd]
enabled = true
backend = systemd
port = ssh
maxretry = 5
findtime = 10m
bantime = 1h
EOF
systemctl enable fail2ban >/dev/null 2>&1 || true
systemctl restart fail2ban
log_ok "UFW & Fail2ban đang bảo vệ máy chủ (tự khóa IP dò sai mật khẩu SSH 5 lần)."

# ==============================================================================
# BƯỚC 5: TỐI ƯU NGINX REVERSE PROXY ĐA ỨNG DỤNG
# ==============================================================================
log_step 5 "Cấu hình Nginx Reverse Proxy dùng chung cho nhiều tên miền / ứng dụng..."
{
  echo "# Tối ưu cho nhiều ứng dụng chạy đồng thời trên VPS 4 Core"
  grep -Eq '^[[:space:]]*server_names_hash_bucket_size[[:space:]]' /etc/nginx/nginx.conf || echo "server_names_hash_bucket_size 128;"
  grep -Eq '^[[:space:]]*client_max_body_size[[:space:]]' /etc/nginx/nginx.conf || echo "client_max_body_size 30M;"
  grep -Eq '^[[:space:]]*server_tokens[[:space:]]' /etc/nginx/nginx.conf || echo "server_tokens off;"
} > /etc/nginx/conf.d/00-multiapp-tuning.conf

rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable nginx >/dev/null 2>&1 || true
systemctl restart nginx
log_ok "Nginx đa tên miền đã sẵn sàng (tắt lộ phiên bản, hỗ trợ upload 30MB)."

# ==============================================================================
# BƯỚC 6: TẠO CẤU TRÚC THƯ MỤC ĐA ỨNG DỤNG (/srv/apps)
# ==============================================================================
log_step 6 "Khởi tạo thư mục chuẩn hóa đa ứng dụng (/srv/apps & /var/backups)..."
mkdir -p "$APPS_ROOT" /var/backups /var/log/vps-apps
log_ok "Mọi ứng dụng sau này sẽ được lưu gọn gàng tại: $APPS_ROOT/<ten-ung-dung>"

# ==============================================================================
# BƯỚC 7: TẠO KHÓA SSH TỰ ĐỘNG CẬP NHẬT CHO GITHUB ACTIONS (AUTO-DEPLOY)
# ==============================================================================
log_step 7 "Khởi tạo SSH Deploy Key dành riêng cho tính năng Tự Động Cập Nhật từ GitHub..."
mkdir -p /root/.ssh
chmod 700 /root/.ssh
touch /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys

if [ ! -f "$DEPLOY_KEY" ]; then
  ssh-keygen -t ed25519 -C "github-actions-autodeploy@${PUBLIC_IP}" -f "$DEPLOY_KEY" -N "" >/dev/null
  cat "${DEPLOY_KEY}.pub" >> /root/.ssh/authorized_keys
  log_ok "Đã tạo mới khóa Auto-Deploy tại: $DEPLOY_KEY"
else
  grep -qxF "$(cat "${DEPLOY_KEY}.pub")" /root/.ssh/authorized_keys || cat "${DEPLOY_KEY}.pub" >> /root/.ssh/authorized_keys
  log_ok "Giữ nguyên khóa Auto-Deploy hiện có tại: $DEPLOY_KEY"
fi

# ==============================================================================
# BƯỚC 8: CÀI ĐẶT BẢNG ĐIỀU KHIỂN QUẢN LÝ ĐA ỨNG DỤNG 'vps-manager'
# ==============================================================================
log_step 8 "Cài đặt công cụ quản lý đa ứng dụng (lệnh: vps-manager)..."
SCRIPT_LOCAL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "${SCRIPT_LOCAL_DIR}/vps-manager.sh" ]; then
  cp "${SCRIPT_LOCAL_DIR}/vps-manager.sh" /usr/local/bin/vps-manager
else
  curl -fsSL "${REPO_RAW}/scripts/vps-manager.sh" -o /usr/local/bin/vps-manager
fi
sed -i 's/\r$//' /usr/local/bin/vps-manager
chmod +x /usr/local/bin/vps-manager
log_ok "Đã cài xong lệnh 'vps-manager' — chỉ cần gõ 'vps-manager' để thêm/sửa/xóa nhiều ứng dụng!"

# ==============================================================================
# BƯỚC 9: ĐẶT LỊCH TỰ ĐỘNG DỌN RÁC DOCKER CACHE HÀNG TUẦN (GIỮ SSD 50GB LUÔN SẠCH)
# ==============================================================================
log_step 9 "Thiết lập tự động dọn dẹp bộ nhớ đệm build cũ vào 4:00 sáng Chủ Nhật..."
CLEAN_CRON='0 4 * * 0 /usr/bin/docker builder prune -f --filter "until=168h" >> /var/log/vps-apps/docker-clean.log 2>&1'
(crontab -l 2>/dev/null | grep -v "docker builder prune" || true; echo "$CLEAN_CRON") | crontab -
log_ok "Đã đặt lịch bảo trì SSD tự động hàng tuần (an toàn 100% cho dữ liệu)."

echo -e "\n${GREEN}${BOLD}======================================================================${NC}"
echo -e "${GREEN}${BOLD}   🎉 HOÀN TẤT CÀI ĐẶT NỀN TẢNG VPS ĐA ỨNG DỤNG (4 CORE / 8GB)! 🎉   ${NC}"
echo -e "${GREEN}${BOLD}======================================================================${NC}"
echo -e "🌐 IP VPS của bạn  : ${BOLD}${PUBLIC_IP}${NC}"
echo -e "📂 Kho ứng dụng    : ${BOLD}/srv/apps/${NC}"
echo -e "🛠️  Lệnh quản trị   : ${YELLOW}${BOLD}vps-manager${NC}  (Quản lý EMS + cài thêm nhiều app khác)"
echo -e "${GREEN}${BOLD}======================================================================${NC}\n"

read -rp "👉 Bạn có muốn mở ngay 'vps-manager' để cài đặt ứng dụng EMS lên VPS không? [Y/n]: " OPEN_MGR
OPEN_MGR="${OPEN_MGR:-Y}"
if [[ "$OPEN_MGR" =~ ^[Yy]$ ]]; then
  exec /usr/local/bin/vps-manager
fi
