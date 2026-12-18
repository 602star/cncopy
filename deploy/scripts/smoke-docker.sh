#!/usr/bin/env bash
# Build and test real Linux images against disposable data; ports 3000/3001/8080 must be free.
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"
SMOKE_ROOT="$(cd "$(mktemp -d)" && pwd -P)"
export CNCOPY_CACHE_DIR="$SMOKE_ROOT/cache"
export CNCOPY_DATA_DIR="$SMOKE_ROOT/data"
export CNCOPY_CONTENT_DIR="$SMOKE_ROOT/content"
mkdir -p "$CNCOPY_DATA_DIR"
cp -R content "$CNCOPY_CONTENT_DIR"
cat > "$SMOKE_ROOT/override.yml" <<'YAML'
services:
  web:
    environment:
      TICKET_SIGNING_SECRET: docker-smoke-ticket-secret
  admin:
    environment:
      ADMIN_USERNAME: admin
      ADMIN_PASSWORD: docker-smoke-password
      SESSION_SECRET: docker-smoke-session-secret
      TICKET_SIGNING_SECRET: docker-smoke-ticket-secret
  gateway:
    environment:
      TICKET_SIGNING_SECRET: docker-smoke-ticket-secret
YAML
compose=(node scripts/local-compose.mjs -p "cncopy-smoke-$$" -f "$SMOKE_ROOT/override.yml")
cleanup() {
  result=$?
  if [ "$result" -ne 0 ]; then "${compose[@]}" logs --no-color || true; fi
  "${compose[@]}" down -v --remove-orphans || true
  echo "Docker smoke fixture retained at $SMOKE_ROOT"
}
trap cleanup EXIT
"${compose[@]}" build
# Admin must auto-migrate an empty SQLite database on startup without a separate migrate container.
"${compose[@]}" up -d
for url in http://localhost:3001/api/health http://localhost:3000/api/health http://localhost:8080/readyz; do
  ready=false
  for attempt in $(seq 1 90); do
    if curl -fsS "$url" >/dev/null 2>&1; then ready=true; break; fi
    sleep 1
  done
  [ "$ready" = true ] || { echo "Health timeout: $url"; exit 1; }
done
# Seed demo data after admin has created and migrated the schema.
"${compose[@]}" --profile tools run --rm --build migrate pnpm --filter @cncopy/db seed
bash deploy/scripts/check-mounts.sh "${compose[@]}"
node scripts/smoke-docker-http.mjs
# A file uploaded through Admin must be readable at the same path by Gateway.
upload_relative="$(cat "$SMOKE_ROOT/upload-path.txt")"
test "$("${compose[@]}" exec -T gateway cat "/data/uploads/$upload_relative")" = 'docker-upload-smoke'
# Recreate containers against the original persistent mounts and repeat the health check.
"${compose[@]}" up -d --force-recreate web admin gateway
for url in http://localhost:3000/api/health http://localhost:3001/api/health http://localhost:8080/readyz; do
  curl --retry 30 --retry-connrefused --retry-delay 1 --retry-all-errors -fsS "$url" >/dev/null
done
test "$("${compose[@]}" exec -T gateway cat "/data/uploads/$upload_relative")" = 'docker-upload-smoke'
curl -fsS -H 'Host: demo.example.cn' http://localhost:3000/ | grep -F 'Docker shared content smoke' >/dev/null
echo 'Docker smoke passed: images, migrations, login, static assets, shared uploads/content and recreation.'
bash deploy/scripts/smoke-runtime.sh "cncopy-smoke-$$"
