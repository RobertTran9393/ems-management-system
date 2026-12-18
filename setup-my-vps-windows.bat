@echo off
chcp 65001 >nul
title EMS - Tool Cai Dat VPS Da Ung Dung (Ubuntu 24.04 - 4 Core / 8GB)
color 0A

echo ========================================================================
echo    TOOL CAI DAT NEN TANG VPS DA UNG DUNG VA TRIEN KHAI EMS (WINDOWS)
echo    Toi uu cho VPS: 4 Core CPU - 8GB RAM - 50GB SSD - Ubuntu 24.04 LTS
echo ========================================================================
echo.
echo Quy trinh tu dong:
echo   [1] Ket noi VPS qua SSH bang mat khau root cua ban
echo   [2] Tu dong cai Docker, Nginx, SSL, Fail2ban, SWAP 4GB, Auto-Deploy Key
echo   [3] Mo ngay menu 'vps-manager' de cai dat EMS + them cac app khac
echo.

set /p VPS_IP="Nhap dia chi IP VPS cua ban (VD: 103.123.45.67): "
if "%VPS_IP%"=="" (
    echo [LOI] Ban chua nhap dia chi IP VPS!
    pause
    exit /b 1
)

set /p VPS_USER="Nhap tai khoan SSH [nhan Enter de dung mac dinh: root]: "
if "%VPS_USER%"=="" set VPS_USER=root

set /p VPS_PORT="Nhap cong SSH [nhan Enter de dung mac dinh: 22]: "
if "%VPS_PORT%"=="" set VPS_PORT=22

echo.
echo [*] Dang ket noi %VPS_USER%@%VPS_IP%:%VPS_PORT%...
echo     (Neu thay hoi 'Are you sure you want to continue connecting (yes/no)?', go: yes roi nhan Enter)
echo.

ssh -t -p %VPS_PORT% %VPS_USER%@%VPS_IP% "curl -fsSL https://raw.githubusercontent.com/RobertTran9393/ems-management-system/main/scripts/vps-setup-multiapp.sh -o /tmp/vps-setup-multiapp.sh && sed -i 's/\r$//' /tmp/vps-setup-multiapp.sh && sudo bash /tmp/vps-setup-multiapp.sh"

echo.
if %ERRORLEVEL% NEQ 0 (
    echo ========================================================================
    echo  [LOI] Qua trinh cai dat dung giua chung (ma loi: %ERRORLEVEL%).
    echo  Hay chup anh dong bao loi mau do phia tren de kiem tra!
    echo ========================================================================
) else (
    echo ========================================================================
    echo  Hoan tat phien lam viec. Tu nay khi vao VPS chi can go: vps-manager
    echo ========================================================================
)
pause
