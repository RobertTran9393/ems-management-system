#!/usr/bin/env bash
# ==============================================================================
# VPS MULTI-APP MANAGER (Gõ lệnh 'vps-manager' bất cứ lúc nào trên VPS)
# Quản lý đồng thời ứng dụng EMS + bất kỳ ứng dụng web/Docker nào khác trên 1 VPS
# ==============================================================================

set -uo pipefail

APPS_ROOT="/srv/apps"
EMS_REPO="https://github.com/RobertTran9393/ems-management-system.git"
EMS_DIR="${APPS_ROOT}/ems"
DEPLOY_KEY="/root/.ssh/github_actions_deploy"

GREEN='\033[0;32m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BOLD='\033[1m'
NC='\033[0m'

mkdir -p "$APPS_ROOT"
PUBLIC_IP=$(curl -4 -s --max-time 4 ifconfig.me || curl -4 -s --max-time 4 api.ipify.org || hostname -I | awk '{print $1}')

pause() {
  echo ""
  read -rp "Nhấn Enter để quay lại Menu Chính..."
}

# Tìm cổng trống kế tiếp bắt đầu từ 1 cổng chỉ định
find_free_port() {
  local port="$1"
  while ss -tln 2>/dev/null | awk '{print $4}' | grep -qE "[:.]${port}$"; do
    port=$((port + 1))
  done
  echo "$port"
}

# ==============================================================================
# CHỨC NĂNG 1: CÀI ĐẶT / TRIỂN KHAI ỨNG DỤNG EMS LÊN /srv/apps/ems
# ==============================================================================
install_ems_app() {
  echo -e "\n${CYAN}${BOLD}=== CÀI ĐẶT / CẤU HÌNH ỨNG DỤNG EMS (/srv/apps/ems) ===${NC}"
  local default_fe_port default_be_port default_db_port
  default_fe_port=$(find_free_port 3001)
  default_be_port=$(find_free_port 8001)
  default_db_port=$(find_free_port 5433)

  read -rp "1. Nhập TÊN MIỀN cho EMS (VD: ems.tenmien.vn) [Bỏ trống nếu chạy qua IP ${PUBLIC_IP}]: " domain
  domain=$(echo "${domain:-}" | sed 's|^https\?://||' | sed 's|/.*||' | tr -cd 'a-zA-Z0-9.-' | tr '[:upper:]' '[:lower:]')

  local ssl_email="" access_url=""
  if [ -n "$domain" ]; then
    read -rp "   Email nhận thông báo SSL miễn phí [admin@${domain}]: " ssl_email
    ssl_email="${ssl_email:-admin@${domain}}"
    access_url="https://${domain}"
  else
    access_url="http://${PUBLIC_IP}"
  fi

  read -rp "2. Cổng nội bộ Frontend [Enter = ${default_fe_port}]: " fe_port
  fe_port="${fe_port:-$default_fe_port}"
  read -rp "3. Cổng nội bộ Backend  [Enter = ${default_be_port}]: " be_port
  be_port="${be_port:-$default_be_port}"
  read -rp "4. Cổng nội bộ Postgres [Enter = ${default_db_port}]: " db_port
  db_port="${db_port:-$default_db_port}"

  echo -e "\n5. Cấu hình VietQR nhận học phí (nhấn Enter để dùng mặc định, có thể sửa trong Admin):"
  read -rp "   - Mã ngân hàng [970422 - MB Bank]: " bank_id
  bank_id="${bank_id:-970422}"
  read -rp "   - Tên ngân hàng [MB Bank]: " bank_name
  bank_name="${bank_name:-MB Bank}"
  read -rp "   - Số tài khoản [123456789]: " acc_no
  acc_no="${acc_no:-123456789}"
  read -rp "   - Chủ tài khoản [TRUNG TAM TOAN TRI TUE SBR]: " acc_name
  acc_name="${acc_name:-TRUNG TAM TOAN TRI TUE SBR}"

  read -rp "6. Nạp sẵn tài khoản mẫu ban đầu (Seed)? [Y/n]: " do_seed
  do_seed="${do_seed:-Y}"

  echo -e "\n${YELLOW}▶ Đang tải mã nguồn EMS vào ${EMS_DIR}...${NC}"
  if [ -d "${EMS_DIR}/.git" ]; then
    cd "$EMS_DIR" && git fetch origin main && git reset --hard origin/main
  else
    git clone "$EMS_REPO" "$EMS_DIR"
    cd "$EMS_DIR"
  fi
  chmod +x "${EMS_DIR}/scripts/"*.sh 2>/dev/null || true

  # Giữ nguyên mật khẩu DB & JWT nếu đã cài trước đó
  if [ -f "${EMS_DIR}/.env" ]; then
    set -a
    # shellcheck disable=SC1090
    source "${EMS_DIR}/.env" || true
    set +a
  fi

  local db_user="${POSTGRES_USER:-ems_admin}"
  local db_name="${POSTGRES_DB:-ems_production}"
  local db_pass="${POSTGRES_PASSWORD:-$(openssl rand -hex 16)}"
  local jwt_key="${JWT_SECRET:-$(openssl rand -hex 32)}"

  cat <<EOF > "${EMS_DIR}/.env"
# EMS Multi-App Production Config
POSTGRES_USER=${db_user}
POSTGRES_PASSWORD=${db_pass}
POSTGRES_DB=${db_name}
DATABASE_PORT=${db_port}
DATABASE_URL="postgresql://${db_user}:${db_pass}@postgres:5432/${db_name}?schema=public"

NODE_ENV=production
PORT=8000
BACKEND_PORT=${be_port}
FRONTEND_PORT=${fe_port}
JWT_SECRET=${jwt_key}

VIETQR_BANK_ID="${bank_id}"
VIETQR_BANK_NAME="${bank_name}"
VIETQR_ACCOUNT_NO="${acc_no}"
VIETQR_ACCOUNT_NAME="${acc_name}"

VITE_API_URL=${access_url}
EOF
  chmod 600 "${EMS_DIR}/.env"

  echo -e "${YELLOW}▶ Đang build & khởi chạy Docker Containers cho EMS (Frontend:${fe_port}, Backend:${be_port})...${NC}"
  export DOCKER_BUILDKIT=1
  docker compose up -d --build

  echo -e "${YELLOW}▶ Đang chờ Backend EMS sẵn sàng...${NC}"
  for i in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:${be_port}/health" >/dev/null 2>&1; then
      break
    fi
    sleep 2
  done

  if [[ "$do_seed" =~ ^[Yy]$ ]]; then
    echo -e "${YELLOW}▶ Đang đồng bộ Database & nạp tài khoản mẫu...${NC}"
    docker compose exec -T backend npx prisma db push >/dev/null
    docker compose exec -T backend npm run prisma:seed || true
  fi

  # Cấu hình Nginx riêng cho EMS (/etc/nginx/sites-available/ems.conf)
  local server_name="${domain:-_}"
  cat <<EOF > /etc/nginx/sites-available/ems.conf
server {
    listen 80;
    listen [::]:80;
    server_name ${server_name};

    client_max_body_size 30M;

    gzip on;
    gzip_vary on;
    gzip_proxied any;
    gzip_comp_level 6;
    gzip_types text/plain text/css text/xml application/json application/javascript application/rss+xml image/svg+xml;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-XSS-Protection "1; mode=block" always;
    add_header X-Content-Type-Options "nosniff" always;

    location /api/ {
        proxy_pass http://127.0.0.1:${be_port};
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
        proxy_pass http://127.0.0.1:${be_port};
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        expires 7d;
    }

    location / {
        proxy_pass http://127.0.0.1:${fe_port};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF
  ln -sf /etc/nginx/sites-available/ems.conf /etc/nginx/sites-enabled/ems.conf
  nginx -t && systemctl reload nginx

  if [ -n "$domain" ]; then
    echo -e "${YELLOW}▶ Đang cấp SSL HTTPS miễn phí cho ${domain}...${NC}"
    if certbot --nginx -d "$domain" --non-interactive --agree-tos -m "$ssl_email" --redirect; then
      echo -e "${GREEN}✅ Đã bật HTTPS thành công tại: https://${domain}${NC}"
    else
      echo -e "${YELLOW}⚠️ Chưa cấp được SSL ngay (DNS ${domain} có thể chưa trỏ về ${PUBLIC_IP}). Tạm chuyển sang HTTP...${NC}"
      sed -i "s|^VITE_API_URL=https://${domain}|VITE_API_URL=http://${domain}|" "${EMS_DIR}/.env"
      docker compose up -d --build frontend >/dev/null
      access_url="http://${domain}"
    fi
  fi

  # Đặt lịch backup hằng ngày 02:00 sáng cho EMS
  local cron_job="0 2 * * * /bin/bash ${EMS_DIR}/scripts/backup.sh >> /var/log/vps-apps/ems_backup.log 2>&1"
  (crontab -l 2>/dev/null | grep -v "scripts/backup.sh" || true; echo "$cron_job") | crontab -

  echo -e "\n${GREEN}${BOLD}🎉 TRIỂN KHAI ỨNG DỤNG EMS THÀNH CÔNG!${NC}"
  echo -e "🌐 Đường dẫn truy cập : ${BOLD}${access_url}${NC}"
  echo -e "🔑 Admin mặc định     : ${BOLD}admin@sbr.edu.vn${NC} / ${BOLD}123456${NC}"
  echo -e "🔌 Cổng nội bộ        : Frontend=${fe_port} | Backend=${be_port} | DB=${db_port}"
  pause
}

# ==============================================================================
# CHỨC NĂNG 2: THÊM ỨNG DỤNG MỚI BẤT KỲ LÊN CÙNG VPS (MULTI-APP)
# ==============================================================================
add_new_generic_app() {
  echo -e "\n${CYAN}${BOLD}=== THÊM ỨNG DỤNG MỚI LÊN VPS (/srv/apps/<ten-app>) ===${NC}"
  echo -e "Hỗ trợ mọi ứng dụng có docker-compose.yml (Node.js, Python, PHP/WordPress, Next.js, React...)\n"

  read -rp "1. Tên ngắn của ứng dụng (chữ thường, không dấu, VD: shop, landing, crm2): " app_name
  app_name=$(echo "${app_name:-}" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9-_')
  if [ -z "$app_name" ]; then
    echo -e "${RED}❌ Tên ứng dụng không hợp lệ!${NC}"
    pause; return
  fi

  local app_dir="${APPS_ROOT}/${app_name}"
  read -rp "2. Link Git Repository (VD: https://github.com/user/repo.git) [Bỏ trống nếu bạn tự upload bằng FileZilla/SCP]: " git_url
  read -rp "3. Tên miền trỏ tới ứng dụng này (VD: ${app_name}.tenmien.vn): " app_domain
  app_domain=$(echo "${app_domain:-}" | tr -d '[:space:]' | sed 's|^https\?://||' | sed 's|/$||')
  if [ -z "$app_domain" ]; then
    echo -e "${RED}❌ Bắt buộc nhập tên miền riêng cho mỗi ứng dụng khi chạy nhiều app!${NC}"
    pause; return
  fi

  local suggested_port
  suggested_port=$(find_free_port 3010)
  read -rp "4. Cổng nội bộ ứng dụng lắng nghe trên localhost [Enter = ${suggested_port}]: " app_port
  app_port="${app_port:-$suggested_port}"

  if [ -n "$git_url" ]; then
    if [ -d "${app_dir}/.git" ]; then
      cd "$app_dir" && git pull
    else
      git clone "$git_url" "$app_dir"
      cd "$app_dir"
    fi
  else
    mkdir -p "$app_dir"
    echo -e "${YELLOW}📂 Đã tạo thư mục trống: ${app_dir}${NC}"
    echo -e "   👉 Bạn hãy upload mã nguồn vào thư mục này bằng FileZilla/WinSCP (cổng 22), rồi chạy 'docker compose up -d --build'."
  fi

  # Tạo cấu hình Nginx Reverse Proxy riêng cho app mới
  cat <<EOF > "/etc/nginx/sites-available/${app_name}.conf"
server {
    listen 80;
    listen [::]:80;
    server_name ${app_domain};

    client_max_body_size 30M;

    location / {
        proxy_pass http://127.0.0.1:${app_port};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 90;
    }
}
EOF
  ln -sf "/etc/nginx/sites-available/${app_name}.conf" "/etc/nginx/sites-enabled/${app_name}.conf"
  nginx -t && systemctl reload nginx

  if [ -f "${app_dir}/docker-compose.yml" ] || [ -f "${app_dir}/compose.yml" ]; then
    read -rp "Phát hiện docker-compose.yml trong ${app_dir}. Chạy 'docker compose up -d --build' ngay? [Y/n]: " run_now
    run_now="${run_now:-Y}"
    if [[ "$run_now" =~ ^[Yy]$ ]]; then
      cd "$app_dir" && docker compose up -d --build
    fi
  fi

  read -rp "Cấp chứng chỉ SSL HTTPS miễn phí (Let's Encrypt) cho ${app_domain} ngay? [Y/n]: " do_ssl
  do_ssl="${do_ssl:-Y}"
  if [[ "$do_ssl" =~ ^[Yy]$ ]]; then
    read -rp "Email nhận thông báo SSL [admin@${app_domain}]: " app_email
    app_email="${app_email:-admin@${app_domain}}"
    certbot --nginx -d "$app_domain" --non-interactive --agree-tos -m "$app_email" --redirect || \
      echo -e "${YELLOW}⚠️ Chưa cấp được SSL (hãy đảm bảo DNS ${app_domain} đã trỏ về ${PUBLIC_IP}, sau đó chọn mục 5 trong vps-manager).${NC}"
  fi

  echo -e "\n${GREEN}✅ Đã cấu hình xong ứng dụng '${app_name}' tại ${app_dir} -> http(s)://${app_domain} (Port nội bộ ${app_port})${NC}"
  pause
}

# ==============================================================================
# CHỨC NĂNG 3: DANH SÁCH ỨNG DỤNG & TÀI NGUYÊN VPS
# ==============================================================================
show_status() {
  echo -e "\n${CYAN}${BOLD}=== TỔNG QUAN VPS (4 CORE / 8GB RAM / 50GB SSD) ===${NC}"
  echo -e "${YELLOW}--- 1. Các ứng dụng đang cài trong ${APPS_ROOT} ---${NC}"
  ls -la "$APPS_ROOT"
  echo -e "\n${YELLOW}--- 2. Các tên miền Nginx đang kích hoạt ---${NC}"
  grep -h "server_name" /etc/nginx/sites-enabled/*.conf 2>/dev/null | sort -u || echo "(Chưa có)"
  echo -e "\n${YELLOW}--- 3. Toàn bộ Docker Containers đang chạy ---${NC}"
  docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
  echo -e "\n${YELLOW}--- 4. RAM, SWAP & Dung lượng SSD ---${NC}"
  free -h
  echo ""
  df -h /
  pause
}

# ==============================================================================
# CHỨC NĂNG 4: CẬP NHẬT 1 ỨNG DỤNG NGAY LẬP TỨC
# ==============================================================================
update_an_app() {
  echo -e "\n${CYAN}${BOLD}=== CẬP NHẬT ỨNG DỤNG TỪ GITHUB ===${NC}"
  local apps=()
  for d in "${APPS_ROOT}"/*/; do
    [ -d "$d" ] && apps+=("$(basename "$d")")
  done
  if [ "${#apps[@]}" -eq 0 ]; then
    echo -e "${YELLOW}Chưa có ứng dụng nào trong ${APPS_ROOT}.${NC}"
    pause; return
  fi
  echo "Các ứng dụng hiện có:"
  for i in "${!apps[@]}"; do
    echo "  $((i + 1)). ${apps[$i]}"
  done
  read -rp "Chọn số ứng dụng cần cập nhật: " idx
  local target="${apps[$((idx - 1))]:-}"
  if [ -z "$target" ]; then
    echo -e "${RED}Lựa chọn không hợp lệ!${NC}"
    pause; return
  fi

  local tdir="${APPS_ROOT}/${target}"
  echo -e "${YELLOW}▶ Đang cập nhật ${target} (${tdir})...${NC}"
  if [ -f "${tdir}/scripts/update.sh" ]; then
    bash "${tdir}/scripts/update.sh"
  else
    cd "$tdir"
    [ -d .git ] && git pull
    if [ -f docker-compose.yml ] || [ -f compose.yml ]; then
      docker compose up -d --build
    fi
  fi
  pause
}

# ==============================================================================
# CHỨC NĂNG 5: CẤP / GIA HẠN SSL HTTPS CHO BẤT KỲ TÊN MIỀN NÀO
# ==============================================================================
setup_ssl_domain() {
  echo -e "\n${CYAN}${BOLD}=== CẤP / BẬT HTTPS (SSL MIỄN PHÍ LET'S ENCRYPT) ===${NC}"
  read -rp "Nhập tên miền cần bật HTTPS (VD: ems.tenmien.vn): " d
  d=$(echo "${d:-}" | sed 's|^https\?://||' | sed 's|/.*||' | tr -cd 'a-zA-Z0-9.-' | tr '[:upper:]' '[:lower:]')
  if [ -z "$d" ]; then pause; return; fi
  read -rp "Email thông báo SSL [admin@${d}]: " em
  em=$(echo "${em:-admin@${d}}" | tr -cd 'a-zA-Z0-9._@+-')

  # Nếu là tên miền EMS, luôn cho phép cập nhật server_name sạch (kể cả khi đổi tên miền)
  if [ -f /etc/nginx/sites-available/ems.conf ]; then
    read -rp "Tên miền này có phải dành cho ứng dụng EMS không? [Y/n]: " is_ems
    is_ems="${is_ems:-Y}"
    if [[ "$is_ems" =~ ^[Yy]$ ]]; then
      sed -i -E "s/server_name[[:space:]]+[^;]+;/server_name ${d};/" /etc/nginx/sites-available/ems.conf
      nginx -t && systemctl reload nginx
    fi
  fi

  if certbot --nginx -d "$d" --non-interactive --agree-tos -m "$em" --redirect; then
    echo -e "${GREEN}✅ Đã bật HTTPS thành công cho https://${d}!${NC}"
    # Nếu là tên miền EMS, tự đồng bộ VITE_API_URL sang https và build lại frontend
    if [ -f "${EMS_DIR}/.env" ] && grep -q "$d" /etc/nginx/sites-available/ems.conf 2>/dev/null; then
      sed -i "s|^VITE_API_URL=.*|VITE_API_URL=https://${d}|" "${EMS_DIR}/.env"
      cd "$EMS_DIR" && docker compose up -d --build frontend
      echo -e "${GREEN}✅ Đã tự động cập nhật Frontend EMS sang https://${d}!${NC}"
    fi
    systemctl reload nginx
  fi
  pause
}

# ==============================================================================
# CHỨC NĂNG 6: XEM THÔNG TIN CẤU HÌNH GITHUB ACTIONS AUTO-DEPLOY
# ==============================================================================
show_github_autodeploy_info() {
  echo -e "\n${CYAN}${BOLD}=== THÔNG TIN THIẾT LẬP TỰ ĐỘNG CẬP NHẬT TỪ GITHUB (AUTO-DEPLOY) ===${NC}"
  echo -e "Vào GitHub Repository của bạn -> ${BOLD}Settings -> Secrets and variables -> Actions -> New repository secret${NC}"
  echo -e "Thêm đúng ${BOLD}3 Secret${NC} sau (mỗi khi có code mới đẩy lên nhánh main, VPS sẽ tự cập nhật sau 1-2 phút!):\n"
  echo -e "  1. ${GREEN}VPS_HOST${NC}    = ${BOLD}${PUBLIC_IP}${NC}"
  echo -e "  2. ${GREEN}VPS_USER${NC}    = ${BOLD}root${NC}"
  echo -e "  3. ${GREEN}VPS_SSH_KEY${NC} = (Copy TOÀN BỘ khối khóa bên dưới, từ BEGIN đến END):"
  echo -e "${YELLOW}----------------------------------------------------------------------${NC}"
  if [ -f "$DEPLOY_KEY" ]; then
    cat "$DEPLOY_KEY"
  else
    echo -e "${RED}Chưa tìm thấy $DEPLOY_KEY — hãy chạy lại vps-setup-multiapp.sh!${NC}"
  fi
  echo -e "${YELLOW}----------------------------------------------------------------------${NC}"
  pause
}

# ==============================================================================
# CHỨC NĂNG 7: SAO LƯU EMS & ĐẶT LẠI MẬT KHẨU ADMIN
# ==============================================================================
ems_maintenance() {
  echo -e "\n${CYAN}${BOLD}=== BẢO TRÌ ỨNG DỤNG EMS ===${NC}"
  echo "  1. Sao lưu Cơ Sở Dữ Liệu EMS ngay lập tức"
  echo "  2. Đặt lại mật khẩu Admin về 123456"
  echo "  3. Xem tệp cấu hình .env của EMS"
  echo "  4. Làm trắng toàn bộ Database để sử dụng CHÍNH THỨC (xóa sạch dữ liệu mẫu)"
  echo "  0. Quay lại"
  read -rp "Chọn: " sub
  case "$sub" in
    1)
      [ -f "${EMS_DIR}/scripts/backup.sh" ] && bash "${EMS_DIR}/scripts/backup.sh" || echo -e "${RED}Chưa cài EMS tại ${EMS_DIR}${NC}"
      ls -lh /var/backups/ems_database 2>/dev/null || true
      ;;
    2)
      cd "$EMS_DIR" && docker compose exec backend node -e "
        const bcrypt = require('bcrypt');
        const { PrismaClient } = require('@prisma/client');
        const prisma = new PrismaClient();
        (async () => {
          const hash = await bcrypt.hash('123456', 10);
          await prisma.user.updateMany({ where: { role: 'ADMIN' }, data: { passwordHash: hash } });
          console.log('✅ Đã đặt lại mật khẩu Admin về: 123456');
          await prisma.\$disconnect();
        })();
      "
      ;;
    3)
      [ -f "${EMS_DIR}/.env" ] && cat "${EMS_DIR}/.env" || echo -e "${RED}Chưa có .env${NC}"
      ;;
    4)
      [ -f "${EMS_DIR}/scripts/reset-production-db.sh" ] && bash "${EMS_DIR}/scripts/reset-production-db.sh" || echo -e "${RED}Chưa có reset-production-db.sh — hãy chọn phím 4 ở Menu Chính để cập nhật EMS trước!${NC}"
      ;;
  esac
  pause
}

# ==============================================================================
# CHỨC NĂNG 8: XEM LOGS ỨNG DỤNG
# ==============================================================================
view_app_logs() {
  echo -e "\n${CYAN}${BOLD}=== XEM NHẬT KÝ (LOGS) ỨNG DỤNG ===${NC}"
  docker ps --format "  - {{.Names}} ({{.Status}})"
  read -rp "Nhập tên container muốn xem log (VD: ems_backend): " cname
  if [ -n "$cname" ]; then
    echo -e "${YELLOW}Nhấn Ctrl+C để thoát khỏi chế độ xem log...${NC}"
    docker logs --tail=100 -f "$cname" || true
  fi
}

# ==============================================================================
# CHỨC NĂNG 9: GỠ BỎ 1 ỨNG DỤNG
# ==============================================================================
remove_an_app() {
  echo -e "\n${RED}${BOLD}=== GỠ BỎ 1 ỨNG DỤNG KHỎI VPS ===${NC}"
  ls -1 "$APPS_ROOT"
  read -rp "Nhập chính xác tên thư mục ứng dụng muốn gỡ bỏ: " target
  if [ -z "$target" ] || [ ! -d "${APPS_ROOT}/${target}" ]; then
    echo -e "${RED}Không tìm thấy ứng dụng '${target}'!${NC}"
    pause; return
  fi
  read -rp "⚠️ Xác nhận GỠ BỎ '${target}'? Gõ 'YES' để tiếp tục: " confirm
  if [ "$confirm" != "YES" ]; then
    echo "Đã hủy."
    pause; return
  fi
  cd "${APPS_ROOT}/${target}"
  if [ -f docker-compose.yml ] || [ -f compose.yml ]; then
    read -rp "Có XÓA LUÔN Database/Volume dữ liệu của '${target}' không? [y/N]: " del_vol
    if [[ "${del_vol:-N}" =~ ^[Yy]$ ]]; then
      docker compose down -v
    else
      docker compose down
    fi
  fi
  rm -f "/etc/nginx/sites-enabled/${target}.conf" "/etc/nginx/sites-available/${target}.conf"
  nginx -t && systemctl reload nginx || true
  rm -rf "${APPS_ROOT:?}/${target}"
  echo -e "${GREEN}✅ Đã gỡ bỏ hoàn toàn ứng dụng '${target}'!${NC}"
  pause
}

# ==============================================================================
# MENU CHÍNH
# ==============================================================================
while true; do
  clear
  echo -e "${BLUE}${BOLD}======================================================================${NC}"
  echo -e "${BLUE}${BOLD}      BẢNG ĐIỀU KHIỂN VPS ĐA ỨNG DỤNG (vps-manager) • IP: ${PUBLIC_IP}  ${NC}"
  echo -e "${BLUE}${BOLD}======================================================================${NC}"
  echo -e "  ${GREEN}1.${NC} Cài đặt / Cấu hình ứng dụng ${BOLD}EMS (Trung Tâm Đào Tạo)${NC}"
  echo -e "  ${GREEN}2.${NC} Thêm một ${BOLD}ỨNG DỤNG MỚI BẤT KỲ${NC} lên cùng VPS này (Multi-App)"
  echo -e "  ${GREEN}3.${NC} Xem danh sách tất cả ứng dụng đang chạy & RAM / CPU / SSD"
  echo -e "  ${GREEN}4.${NC} Cập nhật nhanh 1 ứng dụng từ GitHub"
  echo -e "  ${GREEN}5.${NC} Bật / Cấp lại chứng chỉ bảo mật SSL (HTTPS) cho tên miền"
  echo -e "  ${GREEN}6.${NC} Xem khóa kết nối ${BOLD}Tự Động Cập Nhật GitHub (Auto-Deploy)${NC}"
  echo -e "  ${GREEN}7.${NC} Bảo trì EMS (Sao lưu DB ngay / Đặt lại mật khẩu Admin / Xem .env)"
  echo -e "  ${GREEN}8.${NC} Xem nhật ký lỗi (Logs) của container"
  echo -e "  ${RED}9.${NC} Gỡ bỏ 1 ứng dụng khỏi VPS"
  echo -e "  ${YELLOW}0.${NC} Thoát"
  echo -e "${BLUE}${BOLD}======================================================================${NC}"
  read -rp "Chọn chức năng (0-9): " opt

  case "$opt" in
    1) install_ems_app ;;
    2) add_new_generic_app ;;
    3) show_status ;;
    4) update_an_app ;;
    5) setup_ssl_domain ;;
    6) show_github_autodeploy_info ;;
    7) ems_maintenance ;;
    8) view_app_logs ;;
    9) remove_an_app ;;
    0) echo "Tạm biệt!"; exit 0 ;;
    *) echo -e "${RED}Vui lòng chọn từ 0 đến 9!${NC}"; sleep 1 ;;
  esac
done
