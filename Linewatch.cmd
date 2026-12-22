@echo off
if not exist "%~dp0app\server\main.js" (
  echo Extract the whole zip first, then open Linewatch.cmd from the extracted folder.
  pause
  exit /b 1
)
set "LWNODE=%~dp0app\node\node.exe"
if exist "%LWNODE%" goto start
set "LWNODE=node"
where node >nul 2>nul
if errorlevel 1 (
  echo Linewatch needs Node.js 20 or newer: https://nodejs.org
  echo Or download the version with Node.js included: https://github.com/LukaLaurent/linewatch/releases/latest
  pause
  exit /b 1
)
:start
"%LWNODE%" --version >nul 2>nul && goto run
echo Windows could not start Node.js, which Linewatch needs.
echo It may be blocked by Windows Security or by your antivirus: "%LWNODE%"
pause
exit /b 1
:run
start "" "%SystemRoot%\System32\conhost.exe" --headless "%LWNODE%" "%~dp0app\server\main.js" %*
