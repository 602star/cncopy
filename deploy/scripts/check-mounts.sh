#!/usr/bin/env bash
# Pass a compose command as arguments, e.g. bash check-mounts.sh docker compose --profile download
set -euo pipefail
compose=("$@")
probe=".mount-check-$$-${RANDOM}"
run() { local service="$1"; shift; "${compose[@]}" exec -T "$service" sh -ec "$1" sh "$probe" </dev/null; }
cleanup() {
  run admin 'rm -f /data/"$1" /data/uploads/"$1" /data/backups/"$1" /data/audit-archive/"$1" /app/content/"$1" /app/runtime/"$1"' || true
}
trap cleanup EXIT
run admin '
  for d in /data /data/uploads /data/backups /data/audit-archive /app/content /app/runtime; do echo "$1" > "$d/$1"; done
  test ! -e /var/cache/release-gateway/cache.db'
services=(web)
if "${compose[@]}" ps --all --services | grep -qx gateway; then services+=(gateway); fi
for service in "${services[@]}"; do
  run "$service" '
    test "$(cat /data/"$1")" = "$1"
    echo "$1" > /data/"$1"
    test -z "$ADMIN_PASSWORD$SESSION_SECRET"
    for d in /data/uploads /app/runtime; do
      test "$(cat "$d/$1")" = "$1"
      if (echo bad >> "$d/$1") 2>/dev/null; then exit 1; fi
    done
    for d in /data/backups /data/audit-archive /data/full-backups; do
      test ! -e "$d/$1"
      if (touch "$d/$1") 2>/dev/null; then exit 1; fi
    done'
done
run web '
  test "$(cat /app/content/"$1")" = "$1"
  if (echo bad >> /app/content/"$1") 2>/dev/null; then exit 1; fi
  test ! -e /var/cache/release-gateway/cache.db'
if [ "${#services[@]}" -eq 2 ]; then
  run gateway '
  test ! -e /app/content/"$1"
  touch /var/cache/release-gateway/"$1"
  rm /var/cache/release-gateway/"$1"'
fi
echo "Storage permissions passed: admin ${services[*]}"
