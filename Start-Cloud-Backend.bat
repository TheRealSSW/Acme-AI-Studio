@echo off
setlocal
title Acme Cloud Backend (Zero-Knowledge Sync Server)
cd /d "%~dp0"

set "DATA_DIR=%LOCALAPPDATA%\AcmeAIStudio\data\cloud_backend"
if not exist "%DATA_DIR%" mkdir "%DATA_DIR%"

echo ============================================================
echo  Acme AI Studio - Cloud Sync Backend
echo ============================================================
echo  Local URL : http://127.0.0.1:4899
echo  LAN Access: http://^<your-PC-IP^>:4899
echo  Database  : %DATA_DIR%\sync_server.db
echo ============================================================
echo.

python "%~dp0cloud-sync\python-server\sync_server.py" --host 0.0.0.0 --port 4899 --data-dir "%DATA_DIR%"
pause
