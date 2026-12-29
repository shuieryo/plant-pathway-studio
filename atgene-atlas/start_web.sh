#!/usr/bin/env bash
# ============================================================================
# AtGeneAtlas — Linux / macOS One-Click Startup Script
# Usage:
#   bash start_web.sh                         # Local desktop (127.0.0.1:8765)
#   bash start_web.sh --host 0.0.0.0          # Lab Linux server LAN sharing
#   bash start_web.sh --port 8765 --no-browser
# ============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

HOST="${ATGENE_HOST:-127.0.0.1}"
PORT="${ATGENE_PORT:-8765}"
OPEN_BROWSER=1

while [[ $# -gt 0 ]]; do
  case "$1" in
    --host)       HOST="$2"; shift 2 ;;
    --host=*)     HOST="${1#*=}"; shift ;;
    --port)       PORT="$2"; shift 2 ;;
    --port=*)     PORT="${1#*=}"; shift ;;
    --no-browser) OPEN_BROWSER=0; shift ;;
    -h|--help)
      echo "Usage: bash start_web.sh [--host 127.0.0.1|0.0.0.0] [--port 8765] [--no-browser]"
      exit 0
      ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done

# 1. Select Python 3 interpreter (prefer local virtualenv or active conda env)
PY_BIN=""
for candidate in \
  "$SCRIPT_DIR/.venv/bin/python3" \
  "$SCRIPT_DIR/.venv/bin/python" \
  "$SCRIPT_DIR/venv/bin/python3" \
  "$SCRIPT_DIR/venv/bin/python" \
  "${CONDA_PREFIX:+$CONDA_PREFIX/bin/python3}" \
  "$(command -v python3 || true)" \
  "$(command -v python || true)"; do
  if [[ -n "$candidate" && -x "$candidate" ]]; then
    PY_BIN="$candidate"
    break
  fi
done

if [[ -z "$PY_BIN" ]]; then
  echo "❌ 未检测到 Python 3！请先通过系统包管理器安装："
  echo "   Ubuntu/Debian : sudo apt update && sudo apt install -y python3 python3-venv python3-pip"
  echo "   Fedora/RHEL   : sudo dnf install -y python3 python3-pip"
  echo "   Arch Linux    : sudo pacman -S python python-pip"
  exit 1
fi

# 2. Auto-bootstrap .venv if uvicorn/fastapi are not yet installed
if ! "$PY_BIN" -c "import fastapi, uvicorn, requests" >/dev/null 2>&1; then
  echo "📦 检测到当前 Python 环境尚未安装 FastAPI / Uvicorn，正在自动创建虚拟环境 (.venv)..."
  if [[ ! -x "$SCRIPT_DIR/.venv/bin/python" ]]; then
    "$PY_BIN" -m venv "$SCRIPT_DIR/.venv"
  fi
  PY_BIN="$SCRIPT_DIR/.venv/bin/python"
  "$PY_BIN" -m pip install --upgrade pip -q
  "$PY_BIN" -m pip install -r "$SCRIPT_DIR/requirements.txt"
fi

# 3. Check SQLite database presence
if [[ ! -f "$SCRIPT_DIR/arabidopsis.db" ]]; then
  if [[ -d "$SCRIPT_DIR/data_raw" ]]; then
    echo "🔨 检测到 data_raw/ 原始数据但尚未生成 arabidopsis.db，正在自动构建数据库..."
    "$PY_BIN" "$SCRIPT_DIR/build_db.py"
  else
    echo "⚠️  提示：当前目录尚未包含 arabidopsis.db。"
    echo "   请将已有 arabidopsis.db 复制到 $SCRIPT_DIR/，或放入 data_raw/ 后运行: $PY_BIN build_db.py"
  fi
fi

URL="http://${HOST/#0.0.0.0/127.0.0.1}:${PORT}"
echo "🌱 正在启动 AtGeneAtlas 拟南芥基因与多器官单细胞图谱服务 (${URL}) [Python: ${PY_BIN}]..."

# 4. Auto-open browser only on Graphical Linux/macOS Desktop sessions (skip over headless SSH)
if [[ "$OPEN_BROWSER" -eq 1 ]]; then
  if [[ "$(uname -s)" == "Darwin" ]]; then
    (sleep 1.2 && open "$URL" >/dev/null 2>&1 || true) &
  elif [[ -n "${DISPLAY:-}" || -n "${WAYLAND_DISPLAY:-}" ]]; then
    if command -v xdg-open >/dev/null 2>&1; then
      (sleep 1.2 && xdg-open "$URL" >/dev/null 2>&1 || true) &
    fi
  fi
fi

exec "$PY_BIN" -m uvicorn app:app --host "$HOST" --port "$PORT"
