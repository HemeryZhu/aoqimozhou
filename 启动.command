#!/bin/bash
# 熬期末粥 · macOS 双击启动脚本
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

if ! command -v node >/dev/null 2>&1; then
  echo "没有找到 Node.js。请先到 https://nodejs.org 安装 Node.js 18 或更高版本，再双击本文件。"
  read -r -n 1 -p "按任意键关闭……"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "首次启动：正在安装文件解析依赖（大约一分钟）……"
  npm install || {
    echo "依赖安装失败，请检查网络后重试。"
    read -r -n 1 -p "按任意键关闭……"
    exit 1
  }
fi

PORT="${PORT:-4173}"
echo "熬期末粥正在生火：http://localhost:${PORT}"
echo "请不要关闭这个终端窗口；用完按 Control + C 停火。"
( sleep 1.2; open "http://localhost:${PORT}" >/dev/null 2>&1 || true ) &
PORT="$PORT" node server.mjs
