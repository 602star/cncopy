#!/usr/bin/env bash
# Exercise the interactive installer with disposable credentials and no registry access.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
fixture="$(mktemp -d)"
trap 'rm -rf "$fixture"' EXIT
# A pasted production template must resolve in an empty directory without the installer.
if command -v docker >/dev/null && docker compose version >/dev/null 2>&1; then
  mkdir "$fixture/panel"
  cp "$root/deploy/docker-compose/compose.prod.yml" "$fixture/panel/compose.yaml"
  (
    cd "$fixture/panel"
    unset GHCR_OWNER IMAGE_TAG UPDATE_REQUIRE_GATEWAY COMPOSE_PROFILES
    docker compose config --format json > fresh.json
    printf 'GHCR_OWNER=example
IMAGE_TAG=custom
UPDATE_REQUIRE_GATEWAY=0
' > .env
    docker compose config --format json > existing.json
    python3 - <<'PYCOMPOSE'
import json, subprocess
from pathlib import Path
for file, owner, tag, replicas in [('fresh', '602star', 'latest', 1), ('existing', 'example', 'custom', 0)]:
    services = json.loads(Path(file + '.json').read_text())['services']
    assert set(services) == {'storage-init', 'admin', 'web', 'gateway'}
    for name, service in services.items():
        if name == 'storage-init':
            assert service['image'] == services['admin']['image']
            continue
        assert service['image'] == f'ghcr.io/{owner}/cncopy-{name}:{tag}'
    assert services['gateway']['deploy']['replicas'] == replicas
    assert services['admin']['depends_on']['storage-init']['condition'] == 'service_completed_successfully'
    for service in ('admin', 'web', 'gateway'):
        mounts = {m['target']: m for m in services[service]['volumes']}
        assert mounts['/data']['source'].endswith('/data/database')
        assert mounts['/data/uploads']['source'].endswith('/data/uploads')
        if service != 'admin':
            assert mounts['/data/uploads']['read_only'] and mounts['/app/runtime']['read_only']
            assert '/run/secrets' not in mounts and '/data/backups' not in mounts
# Run the exact inline migrator without requiring registry credentials.
command = services['storage-init']['entrypoint']
for name in ('database','runtime','secrets','uploads','content','logs'):
    Path(name).mkdir()
    (Path(name) / 'original').write_text(name)
    (Path('data') / name).mkdir(parents=True)
Path('data/logs/conflict').touch()
assert subprocess.run(command, capture_output=True).returncode != 0
assert Path('database/original').is_file()
Path('data/logs/conflict').unlink()
for _ in range(2):
    subprocess.run(command, check=True)
for name in ('database','runtime','secrets','uploads','content','logs'):
    assert (Path('data') / name / 'original').read_text() == name
    assert not Path(name).exists()
PYCOMPOSE
  )
fi

export CNCOPY_INSTALL_DIR="$fixture/install"
export PATH="$fixture:$PATH"
cat > "$fixture/id" <<'SH'
#!/bin/sh
echo 0
SH
cat > "$fixture/docker" <<'SH'
#!/bin/sh
if [ "$1" = login ]; then cat >/dev/null; exit 0; fi
echo "$*" >> "$CNCOPY_INSTALL_DIR/docker.log"
case "$*" in
  *'up -d --wait --wait-timeout '*) exit "${WAIT_RESULT:-0}" ;;
esac
SH
chmod +x "$fixture/id" "$fixture/docker"
mkdir "$CNCOPY_INSTALL_DIR"
install_fixture() {
  printf 'test/cncopy\nreader\ntest-token\nread-only\n1.0.0\n%s\n' "$1" |
    bash "$root/deploy/scripts/install.sh" > "$fixture/log" 2>&1
}
install_fixture n
envfile="$CNCOPY_INSTALL_DIR/.env"
grep -q 'up -d --wait --wait-timeout' "$CNCOPY_INSTALL_DIR/docker.log"
! grep -q -- '--profile download' "$CNCOPY_INSTALL_DIR/docker.log" || exit 1
grep -Eq '^CARD_DERIVATION_SECRET=[a-f0-9]{64}$' "$envfile"
grep -Eq '^CARD_SIGNING_SECRET=[a-f0-9]{64}$' "$envfile"
test "$(grep '^CARD_' "$envfile" | cut -d= -f2 | sort -u | wc -l)" -eq 2
cp "$envfile" "$fixture/before"
install_fixture y
grep -qx 'UPDATE_REQUIRE_GATEWAY=0' "$fixture/before"
grep -qx 'UPDATE_REQUIRE_GATEWAY=1' "$envfile"
grep -qx 'COMPOSE_PROFILES=download' "$envfile"
diff <(grep -Ev '^(UPDATE_REQUIRE_GATEWAY|COMPOSE_PROFILES)=' "$fixture/before") <(grep -Ev '^(UPDATE_REQUIRE_GATEWAY|COMPOSE_PROFILES)=' "$envfile")
grep -q -- '--profile download up -d --wait' "$CNCOPY_INSTALL_DIR/docker.log"
grep -v '^CARD_SIGNING_SECRET=' "$fixture/before" > "$envfile"
if WAIT_RESULT=1 install_fixture y; then echo 'Unhealthy installation returned success'; exit 1; fi
if grep -q '安装完成' "$fixture/log"; then exit 1; fi
grep -Eq '^CARD_SIGNING_SECRET=[a-f0-9]{64}$' "$envfile"
test "$(grep '^CARD_DERIVATION_SECRET=' "$envfile")" = "$(grep '^CARD_DERIVATION_SECRET=' "$fixture/before")"

public_install() {
  printf 'test/cncopy\n\n\n0.0.1\ny\n' |
    bash "$root/deploy/scripts/install.sh" > "$fixture/log" 2>&1
}
public_install
test "$(cat "$CNCOPY_INSTALL_DIR/data/secrets/release_read_token")" = read-only
mkdir "$fixture/release"
cp "$root/deploy/scripts/install.sh" "$root/deploy/docker-compose/compose.prod.yml" "$fixture/release/"
export CNCOPY_INSTALL_DIR="$fixture/public"
mkdir "$CNCOPY_INSTALL_DIR"
printf 'test/cncopy\n\n\n0.0.1\ny\n' |
  bash "$fixture/release/install.sh" > "$fixture/log" 2>&1
cmp "$fixture/release/compose.prod.yml" "$CNCOPY_INSTALL_DIR/compose.prod.yml"
test -L "$CNCOPY_INSTALL_DIR/compose.prod.yml"
for dir in data/database data/uploads backups/full data/runtime cache data/logs data/content/sites; do test -d "$CNCOPY_INSTALL_DIR/$dir"; done
test -f "$CNCOPY_INSTALL_DIR/data/secrets/release_read_token"
test ! -s "$CNCOPY_INSTALL_DIR/data/secrets/release_read_token"
grep -qx 'IMAGE_TAG=0.0.1' "$CNCOPY_INSTALL_DIR/.env"

mkdir -p "$CNCOPY_INSTALL_DIR/data"
touch "$CNCOPY_INSTALL_DIR/data/cncopy.db"
if public_install; then echo 'Legacy layout not rejected'; exit 1; fi
grep -q 'migrate-storage.py' "$fixture/log"
mkdir -p "$fixture/deploy/scripts" "$fixture/data"
# Some nginx builds bind sockets even under -t. Keep CI on an unprivileged
# port in the disposable copy only, for both IPv4 and IPv6 listeners.
sed -e 's/listen 80/listen 18080/g' -e 's/listen \[::\]:80/listen [::]:18080/g' \
  "$root/deploy/scripts/generate-nginx-config.sh" > "$fixture/deploy/scripts/generate-nginx-config.sh"
# The Nginx generator opens the installed SQLite schema read-only.
python3 - "$root/packages/db/migrations" "$fixture/data/cncopy.db" <<'PYDB'
import json, sqlite3, sys
from pathlib import Path

migrations = Path(sys.argv[1])
with sqlite3.connect(sys.argv[2]) as db:
    for entry in json.loads((migrations / 'meta/_journal.json').read_text())['entries']:
        db.executescript((migrations / (entry['tag'] + '.sql')).read_text())
PYDB
ADMIN_HOST=admin.example.com UMAMI_HOST=stats.example.com bash "$fixture/deploy/scripts/generate-nginx-config.sh" >/dev/null
for file in "$root/deploy/nginx/security-headers.conf" "$fixture/deploy/nginx/generated/security-headers.conf"; do
  for directive in script-src frame-src connect-src; do
    grep -Eq "$directive [^;]*https://challenges[.]cloudflare[.]com" "$file"
  done
done
echo 'Installer secrets, health gate and Turnstile CSP passed.'
