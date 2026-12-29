@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo 没有找到 Node.js。请先到 https://nodejs.org 安装 Node.js 18 或更高版本，再双击本文件。
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo 首次启动：正在安装文件解析依赖（大约一分钟）……
  call npm install
  if errorlevel 1 (
    echo 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)

if "%PORT%"=="" set PORT=4173
echo 熬期末粥正在生火：http://localhost:%PORT%
echo 请不要关闭这个窗口；用完按 Ctrl + C 停火。
start "" "http://localhost:%PORT%"
node server.mjs
pause
