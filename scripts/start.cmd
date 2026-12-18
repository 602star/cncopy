@echo off
setlocal
chcp 65001 >nul

rem ============================================================
rem  CN Copy Platform - One-click launcher (Windows cmd)
rem  Double-click to run. First run auto-inits .env/deps/db.
rem  Located in scripts\, auto-cd back to repo root.
rem ============================================================

rem Locate repo root (parent of this script's folder)
cd /d "%~dp0.."

echo.
echo  ==========================================================
echo   CN Copy Platform - One-click Start
echo  ==========================================================
echo.

rem ---- check pnpm ----
where pnpm >nul 2>nul
if errorlevel 1 (
    echo  [ERROR] pnpm not found. Install it with: npm install -g pnpm
    pause
    exit /b 1
)

rem ---- first run: create .env ----
if not exist .env (
    echo  [INIT] .env not found, copying from .env.example ...
    copy /y .env.example .env >nul
    echo  [INIT] .env created.
)

rem ---- first run: install deps ----
if not exist node_modules (
    echo  [INIT] node_modules not found, installing deps - slow on first run ...
    call pnpm install --frozen-lockfile
    if errorlevel 1 (
        echo  [ERROR] dependency install failed.
        pause
        exit /b 1
    )
)

rem ---- verify native SQLite binding before migration ----
call pnpm dev:prepare --seed-if-new
if errorlevel 1 (
    echo  [ERROR] Database preparation failed.
    pause
    exit /b 1
)

start "" /min cmd /c "ping -n 9 127.0.0.1 >nul & start http://localhost:3000"
node scripts/dev.mjs
if errorlevel 1 pause
