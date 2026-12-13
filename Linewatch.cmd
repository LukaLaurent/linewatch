@echo off
where node >nul 2>nul
if errorlevel 1 (
  echo Linewatch needs Node.js 20 or newer: https://nodejs.org
  pause
  exit /b 1
)
start "" "%SystemRoot%\System32\conhost.exe" --headless node "%~dp0app\server\main.js" %*
