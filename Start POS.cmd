@echo off
setlocal
cd /d "%~dp0"
node script/start-local.mjs
if errorlevel 1 (
  echo The POS could not start. Check the message above.
  pause
  exit /b 1
)
start "" "http://127.0.0.1:5020/staff"
