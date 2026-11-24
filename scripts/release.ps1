$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Get-Sha256 {
  param([Parameter(Mandatory = $true)][string]$LiteralPath)

  $algorithm = [Security.Cryptography.SHA256]::Create()
  try {
    $stream = [IO.File]::OpenRead($LiteralPath)
    try {
      return ([BitConverter]::ToString($algorithm.ComputeHash($stream))).Replace('-', '')
    }
    finally {
      $stream.Dispose()
    }
  }
  finally {
    $algorithm.Dispose()
  }
}

$projectRoot = Split-Path -Parent $PSScriptRoot
$distPath = Join-Path $projectRoot 'dist\index.html'
$deliverableName = (-join @([char]0x7ECF, [char]0x7EAC, [char]0x8BB0)) + '.html'
$zipName = (-join @([char]0x7ECF, [char]0x7EAC, [char]0x8BB0)) + '-' +
  (-join @([char]0x79BB, [char]0x7EBF, [char]0x7248)) + '.zip'
$deliverablePath = Join-Path $projectRoot $deliverableName
$readmePath = Join-Path $projectRoot 'README.md'
$architecturePath = Join-Path $projectRoot 'docs\ARCHITECTURE.md'
$installerPath = Join-Path $projectRoot 'scripts\install-local.ps1'
$runtimeFiles = @(
  (Join-Path $projectRoot 'local-runtime\server.mjs'),
  (Join-Path $projectRoot 'local-runtime\vault-core.mjs'),
  (Join-Path $projectRoot 'local-runtime\launch-jingweiji.ps1'),
  (Join-Path $projectRoot 'local-runtime\desktop-launcher.mjs')
)
$zipPath = Join-Path $projectRoot $zipName
$manifestPath = Join-Path $projectRoot 'RELEASE-SHA256.json'
$stagingPath = Join-Path $projectRoot '.release-staging'

Push-Location $projectRoot
try {
  & npm.cmd run verify
  if ($LASTEXITCODE -ne 0) { throw "verify failed with exit code $LASTEXITCODE" }

  $firstBuildHash = Get-Sha256 -LiteralPath $distPath
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw "second build failed with exit code $LASTEXITCODE" }
  $secondBuildHash = Get-Sha256 -LiteralPath $distPath
  if ($firstBuildHash -ne $secondBuildHash) {
    throw "production build is not deterministic: $firstBuildHash != $secondBuildHash"
  }

  Copy-Item -LiteralPath $distPath -Destination $deliverablePath -Force
  $deliverableHash = Get-Sha256 -LiteralPath $deliverablePath
  if ($deliverableHash -ne $secondBuildHash) { throw 'deliverable hash does not match dist/index.html' }

  if (Test-Path -LiteralPath $stagingPath) {
    Remove-Item -LiteralPath $stagingPath -Recurse -Force
  }
  New-Item -ItemType Directory -Path $stagingPath | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $stagingPath 'docs') | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $stagingPath 'scripts') | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $stagingPath 'local-runtime') | Out-Null
  Copy-Item -LiteralPath $deliverablePath, $readmePath -Destination $stagingPath
  Copy-Item -LiteralPath $architecturePath -Destination (Join-Path $stagingPath 'docs\ARCHITECTURE.md')
  Copy-Item -LiteralPath $installerPath -Destination (Join-Path $stagingPath 'scripts\install-local.ps1')
  Copy-Item -LiteralPath $runtimeFiles -Destination (Join-Path $stagingPath 'local-runtime')
  Compress-Archive -Path (Join-Path $stagingPath '*') -DestinationPath $zipPath -CompressionLevel Optimal -Force
  $zipHash = Get-Sha256 -LiteralPath $zipPath

  $runtimeManifest = [ordered]@{}
  foreach ($runtimeFile in $runtimeFiles) {
    $runtimeManifest[(Split-Path -Leaf $runtimeFile)] = [ordered]@{
      bytes = (Get-Item -LiteralPath $runtimeFile).Length
      sha256 = Get-Sha256 -LiteralPath $runtimeFile
    }
  }

  $manifest = [ordered]@{
    schemaVersion = 2
    generatedAt = (Get-Date).ToUniversalTime().ToString('o')
    appVersion = (Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json).version
    html = [ordered]@{
      file = $deliverableName
      bytes = (Get-Item -LiteralPath $deliverablePath).Length
      sha256 = $deliverableHash
    }
    zip = [ordered]@{
      file = $zipName
      bytes = (Get-Item -LiteralPath $zipPath).Length
      sha256 = $zipHash
    }
    installer = [ordered]@{
      file = 'scripts/install-local.ps1'
      bytes = (Get-Item -LiteralPath $installerPath).Length
      sha256 = Get-Sha256 -LiteralPath $installerPath
    }
    localRuntime = $runtimeManifest
    packageLockSha256 = Get-Sha256 -LiteralPath (Join-Path $projectRoot 'package-lock.json')
    deterministicBuild = $true
  }
  [IO.File]::WriteAllText(
    $manifestPath,
    (($manifest | ConvertTo-Json -Depth 5) + [Environment]::NewLine),
    [Text.UTF8Encoding]::new($false)
  )
  Remove-Item -LiteralPath $stagingPath -Recurse -Force
  $manifest | ConvertTo-Json -Depth 5
}
finally {
  if (Test-Path -LiteralPath $stagingPath) {
    Remove-Item -LiteralPath $stagingPath -Recurse -Force
  }
  Pop-Location
}
