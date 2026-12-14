#!/usr/bin/env bash
# 兼容 Git-Bash / MSYS 的入口：委托给 build-apk.cmd，避开 MSYS 对 -javaagent 路径的 cygpath 改写。
set -euo pipefail
cd "$(dirname "$0")"
MSYS_NO_PATHCONV=1 exec cmd.exe /c "$(cygpath -w "$PWD")\\build-apk.cmd" "$@"
