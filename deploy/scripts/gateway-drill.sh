#!/usr/bin/env bash
# Run the Linux gateway in private network and mount namespaces with disposable fixtures.
set -euo pipefail
umask 077
root="$(cd "$(dirname "$0")/../.." && pwd)"
gateway="$(realpath "${1:?provide a Linux gateway executable}")"
test -x "$gateway"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
export DRILL_WORK="$(realpath "$work")"
cd "$DRILL_WORK"
mkdir cache
openssl req -x509 -nodes -newkey rsa:2048 -keyout key.pem -out cert.pem -days 1 \
    -subj '/CN=drill' -addext 'subjectAltName=IP:192.0.2.1' 2>/dev/null
unshare --net --mount --propagation private bash -eu -c '
    ip link set lo up
    ip addr add 192.0.2.1/32 dev lo
    mount -t tmpfs -o size=512m tmpfs cache
    python3 -Bu "$1/deploy/scripts/gateway_drill.py" "$2" || {
        grep -E "emerg|alert|error|WARN|ERROR" gateway.log | tail -8 >&2 || true
        tail -3 gateway.log >&2
        exit 1
    }
' drill "$root" "$gateway"
