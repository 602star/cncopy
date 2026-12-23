#!/usr/bin/env bash
# Exercise the production compose file with local images, disposable volumes and ephemeral ports.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
images="${1:?Expected the project name of the local compose build}"
fixture="$(cd "$(mktemp -d)" && pwd -P)"
cd "$fixture"
mkdir -p database uploads backups/full runtime cache logs content/sites secrets
touch secrets/release_read_token
cp "$root/deploy/docker-compose/compose.prod.yml" .
cat > .env <<'ENV'
GHCR_OWNER=fixture
ADMIN_PASSWORD=fixture-only-admin
SESSION_SECRET=fixture-only-session
TICKET_SIGNING_SECRET=fixture-only-ticket
REDEEM_CODE_PEPPER=fixture-only-pepper
ADMIN_BIND=127.0.0.1:0
WEB_BIND=127.0.0.1:0
GATEWAY_BIND=127.0.0.1:0
ENV
printf 'services:\n  storage-init:\n    image: %s-admin\n' "$images" > local.yml
for service in admin web gateway; do
  cat >> local.yml <<YAML
  $service:
    image: $images-$service
    container_name: cncopy-runtime-$$-$service
    environment:
      APP_VERSION: "\${TEST_VERSION:-1.0.0}"
      APP_COMMIT: "\${TEST_COMMIT:-initial}"
YAML
done
compose=(docker compose -p "cncopy-runtime-$$" -f compose.prod.yml -f local.yml --profile download)
cleanup() {
  if [ "$?" -ne 0 ]; then "${compose[@]}" logs --tail 20 || true; fi
  "${compose[@]}" down -v
}
trap cleanup EXIT
boot() {
  "${compose[@]}" up -d --pull never --wait --wait-timeout 180
  for service in admin web gateway; do
    test "$("${compose[@]}" exec -T "$service" cat /app/runtime/image-id)" = "${TEST_VERSION:-1.0.0}:${TEST_COMMIT:-initial}"
  done
  "${compose[@]}" exec -T admin node --input-type=module -e '
    import assert from "node:assert/strict";
    for (const endpoint of ["127.0.0.1:3457/api/health", "web:3456/api/health", "gateway:3458/healthz"]) {
      const data = await (await fetch("http://" + endpoint)).json();
      assert.equal(data.version, process.env.APP_VERSION);
      assert.equal(data.commit, process.env.APP_COMMIT);
    }
  '
}
boot
# storage-init 以 root + umask 077 创建 ./data（0700），非 root 宿主机（如 GitHub runner）无权直接 stat，改在 admin 容器内校验。
"${compose[@]}" exec -T admin sh -ec 'test -f /data/analytics.db && test -f /run/secrets/release_read_token'
bash "$root/deploy/scripts/check-mounts.sh" "${compose[@]}"
"${compose[@]}" exec -T admin node -e '
  const fs = require("node:fs");
  const key = require("node:crypto").createPublicKey(fs.readFileSync(process.env.UPDATE_PUBLIC_KEY_FILE));
  if (key.asymmetricKeyType !== "ed25519") throw Error("Invalid update key");
  for (const entry of ["admin/apps/admin/server.js", "web/apps/web/server.js", "gateway/gateway"]) {
    fs.accessSync("/app/runtime/current/" + entry);
  }
'
export TEST_VERSION=1.1.0 TEST_COMMIT=second
boot
"${compose[@]}" exec -T admin node -e '
  const assert = require("node:assert/strict");
  assert.equal(require("/app/runtime/current/meta.json").commit, "second");
  assert.equal(require("/app/runtime/previous/meta.json").version, "1.0.0");
  assert.equal(require("/app/runtime/update-state.json").currentVersion, "1.1.0");
'
echo 'Production runtime smoke passed.'
