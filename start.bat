@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo    环宇拾光 - Wanderlight
echo    正在启动本地服务器...
echo ============================================
start "环宇拾光 服务器（关闭此窗口即停止）" cmd /k node server.mjs
timeout /t 2 >nul
start "" http://localhost:5173
echo.
echo 浏览器已打开 http://localhost:5173
echo 若未自动打开，请手动访问该地址。
echo （本窗口可关闭；服务器在另一个窗口运行）
timeout /t 4 >nul
