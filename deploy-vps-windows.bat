@echo off
chcp 65001 >nul
title EMS - Tool Tu Dong Cai Dat Len VPS
color 0B

echo =====================================================================
echo      TOOL TU DONG CAI DAT HE THONG EMS LEN VPS (TU MAY WINDOWS)
echo =====================================================================
echo.
echo Huong dan:
echo   1. Nhap dia chi IP cua VPS (nha cung cap VPS gui qua email).
echo   2. Nhap mat khau tai khoan root cua VPS khi he thong hoi.
echo   3. Tool se tu dong cai dat toan bo Docker, Database, Nginx, SSL...
echo.

set /p VPS_IP="Nhap dia chi IP VPS (VD: 103.123.45.67): "
if "%VPS_IP%"=="" (
    echo [LOI] Ban chua nhap dia chi IP VPS!
    pause
    exit /b 1
)

set /p VPS_USER="Nhap ten dang nhap SSH [nhan Enter de dung mac dinh: root]: "
if "%VPS_USER%"=="" set VPS_USER=root

set /p VPS_PORT="Nhap cong SSH [nhan Enter de dung mac dinh: 22]: "
if "%VPS_PORT%"=="" set VPS_PORT=22

echo.
echo [*] Dang ket noi den %VPS_USER%@%VPS_IP%:%VPS_PORT% va khoi chay bo cai dat tu dong...
echo     (Neu thay hoi 'Are you sure you want to continue connecting (yes/no)?', hay go: yes roi nhan Enter)
echo.

ssh -t -p %VPS_PORT% %VPS_USER%@%VPS_IP% "curl -fsSL https://raw.githubusercontent.com/RobertTran9393/ems-management-system/main/scripts/install-vps.sh -o /tmp/install-vps.sh && sed -i 's/\r$//' /tmp/install-vps.sh && sudo bash /tmp/install-vps.sh"

echo.
echo =====================================================================
echo  Qua trinh cai dat da ket thuc. Nhan phim bat ky de dong cua so.
echo =====================================================================
pause
