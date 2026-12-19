@echo off
rem Run the English conversation assistant automatically (hidden, in the background)
rem every time you log in to Windows. After this, just open http://localhost:3000 in the browser.
rem Run this file again after changing .env or downloading a new version.
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Please install the LTS version from https://nodejs.org and try again.
  pause
  exit /b 1
)
if not exist .env (
  echo .env is missing. Double-click start-windows.bat first, fill in the keys, then run this file again.
  pause
  exit /b 1
)
if not exist node_modules\onnxruntime-node (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

rem Stop a copy that is already running (old version, or one started with start-windows.bat).
call "%~dp0uninstall-autostart-windows.bat" quiet

rem A small hidden launcher in the Startup folder; it restarts the program if it ever stops.
set "VBS=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\AI-aid-Listening-And-Answering.vbs"
> "%VBS%" echo ' Starts the English conversation assistant hidden. Delete this file to stop it starting at login.
>> "%VBS%" echo Set sh = CreateObject("WScript.Shell")
>> "%VBS%" echo sh.CurrentDirectory = "%~dp0"
>> "%VBS%" echo Do
>> "%VBS%" echo   sh.Run "cmd /c node --env-file-if-exists=.env server.js > autostart.log 2>&1", 0, True
>> "%VBS%" echo   WScript.Sleep 5000
>> "%VBS%" echo Loop
start "" wscript.exe "%VBS%"

set "PORT=3000"
for /f "usebackq tokens=1,* delims==" %%a in (".env") do if /i "%%a"=="PORT" set "PORT=%%b"
set "PORT=%PORT: =%"

echo Starting...
for /l %%i in (1,1,20) do (
  curl -fs -m 2 http://localhost:%PORT%/healthz >nul 2>nul && goto started
  timeout /t 1 >nul
)
echo The assistant did not start. Last lines of autostart.log:
type autostart.log
pause
exit /b 1

:started
echo.
echo Done. From now on the assistant starts by itself when you log in to Windows.
echo Just open this address in the browser (add it to your bookmarks):
echo.
echo     http://localhost:%PORT%
echo.
echo Run this file again after changing .env or downloading a new version.
echo To stop it starting automatically, double-click uninstall-autostart-windows.bat.
start http://localhost:%PORT%
pause
