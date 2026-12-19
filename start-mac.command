#!/bin/bash
# Mac：双击启动英语对话助手（第一次被系统拦截时，见 README 的「Mac：双击启动」）
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "没有找到 Node.js。请先从 https://nodejs.org 安装 LTS 版本，然后再双击这个文件。"
  read -r -p "按回车键关闭..."
  exit 1
fi

# 第一次运行，或者新版本加了组件（package.json 比上次安装新）：安装
if [ ! -d node_modules ] || [ package.json -nt node_modules/.package-lock.json ]; then
  echo "正在安装需要的组件..."
  npm install || { read -r -p "安装失败，按回车键关闭..."; exit 1; }
fi

if [ ! -f .env ]; then
  cp .env.example .env
  echo "已创建 .env。请在打开的「文本编辑」里填好 DEEPGRAM_API_KEY 和 GEMINI_API_KEY，保存后关闭，再回到这里按回车。"
  open -e .env
  read -r -p "填好并保存后，按回车键继续..."
fi

# .env 里开了外网网址（TUNNEL=on）却还没装 cloudflared：用 Homebrew 装上
if grep -Eiq '^[[:space:]]*TUNNEL[[:space:]]*=[[:space:]]*"?(on|1|true|yes)' .env && ! command -v cloudflared >/dev/null 2>&1; then
  if command -v brew >/dev/null 2>&1; then
    echo "正在安装 cloudflared（外网网址要用，只需要装一次）..."
    brew install cloudflared
  else
    echo "外网网址需要 cloudflared，但这台 Mac 没有 Homebrew。请看 README「外网网址」一节的安装方法；这次只能在本机打开。"
  fi
fi

# 读取 .env 里的 PORT（没有就用 3000）
PORT=$(grep -E '^[[:space:]]*PORT[[:space:]]*=' .env | tail -1 | cut -d= -f2 | tr -d '[:space:]"')
PORT=${PORT:-3000}

# 已经在后台自动运行了（install-autostart-mac.command）：直接打开网页
if curl -fs -m 2 "http://localhost:$PORT/healthz" >/dev/null 2>&1; then
  echo "程序已经在后台运行了，直接打开网页。"
  open -a "Google Chrome" "http://localhost:$PORT" 2>/dev/null || open "http://localhost:$PORT"
  exit 0
fi

# 服务器启动几秒后，用 Chrome 打开页面（没有 Chrome 就用默认浏览器）
( sleep 3; open -a "Google Chrome" "http://localhost:$PORT" 2>/dev/null || open "http://localhost:$PORT" ) &

npm start
read -r -p "程序已停止，按回车键关闭..."
