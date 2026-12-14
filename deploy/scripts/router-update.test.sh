#!/usr/bin/env bash
# 离线回归，不改动主机 Nginx。可选参数指定生成的测试配置输出目录。
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export fixture="$tmp"
export PATH="$tmp:$PATH"
cat > "$tmp/curl" <<'SH'
#!/bin/sh
while [ "$1" != '-o' ]; do shift; done
cp "$fixture/body" "$2"
echo "${code:-200}"
SH
cat > "$tmp/nginx" <<'SH'
#!/bin/sh
echo "$*" >> "$fixture/calls"
[ "$1" != "${fail:-}" ]
SH
chmod +x "$tmp/curl" "$tmp/nginx"
run() {
    echo "$1" > "$tmp/body"
    bash "$here/router-update.sh" dummy "$tmp/upstream.conf"
}
save() {
    if [ -n "$out" ]; then cp "$tmp/upstream.conf" "$out/$1.conf"; fi
}
out=${1:-}
one='{"endpoint":"http://127.0.0.1:18101/","weight":10,"effective_weight":8}'
two='{"endpoint":"127.0.0.1:18102","weight":4}'
run "{\"nodes\":[$one,$two,$two]}"
grep -q 'server 127.0.0.1:18101 weight=8 ' "$tmp/upstream.conf"
test "$(grep -c 'server ' "$tmp/upstream.conf")" -eq 2
save both
run "{\"nodes\":[$two,$one]}"
test "$(wc -l < "$tmp/calls")" -eq 2
run "{\"nodes\":[$two]}"
save backup
cp "$tmp/upstream.conf" "$tmp/last"
for fail in -t -s; do
    export fail
    if run "{\"nodes\":[$one]}"; then exit 1; fi
    cmp "$tmp/last" "$tmp/upstream.conf"
done
unset fail
if code=502 run '{"error":"offline"}'; then exit 1; fi
cmp "$tmp/last" "$tmp/upstream.conf"
code=503 run '{"error":"no_healthy_nodes","nodes":[]}'
grep -q '127.0.0.1:1 down;' "$tmp/upstream.conf"
save offline
run "{\"nodes\":[$one]}"
save recovered
grep -q '18101' "$tmp/upstream.conf"
echo 'router update tests passed'
