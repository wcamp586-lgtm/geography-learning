$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$appRoot = $PSScriptRoot
$nodePath = Join-Path $appRoot 'runtime\node.exe'
$serverPath = Join-Path $appRoot 'server.mjs'
$healthUrl = 'http://127.0.0.1:17688/api/health'
$appUrl = 'http://127.0.0.1:17688/'

function Test-JingweijiServer {
  try {
    $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 1
    return $health.ok -eq $true -and $health.appId -eq 'jingweiji-local-vault'
  }
  catch {
    return $false
  }
}

if (-not (Test-Path -LiteralPath $nodePath)) {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show(
    'Jingweiji runtime is missing. Please run the local installer again.',
    'Jingweiji',
    'OK',
    'Error'
  ) | Out-Null
  exit 1
}

if (-not (Test-JingweijiServer)) {
  Start-Process -FilePath $nodePath -ArgumentList @($serverPath) -WorkingDirectory $appRoot -WindowStyle Hidden
  $ready = $false
  for ($attempt = 0; $attempt -lt 40; $attempt += 1) {
    Start-Sleep -Milliseconds 250
    if (Test-JingweijiServer) {
      $ready = $true
      break
    }
  }
  if (-not $ready) {
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show(
      'Jingweiji could not start its local data service. Port 17688 may be in use.',
      'Jingweiji',
      'OK',
      'Error'
    ) | Out-Null
    exit 2
  }
}

Start-Process $appUrl

