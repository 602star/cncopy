# ============================================================
#  CN Copy Platform - One-click launcher (Windows PowerShell)
#  Usage:  .\scripts\start.ps1
#  Right-click → "Run with PowerShell" or run from terminal.
#  First run auto-inits .env, installs deps, migrates DB.
#  Close the window to stop all services.
# ============================================================
param()

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
Set-Location -LiteralPath $RepoRoot

Write-Host ""
Write-Host " ==========================================================" -ForegroundColor Green
Write-Host "   CN Copy Platform - One-click Start (PowerShell)" -ForegroundColor Green
Write-Host " ==========================================================" -ForegroundColor Green
Write-Host ""

# ---- Check pnpm ----
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    Write-Host " [ERROR] pnpm not found. Install it with: npm install -g pnpm@10" -ForegroundColor Red
    Write-Host "Press any key to exit..." 
    $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
    exit 1
}

# ---- Free up ports ----
Write-Host " [CLEAN] Releasing leftover processes on ports 3000/3001/8080..." -ForegroundColor Yellow
foreach ($port in @(3000, 3001, 8080)) {
    $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    if ($conn) {
        $pids = $conn.OwningProcess | Sort-Object -Unique
        foreach ($listenerProcessId in $pids) {
            try {
                Stop-Process -Id $listenerProcessId -Force -ErrorAction Stop
                Write-Host "    Killed leftover PID $listenerProcessId on port $port"
            } catch {
                Write-Host "    Could not kill PID $listenerProcessId on port $port (may need admin)"
            }
        }
    }
}

# ---- First run: create .env ----
if (-not (Test-Path ".env")) {
    Write-Host " [INIT] .env not found, copying from .env.example..." -ForegroundColor Yellow
    Copy-Item -Path ".env.example" -Destination ".env"
    Write-Host " [INIT] .env created."
}

# ---- First run: install deps ----
if (-not (Test-Path "node_modules")) {
    Write-Host " [INIT] node_modules not found, installing dependencies (slow on first run)..." -ForegroundColor Yellow
    pnpm install
    if ($LASTEXITCODE -ne 0) {
        Write-Host " [ERROR] Dependency install failed." -ForegroundColor Red
        Write-Host "Press any key to exit..."
        $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
        exit 1
    }
}

# Check native dependencies before migration as well as service startup.
node scripts/ensure-native.mjs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# ---- First run: migrate + seed ----
if (-not (Test-Path "data\cncopy.db")) {
    Write-Host " [INIT] First run, running database migration..." -ForegroundColor Yellow
    
    # Ensure data directory exists
    New-Item -ItemType Directory -Force -Path "data" | Out-Null
    
    pnpm --filter @cncopy/db migrate
    if ($LASTEXITCODE -ne 0) {
        Write-Host " [ERROR] Database migration failed." -ForegroundColor Red
        Write-Host "Press any key to exit..."
        $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
        exit 1
    }
    
    Write-Host " [INIT] Seeding demo data..." -ForegroundColor Yellow
    pnpm --filter @cncopy/db seed
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# ---- Build Go gateway (每次都重新编译;Go 增量缓存下通常 1-2 秒) ----
$GatewayBuilt = $false
if (Get-Command go -ErrorAction SilentlyContinue) {
    Write-Host " [BUILD] Building Go download gateway..." -ForegroundColor Yellow
    Push-Location "apps\download-gateway"
    try {
        New-Item -ItemType Directory -Force -Path bin | Out-Null
        go build -o bin\gateway.exe ./cmd/gateway
        if ($LASTEXITCODE -eq 0) {
            $GatewayBuilt = $true
        } else {
            Write-Host " [WARN] Go gateway build failed (exit $LASTEXITCODE)." -ForegroundColor Yellow
        }
    } catch {
        Write-Host " [WARN] Go gateway build failed: $_" -ForegroundColor Yellow
    }
    Pop-Location
} else {
    Write-Host " [WARN] Go not found — download-gateway will not be available." -ForegroundColor Yellow
    Write-Host "        Install Go 1.26.x from https://go.dev/dl/" -ForegroundColor Yellow
}

# ---- Open browser after ~8s delay ----
Start-Process -WindowStyle Hidden powershell -ArgumentList "-Command Start-Sleep 8; Start-Process 'http://localhost:3000'"

Write-Host ""
Write-Host " [START] Launching services, please wait..." -ForegroundColor Green
Write-Host "   Web    : http://localhost:3000"
Write-Host "   Admin  : http://localhost:3001/login"
if ($GatewayBuilt) {
    Write-Host "   Gateway: http://localhost:8080/healthz"
}
Write-Host " [TIP] Close this window to stop the services." -ForegroundColor Yellow
Write-Host ""

# ---- Start services ----
# pnpm dev runs turbo dev (web + admin)
$turboJob = Start-Job -ScriptBlock {
    param($repoRoot)
    Set-Location -LiteralPath $repoRoot
    $env:DATABASE_URL = "file:./data/cncopy.db"
    pnpm dev 2>&1
    if ($LASTEXITCODE -ne 0) { throw "pnpm dev exited with code $LASTEXITCODE" }
} -ArgumentList $RepoRoot

# Start Go gateway
if ($GatewayBuilt) {
    $gwJob = Start-Job -ScriptBlock {
        param($repoRoot)
        Set-Location -LiteralPath $repoRoot
        $env:GATEWAY_PORT = "8080"
        $env:GATEWAY_DATABASE_URL = "file:./data/cncopy.db"
# 从 .env 读取签名密钥(与 web 进程一致;避免硬编码占位符导致 ticket 校验失败)
$secretLine = (Get-Content -LiteralPath (Join-Path $repoRoot ".env") -Encoding UTF8 | Where-Object { $_ -match '^\s*TICKET_SIGNING_SECRET\s*=' } | Select-Object -First 1)
$env:TICKET_SIGNING_SECRET = (($secretLine -replace '^\s*TICKET_SIGNING_SECRET\s*=\s*', '') -replace '\s*#.*$', '').Trim()
        $env:CACHE_ROOT = "$env:TEMP\gateway-cache"
        $env:CACHE_META_DB = "$env:TEMP\gateway-cache\cache.db"
        $env:TRUSTED_GITHUB_HOSTS = "github.com,objects.githubusercontent.com,codeload.github.com,release-assets.githubusercontent.com"
        # 本地开发：放行 loopback/私有 IP/localhost 的下载 Host 校验（生产请勿开启）
        $env:GATEWAY_ALLOW_LOCAL_DOWNLOAD_HOSTS = "true"
        New-Item -ItemType Directory -Force -Path $env:CACHE_ROOT | Out-Null
        .\apps\download-gateway\bin\gateway.exe 2>&1
        if ($LASTEXITCODE -ne 0) { throw "Gateway exited with code $LASTEXITCODE" }
    } -ArgumentList $RepoRoot
}

Write-Host " Press Ctrl+C to stop all services..." -ForegroundColor Yellow

# Wait for user to press Ctrl+C
try {
    while ($true) {
        Receive-Job -Job $turboJob -ErrorAction Continue | Write-Host
        if ($GatewayBuilt) {
            Receive-Job -Job $gwJob -ErrorAction Continue | Write-Host
        }
        if ($turboJob.State -in @("Failed", "Completed", "Stopped")) {
            Write-Host " [ERROR] Web/admin stopped. See startup output above." -ForegroundColor Red
            break
        }
        if ($GatewayBuilt -and $gwJob.State -in @("Failed", "Completed", "Stopped")) {
            Write-Host " [ERROR] Gateway stopped. See startup output above." -ForegroundColor Red
            break
        }
        Start-Sleep -Seconds 2
    }
} finally {
    Write-Host " [STOP] Shutting down services..." -ForegroundColor Yellow
    Stop-Job -Job $turboJob -ErrorAction SilentlyContinue
    Remove-Job -Job $turboJob -ErrorAction SilentlyContinue
    if ($GatewayBuilt) {
        Stop-Job -Job $gwJob -ErrorAction SilentlyContinue
        Remove-Job -Job $gwJob -ErrorAction SilentlyContinue
    }
    Write-Host " [STOP] All services stopped." -ForegroundColor Green
}

Write-Host "Press any key to exit..."
$null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
