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

# ---- First run: create .env ----
if (-not (Test-Path ".env")) {
    Write-Host " [INIT] .env not found, copying from .env.example..." -ForegroundColor Yellow
    Copy-Item -Path ".env.example" -Destination ".env"
    Write-Host " [INIT] .env created."
}

# ---- First run: install deps ----
if (-not (Test-Path "node_modules")) {
    Write-Host " [INIT] node_modules not found, installing dependencies (slow on first run)..." -ForegroundColor Yellow
    pnpm install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) {
        Write-Host " [ERROR] Dependency install failed." -ForegroundColor Red
        Write-Host "Press any key to exit..."
        $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
        exit 1
    }
}

# Apply pending migrations before starting any service. Seed only on first creation.
pnpm dev:prepare --seed-if-new
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Start-Process -WindowStyle Hidden powershell -ArgumentList "-Command Start-Sleep 8; Start-Process 'http://localhost:3456'"
node scripts/dev.mjs
exit $LASTEXITCODE
