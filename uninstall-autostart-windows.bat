@echo off
rem Stop the background assistant and stop it from starting at login.
rem To use it again later, double-click start-windows.bat (or install-autostart-windows.bat).
set "VBS=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\AI-aid-Listening-And-Answering.vbs"
if exist "%VBS%" del "%VBS%"
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'wscript.exe' -and $_.CommandLine -like '*AI-aid-Listening-And-Answering.vbs*') -or ($_.Name -eq 'node.exe' -and $_.CommandLine -like '*--env-file-if-exists=.env server.js*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
if /i "%~1"=="quiet" exit /b 0
echo The assistant has been stopped and will no longer start at login.
pause
