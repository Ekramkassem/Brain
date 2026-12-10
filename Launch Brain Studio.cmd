@echo off
setlocal
set "SCRIPT_DIR=%~dp0"
set "APP_EXE=%SCRIPT_DIR%BrainStudioApp\bin\Release\net8.0-windows\BrainStudioApp.exe"
if exist "%APP_EXE%" (
  start "" "%APP_EXE%"
  exit /b 0
)
where pwsh >nul 2>&1
if %errorlevel%==0 (
  start "" /b pwsh -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%SCRIPT_DIR%Launch-Brain-Studio.ps1"
) else (
  start "" /b powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%SCRIPT_DIR%Launch-Brain-Studio.ps1"
)
endlocal
