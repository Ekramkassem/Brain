@echo off
if /I "%~1"=="import" goto import
if /I "%~1"=="rebuild" goto rebuild
choice /C RIB /M "R: open saved replay, I: import Last/Bid/Ask files, B: rebuild everything from exports"
if errorlevel 3 goto rebuild
if errorlevel 2 goto import
start "" "%~dp0NQ-Brain-Local-Replay.html"
exit /b

:rebuild
dotnet build -c Release "%~dp0BrainStandaloneHost\BrainStandaloneHost.csproj" || (pause & exit /b 1)
node --max-old-space-size=8192 "%~dp0nq-run-standalone.cjs" || (pause & exit /b 1)
start "" "%~dp0NQ-Brain-Local-Replay.html"
exit /b

:import
where pwsh >nul 2>nul && (
  pwsh -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0Open-Brain-Local-Replay.ps1" -Import
) || (
  powershell -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0Open-Brain-Local-Replay.ps1" -Import
)
if errorlevel 1 pause
