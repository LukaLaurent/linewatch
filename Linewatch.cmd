@echo off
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
start "" "%SystemRoot%\System32\conhost.exe" --headless "%LWNODE%" "%~dp0app\server\main.js" %*
