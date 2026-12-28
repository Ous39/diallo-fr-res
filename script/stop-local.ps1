# Stop only a laptop development server that owns this project's esbuild worker.
# This must work even when npm ci has already removed the local dependencies.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$binary = Join-Path $root 'node_modules\@esbuild\win32-x64\esbuild.exe'
function Get-LocalPosWorker {
    Get-Process -Name esbuild -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -eq $binary }
}

$listeners = @(Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -eq 5020 })
if ($listeners.Count -eq 0) {
    if (Get-LocalPosWorker) { throw 'A build is still using esbuild. Let it finish before reinstalling.' }
    Write-Output 'The local POS is already stopped.'
    exit 0
}
$owners = @($listeners.OwningProcess | Sort-Object -Unique)
if ($owners.Count -ne 1 -or ($listeners | Where-Object { $_.LocalAddress -notin @('127.0.0.1','::1') })) {
    throw 'Unexpected listener on port 5020. No process was stopped.'
}
$serverId = $owners[0]
$server = Get-CimInstance Win32_Process -Filter "ProcessId=$serverId"
$workers = @(Get-LocalPosWorker)
$children = Get-CimInstance Win32_Process -Filter "ParentProcessId=$serverId AND Name='esbuild.exe'"
$owned = @($children | Where-Object { $_.ExecutablePath -eq $binary })
if ($server.Name -ne 'node.exe' -or $server.CommandLine -notmatch 'server[\\/]index\.ts"?\s*$' -or
    !$owned.Count -or ($workers | Where-Object { $_.Id -notin $owned.ProcessId })) {
    throw 'Cannot verify the POS and its workers. Close the development terminal or finish other builds first.'
}
$health = Invoke-RestMethod -Uri 'http://127.0.0.1:5020/healthz' -MaximumRedirection 0 -TimeoutSec 5
if ($health.status -ne 'ok' -or $health.release -notlike '1.0.0-rc.*') {
    throw 'Unrecognized service on port 5020. No process was stopped.'
}
Stop-Process -Id $serverId -ErrorAction Stop
for ($attempt = 0; $attempt -lt 50; $attempt++) {
    Start-Sleep -Milliseconds 200
    if (!(Get-LocalPosWorker) -and !(Get-Process -Id $serverId -ErrorAction SilentlyContinue)) {
        Write-Output 'Local POS stopped. The esbuild workers have exited.'
        exit 0
    }
}
throw 'The POS or esbuild is still closing. Wait and retry before installing.'
