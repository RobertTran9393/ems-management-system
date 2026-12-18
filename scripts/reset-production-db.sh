#!/usr/bin/env bash
# ==============================================================================
# LÀM TRẮNG TOÀN BỘ DATABASE EMS ĐỂ VẬN HÀNH CHÍNH THỨC (CLEAN PRODUCTION RESET)
# - Tự động sao lưu bản dự phòng trước khi xóa
# - Xóa sạch 100% dữ liệu mẫu (học viên, phiếu thu, lớp học, tồn kho, bảng lương, sổ quỹ...)
# - Chỉ khởi tạo duy nhất 1 Cơ sở chính + 1 tài khoản ADMIN chính thức của bạn
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(dirname "$SCRIPT_DIR")"
cd "$APP_DIR"

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

echo -e "\n${RED}${BOLD}======================================================================${NC}"
echo -e "${RED}${BOLD}   ⚠️  LÀM TRẮNG TOÀN BỘ DATABASE EMS ĐỂ SỬ DỤNG CHÍNH THỨC  ⚠️      ${NC}"
echo -e "${RED}${BOLD}======================================================================${NC}"
echo -e "Thao tác này sẽ:"
echo -e "  1. Tự động ${GREEN}sao lưu (backup)${NC} dữ liệu hiện tại vào /var/backups/ems_database/"
echo -e "  2. ${RED}XÓA SẠCH 100%${NC} dữ liệu mẫu (học viên, CRM, khóa học, lớp, kho, thu ngân, lương, sổ quỹ...)"
echo -e "  3. Khởi tạo lại hệ thống trắng tinh chỉ gồm ${CYAN}1 Cơ sở chính + 1 tài khoản Quản trị viên (ADMIN)${NC}."
echo -e "${YELLOW}----------------------------------------------------------------------${NC}\n"

read -rp "👉 Gõ chính xác chữ 'XAC NHAN' để tiếp tục (hoặc nhấn Enter để hủy): " CONFIRM
if [ "$CONFIRM" != "XAC NHAN" ]; then
  echo -e "${YELLOW}Đã hủy thao tác. Dữ liệu của bạn vẫn còn nguyên vẹn.${NC}"
  exit 0
fi

echo -e "\n${CYAN}${BOLD}--- NHẬP THÔNG TIN CHÍNH THỨC CHO TRUNG TÂM CỦA BẠN ---${NC}"
read -rp "1. Tên trung tâm / cơ sở đầu tiên [Cơ Sở Chính]: " BRANCH_NAME
BRANCH_NAME="${BRANCH_NAME:-Cơ Sở Chính}"

read -rp "2. Mã chi nhánh [CN01]: " BRANCH_CODE
BRANCH_CODE="${BRANCH_CODE:-CN01}"

read -rp "3. Họ tên Quản Trị Viên [Quản Trị Viên]: " ADMIN_NAME
ADMIN_NAME="${ADMIN_NAME:-Quản Trị Viên}"

read -rp "4. Email đăng nhập Quản Trị Viên [admin@ems.vn]: " ADMIN_EMAIL
ADMIN_EMAIL="${ADMIN_EMAIL:-admin@ems.vn}"

read -rp "5. Số điện thoại Quản Trị Viên [0900000000]: " ADMIN_PHONE
ADMIN_PHONE="${ADMIN_PHONE:-0900000000}"

while true; do
  read -rsp "6. Mật khẩu Quản Trị Viên mới (tối thiểu 6 ký tự): " ADMIN_PASS
  echo ""
  if [ "${#ADMIN_PASS}" -lt 6 ]; then
    echo -e "${RED}  ❌ Mật khẩu phải có ít nhất 6 ký tự. Vui lòng nhập lại!${NC}"
  else
    break
  fi
done

echo -e "\n${YELLOW}▶ [1/4] Đang sao lưu dự phòng Database hiện tại trước khi làm trắng...${NC}"
if [ -f "${APP_DIR}/scripts/backup.sh" ]; then
  bash "${APP_DIR}/scripts/backup.sh" || echo -e "${YELLOW}  ⚠️ Bỏ qua bước backup dự phòng.${NC}"
fi

echo -e "${YELLOW}▶ [2/4] Đang đồng bộ cấu trúc bảng & xóa sạch toàn bộ dữ liệu mẫu...${NC}"
docker compose exec -T backend npx prisma db push >/dev/null

# Xóa toàn bộ dữ liệu trong mọi bảng thuộc schema public (trừ _prisma_migrations nếu có)
docker compose exec -T \
  -e BRANCH_NAME="$BRANCH_NAME" \
  -e BRANCH_CODE="$BRANCH_CODE" \
  -e ADMIN_NAME="$ADMIN_NAME" \
  -e ADMIN_EMAIL="$ADMIN_EMAIL" \
  -e ADMIN_PHONE="$ADMIN_PHONE" \
  -e ADMIN_PASS="$ADMIN_PASS" \
  backend node -e '
const bcrypt = require("bcrypt");
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

(async () => {
  try {
    const tables = await prisma.$queryRawUnsafe(`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = '\''public'\''
        AND tablename <> '\''_prisma_migrations'\''
    `);

    if (tables.length > 0) {
      const quoted = tables.map((t) => `"public"."${t.tablename}"`).join(", ");
      await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE;`);
    }

    // Tham số mặc định chuẩn cho vận hành (có thể sửa lại trong Quản Trị)
    await prisma.systemConfig.createMany({
      data: [
        { key: "NEW_STUDENT_BONUS", value: "200000", category: "PAYROLL", description: "Định mức thưởng Học viên Mới cho Giáo viên/Sale" },
        { key: "ON_TIME_LEVELUP_BONUS", value: "300000", category: "PAYROLL", description: "Định mức thưởng HV Lên khoá Đúng hạn 3 tháng" },
        { key: "STANDARD_MONTHS", value: "3", category: "ACADEMIC", description: "Hạn chuẩn hoàn thành khoá học (tháng)" },
        { key: "MAX_MONTHS", value: "4", category: "ACADEMIC", description: "Hạn tối đa hoàn thành khoá học (tháng)" },
        { key: "MAX_RESERVATION_DAYS", value: "90", category: "ACADEMIC", description: "Thời gian bảo lưu tối đa (ngày)" },
      ],
      skipDuplicates: true,
    });

    // Tạo 1 cơ sở chính thức duy nhất
    const branch = await prisma.branch.create({
      data: {
        code: process.env.BRANCH_CODE,
        name: process.env.BRANCH_NAME,
        address: "Chưa cập nhật (sửa trong Quản Trị)",
        gpsLatitude: 10.776889,
        gpsLongitude: 106.700806,
        gpsRadiusMeters: 200,
        status: "ACTIVE",
      },
    });

    // Tạo 1 tài khoản ADMIN chính thức duy nhất
    const passwordHash = await bcrypt.hash(process.env.ADMIN_PASS, 10);
    await prisma.user.create({
      data: {
        branchId: branch.id,
        role: "ADMIN",
        fullName: process.env.ADMIN_NAME,
        phone: process.env.ADMIN_PHONE,
        email: process.env.ADMIN_EMAIL,
        passwordHash,
        contractType: "FULLTIME",
        baseSalary: 0,
        status: "ACTIVE",
      },
    });

    console.log("CLEAN_RESET_OK");
  } catch (err) {
    console.error("RESET_ERROR:", err);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
})();
'

echo -e "${YELLOW}▶ [3/4] Đang dọn dẹp file ảnh chứng từ mẫu trong uploads/receipts...${NC}"
docker compose exec -T backend sh -c 'find /app/uploads/receipts -type f ! -name ".gitkeep" -delete 2>/dev/null || true'

echo -e "${YELLOW}▶ [4/4] Kiểm tra lại số lượng bản ghi sau khi làm trắng...${NC}"
docker compose exec -T backend node -e '
const { PrismaClient } = require("@prisma/client");
const p = new PrismaClient();
(async () => {
  const [branches, users, students, orders, courses, funds] = await Promise.all([
    p.branch.count(),
    p.user.count(),
    p.student.count(),
    p.order.count(),
    p.course.count(),
    p.fundTransaction.count(),
  ]);
  console.log(`  • Cơ sở (Branch)     : ${branches}`);
  console.log(`  • Tài khoản (User)   : ${users}`);
  console.log(`  • Học viên (Student) : ${students}`);
  console.log(`  • Khóa học (Course)  : ${courses}`);
  console.log(`  • Phiếu thu (Order)  : ${orders}`);
  console.log(`  • Sổ quỹ (Fund)      : ${funds}`);
  await p.$disconnect();
})();
'

echo -e "\n${GREEN}${BOLD}======================================================================${NC}"
echo -e "${GREEN}${BOLD}   🎉 ĐÃ LÀM TRẮNG DATABASE THÀNH CÔNG — SẴN SÀNG CHẠY CHÍNH THỨC!   ${NC}"
echo -e "${GREEN}${BOLD}======================================================================${NC}"
echo -e "🏢 Cơ sở khởi tạo   : ${BOLD}${BRANCH_NAME}${NC} (${BRANCH_CODE})"
echo -e "👤 Tài khoản Admin  : ${BOLD}${ADMIN_EMAIL}${NC}"
echo -e "🔑 Mật khẩu         : ${BOLD}(Mật khẩu bạn vừa đặt)${NC}"
echo -e "${YELLOW}👉 Gợi ý bắt đầu sử dụng chính thức trong giao diện Quản Trị:${NC}"
echo -e "   1. Đổi tên/logo thương hiệu & thông tin VietQR ngân hàng."
echo -e "   2. Tạo thêm Chi nhánh (nếu có) và tài khoản Nhân sự / Giáo viên."
echo -e "   3. Tạo Danh mục Khóa học, Sản phẩm/Giáo trình & nhập Tồn kho đầu kỳ."
echo -e "   4. Nếu đã có học viên đang học dở dang -> vào mục Giáo Vụ để nhập khóa đang dở dang."
echo -e "${GREEN}${BOLD}======================================================================${NC}\n"
