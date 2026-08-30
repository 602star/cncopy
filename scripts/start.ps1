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
        foreach ($pid in $pids) {
            try {
                Stop-Process -Id $pid -Force -ErrorAction Stop
                Write-Host "    Killed leftover PID $pid on port $port"
            } catch {
                Write-Host "    Could not kill PID $pid on port $port (may need admin)"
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
}

# ---- Check Go gateway ----
$GatewayBuilt = $false
if (Get-Command go -ErrorAction SilentlyContinue) {
    if (-not (Test-Path "apps\download-gateway\gateway.exe")) {
        Write-Host " [BUILD] Building Go download gateway..." -ForegroundColor Yellow
        Push-Location "apps\download-gateway"
        try {
            go build -o gateway.exe .
            $GatewayBuilt = $true
        } catch {
            Write-Host " [WARN] Go gateway build failed: $_" -ForegroundColor Yellow
        }
        Pop-Location
    } else {
        $GatewayBuilt = $true
    }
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
} -ArgumentList $RepoRoot

# Start Go gateway
if ($GatewayBuilt) {
    $gwJob = Start-Job -ScriptBlock {
        param($repoRoot)
        Set-Location -LiteralPath $repoRoot
        $env:GATEWAY_PORT = "8080"
        $env:GATEWAY_DATABASE_URL = "file:./data/cncopy.db"
        $env:TICKET_SIGNING_SECRET = "dev-secret-do-not-use-in-production"
        $env:CACHE_ROOT = "$env:TEMP\gateway-cache"
        $env:CACHE_META_DB = "$env:TEMP\gateway-cache\cache.db"
        $env:TRUSTED_GITHUB_HOSTS = "github.com,objects.githubusercontent.com,codeload.github.com,release-assets.githubusercontent.com"
        New-Item -ItemType Directory -Force -Path $env:CACHE_ROOT | Out-Null
        .\apps\download-gateway\gateway.exe 2>&1
    } -ArgumentList $RepoRoot
}

Write-Host " Press Ctrl+C to stop all services..." -ForegroundColor Yellow

# Wait for user to press Ctrl+C
try {
    while ($true) {
        Receive-Job -Job $turboJob -ErrorAction SilentlyContinue | Out-Null
        if ($turboJob.State -eq "Failed") {
            Write-Host " [ERROR] Turbo dev failed!" -ForegroundColor Red
            Receive-Job -Job $turboJob | Write-Host -ForegroundColor Red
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