#!/usr/bin/env bash
set -euo pipefail

# 默认通过 Compose 停写。手工停写后可指定 RESTORE_OFFLINE=1。
exec python3 "$(dirname "$0")/snapshot.py" restore "${1:-${RESTORE_SNAPSHOT:-}}"
