@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Please install Node.js 24 LTS from https://nodejs.org/
  pause
  exit /b 1
)
node.exe -e "if(Number(process.versions.node.split('.')[0])<24) process.exit(1)"
if errorlevel 1 (
  echo Node.js 24 or newer is required.
  pause
  exit /b 1
)
echo Signal Desk - local preview
echo Keep this window open. Press Ctrl+C to stop.
node.exe server.js
if errorlevel 1 pause
endlocal
