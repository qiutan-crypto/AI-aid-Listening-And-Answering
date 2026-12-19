#!/bin/bash
# Mac：设置成登录后自动在后台运行。以后不用再双击启动，直接在浏览器打开 http://localhost:3000 就行。
# 改了 .env 或下载了新版本后，再双击一次这个文件，就会换成新的设置 / 新版本。
cd "$(dirname "$0")" || exit 1
SRC="$(pwd)"
LABEL="com.aid.listening-and-answering"
APP="$HOME/Library/Application Support/AI-aid-Listening-And-Answering"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/AI-aid-Listening-And-Answering.log"

NODE="$(command -v node)"
if [ -z "$NODE" ]; then
  echo "没有找到 Node.js。请先从 https://nodejs.org 安装 LTS 版本，然后再双击这个文件。"
  read -r -p "按回车键关闭..."
  exit 1
fi
if [ ! -f .env ]; then
  echo "还没有 .env。请先双击 start-mac.command，填好 Key，确认能用以后，再双击这个文件。"
  read -r -p "按回车键关闭..."
  exit 1
fi
if [ ! -d node_modules ] || [ package.json -nt node_modules/.package-lock.json ]; then
  echo "正在安装需要的组件..."
  npm install || { read -r -p "安装失败，按回车键关闭..."; exit 1; }
fi

# 先停掉正在后台运行的旧版本
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null

# Mac 不允许后台程序读「文稿」「桌面」「下载」里的文件，所以把程序复制到「资源库/Application Support」里运行。
# 网页上传的「我的资料」保存在那边的 data 文件夹，再次安装时不会被覆盖。
mkdir -p "$APP" "$(dirname "$PLIST")" "$(dirname "$LOG")"
if [ -d "$SRC/data" ] && [ ! -d "$APP/data" ]; then cp -R "$SRC/data" "$APP/data"; fi
rsync -a --delete --exclude '.git/' --exclude 'data/' "$SRC/" "$APP/" || { read -r -p "复制程序失败，按回车键关闭..."; exit 1; }

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>--env-file-if-exists=.env</string>
    <string>server.js</string>
  </array>
  <key>WorkingDirectory</key><string>$APP</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$(dirname "$NODE"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF

launchctl bootstrap "gui/$(id -u)" "$PLIST" || { read -r -p "设置自动启动失败，按回车键关闭..."; exit 1; }

PORT=$(grep -E '^[[:space:]]*PORT[[:space:]]*=' .env | tail -1 | cut -d= -f2 | tr -d '[:space:]"')
PORT=${PORT:-3000}
echo "正在启动..."
for _ in $(seq 1 20); do
  if curl -fs -m 2 "http://localhost:$PORT/healthz" >/dev/null; then
    echo
    echo "✅ 设置好了。以后开机登录后程序会自动在后台运行，直接在浏览器打开："
    echo "      http://localhost:$PORT"
    echo "   （建议在 Chrome 里把它加成书签）"
    echo
    echo "   程序运行记录：$LOG"
    echo "   改了 .env 或下载了新版本后，再双击一次这个文件。不想自动运行了，双击 uninstall-autostart-mac.command。"
    open -a "Google Chrome" "http://localhost:$PORT" 2>/dev/null || open "http://localhost:$PORT"
    read -r -p "按回车键关闭这个窗口（关掉不影响程序运行）..."
    exit 0
  fi
  sleep 1
done
echo "程序没有启动成功。下面是运行记录的最后几行，请截图发给帮你的人："
tail -20 "$LOG"
read -r -p "按回车键关闭..."
exit 1
