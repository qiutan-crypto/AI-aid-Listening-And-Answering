@echo off
rem Double-click to start the English conversation assistant on Windows.
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Please install the LTS version from https://nodejs.org and try again.
  pause
  exit /b 1
)

if not exist node_modules\onnxruntime-node (
  echo Installing dependencies, this only happens the first time...
  call npm install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

if not exist .env (
  copy .env.example .env >nul
  echo Created .env - fill in DEEPGRAM_API_KEY and GEMINI_API_KEY, save, close Notepad.
  notepad .env
)

rem If TUNNEL=on in .env (public web address) and cloudflared is missing, install it with winget.
findstr /r /i /c:"^ *TUNNEL *= *on" .env >nul 2>nul
if not errorlevel 1 (
  where cloudflared >nul 2>nul
  if errorlevel 1 (
    echo Installing cloudflared for the public web address, this only happens once...
    winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements
    echo If the public address does not appear, close this window and double-click start-windows.bat again.
  )
)

rem Use PORT from .env if it is set (default 3000).
set "PORT=3000"
for /f "usebackq tokens=1,* delims==" %%a in (".env") do if /i "%%a"=="PORT" set "PORT=%%b"
set "PORT=%PORT: =%"

rem Already running in the background (install-autostart-windows.bat)? Just open the page.
curl -fs -m 2 http://localhost:%PORT%/healthz >nul 2>nul
if not errorlevel 1 (
  echo The assistant is already running in the background - opening the page.
  start http://localhost:%PORT%
  exit /b 0
)

rem Open the page a few seconds after the server starts.
start "" cmd /c "timeout /t 3 >nul & start http://localhost:%PORT%"
call npm start
pause
