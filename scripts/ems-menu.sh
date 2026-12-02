#!/usr/bin/env bash
# ==============================================================================
# EMS VPS MANAGEMENT MENU (Gõ lệnh 'ems-menu' bất cứ lúc nào trên VPS)
# ==============================================================================

APP_DIR="/opt/ems-management-system"
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

cd "$APP_DIR" 2>/dev/null || { echo -e "${RED}Không tìm thấy thư mục $APP_DIR!${NC}"; exit 1; }

while true; do
  clear
  echo -e "${BLUE}==============================================================${NC}"
  echo -e "${BLUE}      QUẢN TRỊ HỆ THỐNG EMS TRÊN VPS (CHẾ ĐỘ ĐƠN GIẢN)       ${NC}"
  echo -e "${BLUE}==============================================================${NC}"
  echo -e "  ${GREEN}1.${NC} Xem trạng thái hệ thống & mức sử dụng RAM / Ổ cứng"
  echo -e "  ${GREEN}2.${NC} Cập nhật phiên bản mới nhất từ GitHub (1 chạm)"
  echo -e "  ${GREEN}3.${NC} Sao lưu Cơ Sở Dữ Liệu ngay lập tức (Backup)"
  echo -e "  ${GREEN}4.${NC} Xem nhật ký lỗi Backend (Nhấn Ctrl+C để thoát)"
  echo -e "  ${GREEN}5.${NC} Cấp / Gia hạn chứng chỉ bảo mật SSL (HTTPS)"
  echo -e "  ${GREEN}6.${NC} Đặt lại mật khẩu Admin về mặc định (123456)"
  echo -e "  ${GREEN}7.${NC} Khởi động lại toàn bộ dịch vụ EMS"
  echo -e "  ${GREEN}8.${NC} Xem thông tin cấu hình (.env) hiện tại"
  echo -e "  ${RED}0.${NC} Thoát"
  echo -e "${BLUE}==============================================================${NC}"
  read -rp "Chọn chức năng (0-8): " choice

  case "$choice" in
    1)
      echo -e "\n${YELLOW}--- Trạng thái Docker Containers ---${NC}"
      docker compose ps
      echo -e "\n${YELLOW}--- Bộ nhớ RAM & SWAP ---${NC}"
      free -h
      echo -e "\n${YELLOW}--- Dung lượng ổ cứng ---${NC}"
      df -h /
      echo -e "\n${YELLOW}--- Tài nguyên từng Container ---${NC}"
      docker stats --no-stream
      read -rp $'\nNhấn Enter để quay lại menu...'
      ;;
    2)
      echo -e "\n${YELLOW}Đang kéo code mới và cập nhật hệ thống...${NC}"
      bash "$APP_DIR/scripts/update.sh"
      read -rp $'\nNhấn Enter để quay lại menu...'
      ;;
    3)
      echo -e "\n${YELLOW}Đang sao lưu Cơ Sở Dữ Liệu...${NC}"
      bash "$APP_DIR/scripts/backup.sh"
      echo -e "${GREEN}Danh sách các bản sao lưu tại /var/backups/ems_database:${NC}"
      ls -lh /var/backups/ems_database 2>/dev/null || true
      read -rp $'\nNhấn Enter để quay lại menu...'
      ;;
    4)
      echo -e "\n${YELLOW}Đang mở log Backend (Nhấn Ctrl+C để dừng xem)...${NC}"
      docker compose logs --tail=80 -f backend || true
      ;;
    5)
      read -rp "Nhập tên miền của bạn (vd: ems.trungtam.vn): " ssl_domain
      ssl_domain=$(echo "${ssl_domain:-}" | tr -d '[:space:]' | sed 's|^https\?://||' | sed 's|/$||')
      if [ -n "$ssl_domain" ]; then
        sed -i "s/server_name .*/server_name ${ssl_domain};/" /etc/nginx/sites-available/ems.conf
        nginx -t && systemctl reload nginx
        if certbot --nginx -d "$ssl_domain" --redirect; then
          sed -i "s|^VITE_API_URL=.*|VITE_API_URL=https://${ssl_domain}|" "$APP_DIR/.env"
          echo -e "${YELLOW}Đang cập nhật Frontend sang HTTPS (https://${ssl_domain})...${NC}"
          docker compose up -d --build frontend
          systemctl reload nginx
          echo -e "${GREEN}✅ Đã bật HTTPS thành công tại: https://${ssl_domain}${NC}"
        fi
      fi
      read -rp $'\nNhấn Enter để quay lại menu...'
      ;;
    6)
      echo -e "\n${YELLOW}Đang đặt lại mật khẩu tài khoản ADMIN về 123456...${NC}"
      docker compose exec backend node -e "
        const bcrypt = require('bcrypt');
        const { PrismaClient } = require('@prisma/client');
        const prisma = new PrismaClient();
        (async () => {
          const hash = await bcrypt.hash('123456', 10);
          await prisma.user.updateMany({ where: { role: 'ADMIN' }, data: { passwordHash: hash } });
          console.log('✅ Đã đặt lại mật khẩu Admin (admin@sbr.edu.vn) thành: 123456');
          await prisma.\$disconnect();
        })();
      "
      read -rp $'\nNhấn Enter để quay lại menu...'
      ;;
    7)
      echo -e "\n${YELLOW}Đang khởi động lại toàn bộ hệ thống EMS...${NC}"
      docker compose restart
      systemctl reload nginx
      echo -e "${GREEN}✅ Khởi động lại thành công!${NC}"
      read -rp $'\nNhấn Enter để quay lại menu...'
      ;;
    8)
      echo -e "\n${YELLOW}--- Cấu hình hiện tại (/opt/ems-management-system/.env) ---${NC}"
      cat "$APP_DIR/.env"
      read -rp $'\nNhấn Enter để quay lại menu...'
      ;;
    0)
      echo "Tạm biệt!"
      exit 0
      ;;
    *)
      echo -e "${RED}Lựa chọn không hợp lệ!${NC}"
      sleep 1
      ;;
  esac
done
