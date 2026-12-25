@echo off
title Acme AI Studio
cd /d "%~dp0"
where python >nul 2>nul
if %errorlevel% neq 0 (
  echo Python 3.9+ is required to run Acme AI Studio.
  pause
  exit /b 1
)
python devflow.py %*
