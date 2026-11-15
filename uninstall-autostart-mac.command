#!/bin/bash
# Mac：取消登录后自动运行，并停掉后台正在运行的程序。之后要用时，再双击 start-mac.command。
LABEL="com.aid.listening-and-answering"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
echo "已取消自动运行，后台的程序也停了。"
echo "复制过去的程序和上传的资料还在：$HOME/Library/Application Support/AI-aid-Listening-And-Answering（不需要可以删掉）"
read -r -p "按回车键关闭..."
