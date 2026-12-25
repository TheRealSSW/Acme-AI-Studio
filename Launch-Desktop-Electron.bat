@echo off
title Acme AI Studio (Electron Desktop)
set ELECTRON_RUN_AS_NODE=
cd /d "%~dp0electron"

REM Auto-detect Node.js even if PATH has not refreshed yet
where node >nul 2>nul
if %errorlevel% neq 0 (
  if exist "C:\Program Files\nodejs\node.exe" set "PATH=C:\Program Files\nodejs;%PATH%"
)
where node >nul 2>nul
if %errorlevel% neq 0 (
  if exist "C:\Program Files (x86)\nodejs\node.exe" set "PATH=C:\Program Files (x86)\nodejs;%PATH%"
)

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo Node.js 18+ is required to run the Electron desktop app with in-app Claude, Gemini ^& ChatGPT login.
  echo Download Node.js LTS from https://nodejs.org/ and re-run this launcher.
  pause
  exit /b 1
)

if not exist "node_modules\electron" (
  echo Installing Electron dependencies (first launch only)...
  call npm install
  if %errorlevel% neq 0 (
    echo npm install failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

if exist "node_modules\electron\dist\electron.exe" (
  start "" "%~dp0electron\node_modules\electron\dist\electron.exe" --no-sandbox "%~dp0electron"
  exit /b 0
)

call npm start
