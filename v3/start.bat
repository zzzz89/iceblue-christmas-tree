@echo off
if not exist "%~dp0dist\index.html" (
  echo Build missing. Run npm ci and npm run build.
  pause
  exit /b 1
)
start "" "%~dp0dist\index.html"
