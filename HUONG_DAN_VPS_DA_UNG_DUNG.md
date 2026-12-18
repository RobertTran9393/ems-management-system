# 🚀 HƯỚNG DẪN CÀI ĐẶT VPS ĐA ỨNG DỤNG (4 CORE • 8GB RAM • 50GB SSD • UBUNTU 24.04)
### Triển Khai EMS + Chạy Song Song Nhiều Ứng Dụng Khác + Tự Động Cập Nhật Khi Sửa Code

Với cấu hình **4 Core CPU – 8GB RAM – 50GB SSD – Ubuntu 24.04**, VPS của bạn rất mạnh — có thể chạy mượt mà **ứng dụng EMS cùng 5 đến 10 ứng dụng web/ERP/website khác** song song, hoàn toàn cô lập dữ liệu và dùng chung cổng 80/443 (HTTPS) qua Nginx Reverse Proxy.

---

## 🏗️ Kiến Trúc Đa Ứng Dụng Trên VPS Của Bạn

```text
Internet (Cổng 80 / 443 HTTPS SSL miễn phí)
       │
       ▼
┌────────────────────────────────────────────────────────┐
│           NGINX REVERSE PROXY (Dùng Chung)             │
├──────────────────┬──────────────────┬──────────────────┤
│ ems.tenmien.vn   │ app2.tenmien.vn  │ shop.tenmien.vn  │
└────────┬─────────┴────────┬─────────┴────────┬─────────┘
         ▼                  ▼                  ▼
  /srv/apps/ems      /srv/apps/app2     /srv/apps/shop
  (Port 3001/8001)   (Port 3010)        (Port 3011)
  [Postgres riêng]   [DB riêng]         [DB riêng]
```

- **Mỗi ứng dụng nằm trong 1 thư mục riêng** tại `/srv/apps/<ten-app>`, có container & database riêng — nâng cấp hoặc gỡ bỏ 1 app không bao giờ ảnh hưởng các app còn lại.
- **Tự động tránh đụng cổng:** Công cụ `vps-manager` tự quét và cấp cổng nội bộ trống (`127.0.0.1:3001`, `3010`, `3011`...).

---

## 🟢 PHẦN 1: CÀI ĐẶT NỀN TẢNG VPS (CHỈ LÀM 1 LẦN DUY NHẤT)

### Cách 1 (Dễ nhất trên Windows — Không cần gõ lệnh):
1. Nhấp đúp chuột vào file **[setup-my-vps-windows.bat](file:///d:/Apps/EMS/setup-my-vps-windows.bat)** ngay trong thư mục dự án.
2. Nhập **IP VPS** và **mật khẩu `root`** của VPS.
3. Ngồi chờ khoảng 2 phút — tool tự động cài đặt toàn bộ:
   - Múi giờ Việt Nam (`Asia/Ho_Chi_Minh`) + cập nhật Ubuntu 24.04.
   - Tạo **SWAP 4GB** + tối ưu Kernel cho 8GB RAM.
   - Cài **Docker Engine + Docker Compose v2 + BuildKit** (giới hạn log 20MB × 3 file).
   - Bật **Tường lửa UFW** (chỉ mở 22/80/443) + **Fail2ban** chống dò mật khẩu SSH.
   - Cài **Nginx Reverse Proxy** + **Certbot SSL** + **Deploy SSH Key** cho GitHub Auto-Deploy.
   - Đặt lịch tự động dọn rác Docker build cache vào 4h sáng Chủ Nhật (giữ SSD 50GB luôn sạch).
   - Cài đặt bảng điều khiển tiếng Việt **`vps-manager`**.

### Cách 2 (Nếu bạn mở sẵn màn hình Console/SSH của VPS):
Copy & dán đúng 1 dòng lệnh sau:
```bash
curl -fsSL https://raw.githubusercontent.com/RobertTran9393/ems-management-system/main/scripts/vps-setup-multiapp.sh -o /tmp/vps-setup-multiapp.sh && sudo bash /tmp/vps-setup-multiapp.sh
```

---

## 🔵 PHẦN 2: UPLOAD & CHẠY ỨNG DỤNG EMS LÊN VPS

Ngay khi Phần 1 kết thúc, màn hình sẽ tự hỏi mở **`vps-manager`** (hoặc sau này bất cứ lúc nào bạn chỉ cần gõ lệnh **`vps-manager`**):

1. Chọn phím **`1`** — **Cài đặt / Cấu hình ứng dụng EMS**.
2. Nhập **Tên miền** (vd: `ems.trungtam.vn`) — *nếu chưa mua tên miền, chỉ cần nhấn Enter để chạy thẳng bằng IP VPS*.
3. Nhấn **Enter** chấp nhận các cổng nội bộ trống mặc định (`Frontend: 3001`, `Backend: 8001`, `Postgres: 5433`).
4. Nhập thông tin ngân hàng **VietQR** (hoặc nhấn Enter để sửa sau trong mục Quản Trị).
5. Nhấn **Enter** đồng ý nạp tài khoản quản trị ban đầu (`admin@sbr.edu.vn` / `123456`).
6. Chờ 1–2 phút, hệ thống tự kéo code từ GitHub vào `/srv/apps/ems`, build, khởi chạy, bật SSL HTTPS và đặt lịch sao lưu Database lúc **02:00 sáng mỗi ngày**!

---

## ⚡ PHẦN 3: BẬT TỰ ĐỘNG CẬP NHẬT KHI CÓ CHỈNH SỬA CODE (AUTO-DEPLOY)

Dự án đã tích hợp sẵn luồng **GitHub Actions CI/CD** tại [.github/workflows/deploy-vps.yml](file:///d:/Apps/EMS/.github/workflows/deploy-vps.yml). Sau khi cài đặt 1 lần duy nhất dưới đây, **mỗi lần bạn hoặc AI chỉnh sửa code và `git push` lên GitHub, VPS sẽ tự động kiểm tra lỗi và cập nhật phiên bản mới sau 1–2 phút mà không cần bạn đụng tay!**

### Cách bật (3 bước — chỉ mất 1 phút):
1. Trên VPS, gõ `vps-manager` $\rightarrow$ chọn phím **`6`** (*Xem khóa kết nối Tự Động Cập Nhật GitHub*). Màn hình sẽ in ra `VPS_HOST`, `VPS_USER` và toàn bộ khóa `VPS_SSH_KEY`.
2. Mở trình duyệt vào GitHub Repository của bạn $\rightarrow$ bấm **Settings** $\rightarrow$ **Secrets and variables** $\rightarrow$ **Actions** $\rightarrow$ **New repository secret**.
3. Tạo đúng **3 Secret** sau:

| Name (Tên Secret) | Value (Giá trị copy từ mục 6 của `vps-manager`) |
| :--- | :--- |
| `VPS_HOST` | Địa chỉ IP VPS của bạn (vd: `103.xxx.xxx.xxx`) |
| `VPS_USER` | `root` |
| `VPS_SSH_KEY` | Dán toàn bộ đoạn khóa từ `-----BEGIN OPENSSH PRIVATE KEY-----` đến `-----END OPENSSH PRIVATE KEY-----` |

✅ **Xong!** Từ giờ trở đi:
- Mỗi khi có code mới đẩy lên nhánh `main`:
  1. GitHub tự động chạy kiểm tra biên dịch (Backend + Frontend). Nếu code có lỗi sẽ **tự dừng lại**, không bao giờ làm hỏng trang đang chạy trên VPS.
  2. Nếu biên dịch xanh 100%, GitHub tự SSH vào VPS chạy `/srv/apps/ems/scripts/update.sh`: kéo code mới $\rightarrow$ build lại container $\rightarrow$ chạy `prisma db push` cập nhật DB an toàn không mất dữ liệu $\rightarrow$ dọn sạch image cũ.
- Bạn có thể xem lịch sử cập nhật trực quan trong tab **Actions** trên GitHub!

---

## 🧩 PHẦN 4: CÁCH UPLOAD THÊM ỨNG DỤNG THỨ 2, THỨ 3... LÊN CÙNG VPS

Sau này bạn muốn đưa thêm Website bán hàng, Landing Page, WordPress, Bot AI hay phần mềm quản lý khác lên cùng VPS 4 Core / 8GB này:

1. Trỏ bản ghi DNS **A record** của tên miền/subdomain mới (vd: `app2.tenmien.vn`) về cùng IP VPS.
2. Vào VPS gõ **`vps-manager`** $\rightarrow$ chọn phím **`2`** (*Thêm một ỨNG DỤNG MỚI BẤT KỲ*).
3. Điền 4 thông tin ngắn:
   - Tên ngắn ứng dụng (vd: `app2`) $\rightarrow$ tự tạo thư mục `/srv/apps/app2`.
   - Link GitHub của ứng dụng đó *(hoặc bỏ trống nếu bạn muốn tự kéo thả code từ máy lên bằng phần mềm **FileZilla / WinSCP** qua cổng SFTP 22)*.
   - Tên miền của ứng dụng đó (`app2.tenmien.vn`).
   - Cổng nội bộ trống do tool gợi ý (vd: `3010`).
4. Tool tự cấu hình **Nginx Reverse Proxy**, khởi chạy Docker và cấp **SSL HTTPS miễn phí** cho ứng dụng mới hoàn toàn độc lập với EMS!
