param(
  [int]$Port = 4190
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$url = "http://127.0.0.1:$Port"

function Test-ServerReady {
  try {
    $r = Invoke-RestMethod -Uri "$url/api/health" -TimeoutSec 2
    return [bool]$r.ok
  } catch {
    return $false
  }
}

# Build C# host if missing
$hostExe = Join-Path $root 'BrainStandaloneHost\bin\Release\net8.0-windows\BrainStandaloneHost.exe'
if (-not (Test-Path $hostExe)) {
  Write-Host 'Building BrainStandaloneHost (Release)...'
  Push-Location $root
  & dotnet build 'BrainStandaloneHost\BrainStandaloneHost.csproj' -c Release
  Pop-Location
}

# Start backend server silently if not already listening
if (-not (Test-ServerReady)) {
  $env:BRAIN_PORT = "$Port"
  Start-Process -FilePath 'node' -ArgumentList @('nq-brain-server.cjs') -WorkingDirectory $root -WindowStyle Hidden
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 250
    if (Test-ServerReady) { break }
  }
}

if (-not (Test-ServerReady)) {
  Write-Error "Failed to start OrderFlow Brain Studio server on $url"
  exit 1
}

# Open in borderless desktop app mode (Edge or Chrome), fallback to default browser
$browsers = @(
  "$env:ProgramFiles(x86)\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "$env:ProgramFiles(x86)\Google\Chrome\Application\chrome.exe"
)
$exe = $browsers | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($exe) {
  Start-Process -FilePath $exe -ArgumentList @("--app=$url", "--window-size=1520,920")
} else {
  Start-Process $url
}
