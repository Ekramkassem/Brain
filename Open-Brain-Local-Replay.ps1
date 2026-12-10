param([switch] $Import)

$ErrorActionPreference = 'Stop'
$page = Join-Path $PSScriptRoot 'NQ-Brain-Local-Replay.html'
if ($Import) {
    Add-Type -AssemblyName System.Windows.Forms
    $files = foreach ($kind in 'Last','Bid','Ask') {
        $dialog = [Windows.Forms.OpenFileDialog]::new()
        try {
            $dialog.Title = "Select NinjaTrader export for $kind"
            $dialog.Filter = "$kind export (*.$kind.txt)|*.$kind.txt|Text files (*.txt)|*.txt"
            $dialog.InitialDirectory = Join-Path $env:USERPROFILE 'Downloads'
            if ($dialog.ShowDialog() -ne 'OK') { return }
            $dialog.FileName
        } finally {
            $dialog.Dispose()
        }
    }
    & dotnet build -c Release --no-restore (Join-Path $PSScriptRoot 'BrainStandaloneHost\BrainStandaloneHost.csproj')
    if ($LASTEXITCODE -ne 0) { throw 'BrainStandaloneHost build failed. The previous session data is still available.' }
    & node --max-old-space-size=8192 (Join-Path $PSScriptRoot 'nq-run-standalone.cjs') @files
    if ($LASTEXITCODE -ne 0) { throw 'Standalone C# replay import failed. The previous session data is still available.' }
}
Start-Process -FilePath $page
