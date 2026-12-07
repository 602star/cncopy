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

rem ---- free up ports 3000/3001/8080 if occupied ----
echo  [CLEAN] Releasing leftover processes on ports 3000/3001/8080 ...
powershell -NoProfile -Command "$p = Get-NetTCPConnection -LocalPort 3000,3001,8080 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique; if ($p) { $p | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue; Write-Host ('    killed leftover PID ' + $_) } }"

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
node scripts/ensure-native.mjs
if errorlevel 1 (
    pause
    exit /b 1
)

rem ---- first run: migrate + seed ----
if not exist data\cncopy.db (
    echo  [INIT] first run, running db migration ...
    call pnpm --filter @cncopy/db migrate
    if errorlevel 1 (
        echo  [ERROR] db migration failed.
        pause
        exit /b 1
    )
    echo  [INIT] seeding demo data ...
    call pnpm --filter @cncopy/db seed
    if errorlevel 1 (
        pause
        exit /b 1
    )
)

rem ---- build Go gateway (每次都重新编译;Go 增量缓存下通常 1-2 秒) ----
set GATEWAY_OK=0
where go >nul 2>nul
if errorlevel 1 (
    echo  [WARN] Go not found - download-gateway will not be available.
) else (
    echo  [BUILD] Building Go download gateway ...
    cd apps\download-gateway
    if not exist bin mkdir bin
    go build -o bin\gateway.exe ./cmd/gateway
    if errorlevel 1 (
        echo  [WARN] Gateway build failed. Skipping.
    ) else (
        set GATEWAY_OK=1
    )
    cd /d "%~dp0.."
)

rem ---- open browser after ~8s delay ----
start "" /min cmd /c "ping -n 9 127.0.0.1 >nul & start http://localhost:3000"

echo.
echo  [START] Launching services, please wait ...
echo    Web     : http://localhost:3000
echo    Admin   : http://localhost:3001/login
if %GATEWAY_OK%==1 echo    Gateway : http://localhost:8080/healthz
echo  [TIP] Close this window to stop the services.
echo.

rem ---- 从 .env 读取签名密钥(与 web 进程一致;避免硬编码占位符导致 ticket 校验失败) ----
set "TICKET_SIGNING_SECRET="
for /f "usebackq tokens=2 delims== " %%s in (`findstr /b "TICKET_SIGNING_SECRET=" ".env"`) do set "TICKET_SIGNING_SECRET=%%s"

rem ---- start Go gateway in background ----
if %GATEWAY_OK%==1 (
    set GATEWAY_PORT=8080
    set GATEWAY_DATABASE_URL=file:./data/cncopy.db
    set CACHE_ROOT=%TEMP%\gateway-cache
    set CACHE_META_DB=%TEMP%\gateway-cache\cache.db
    set TRUSTED_GITHUB_HOSTS=github.com,objects.githubusercontent.com,codeload.github.com,release-assets.githubusercontent.com
    rem 本地开发：放行 loopback/私有 IP/localhost 的下载 Host 校验（生产请勿开启）
    set GATEWAY_ALLOW_LOCAL_DOWNLOAD_HOSTS=true
    if not exist "%TEMP%\gateway-cache" mkdir "%TEMP%\gateway-cache"
    start "" /min apps\download-gateway\bin\gateway.exe
)

rem ---- start turbo (web + admin) ----
call pnpm dev

pause
