#!/usr/bin/env bash
set -euo pipefail

# 在线备份控制库、站点文件和上传目录。配置和恢复步骤见 docs/RUNBOOK.md §12。
exec python3 "$(dirname "$0")/snapshot.py" backup
