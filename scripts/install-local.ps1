param(
  [string]$InstallRoot = '',
  [switch]$CreateDesktopShortcut
)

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

function Assert-ChildPath {
  param(
    [Parameter(Mandatory = $true)][string]$Parent,
    [Parameter(Mandatory = $true)][string]$Child
  )
  $parentFull = [IO.Path]::GetFullPath($Parent).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  $childFull = [IO.Path]::GetFullPath($Child)
  if (-not $childFull.StartsWith($parentFull, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Path is outside install root: $childFull"
  }
}

$projectRoot = Split-Path -Parent $PSScriptRoot
$appName = -join @([char]0x7ECF, [char]0x7EAC, [char]0x8BB0)
$dataName = -join @([char]0x4E2A, [char]0x4EBA, [char]0x6570, [char]0x636E)
$deliverableName = $appName + '.html'
$shortcutName = $appName + '.lnk'
if (-not $InstallRoot) {
  $InstallRoot = Join-Path ([Environment]::GetFolderPath('MyDocuments')) $appName
}
$InstallRoot = [IO.Path]::GetFullPath($InstallRoot)

$sourceHtml = Join-Path $projectRoot $deliverableName
$sourceServer = Join-Path $projectRoot 'local-runtime\server.mjs'
$sourceCore = Join-Path $projectRoot 'local-runtime\vault-core.mjs'
$sourceLauncher = Join-Path $projectRoot 'local-runtime\launch-jingweiji.ps1'
$sourceDesktopLauncher = Join-Path $projectRoot 'local-runtime\desktop-launcher.mjs'
$sourceReadme = Join-Path $projectRoot 'README.md'
$sourceArchitecture = Join-Path $projectRoot 'docs\ARCHITECTURE.md'
foreach ($required in @($sourceHtml, $sourceServer, $sourceCore, $sourceLauncher, $sourceDesktopLauncher, $sourceReadme, $sourceArchitecture)) {
  if (-not (Test-Path -LiteralPath $required)) { throw "Missing install source: $required" }
}

[IO.Directory]::CreateDirectory($InstallRoot) | Out-Null
$runtimeDir = Join-Path $InstallRoot 'runtime'
$docsDir = Join-Path $InstallRoot 'docs'
$dataDir = Join-Path $InstallRoot $dataName
[IO.Directory]::CreateDirectory($runtimeDir) | Out-Null
[IO.Directory]::CreateDirectory($docsDir) | Out-Null
[IO.Directory]::CreateDirectory($dataDir) | Out-Null

$destHtml = Join-Path $InstallRoot $deliverableName
$destServer = Join-Path $InstallRoot 'server.mjs'
$destCore = Join-Path $InstallRoot 'vault-core.mjs'
$destLauncher = Join-Path $InstallRoot 'launch-jingweiji.ps1'
$destDesktopLauncher = Join-Path $InstallRoot 'desktop-launcher.mjs'
$destReadme = Join-Path $InstallRoot 'README.md'
$destArchitecture = Join-Path $docsDir 'ARCHITECTURE.md'
Copy-Item -LiteralPath $sourceHtml -Destination $destHtml -Force
Copy-Item -LiteralPath $sourceServer -Destination $destServer -Force
Copy-Item -LiteralPath $sourceCore -Destination $destCore -Force
Copy-Item -LiteralPath $sourceLauncher -Destination $destLauncher -Force
Copy-Item -LiteralPath $sourceDesktopLauncher -Destination $destDesktopLauncher -Force
Copy-Item -LiteralPath $sourceReadme -Destination $destReadme -Force
Copy-Item -LiteralPath $sourceArchitecture -Destination $destArchitecture -Force

$nodeSource = (Get-Command node -ErrorAction Stop).Source
$nodeDest = Join-Path $runtimeDir 'node.exe'
Assert-ChildPath -Parent $InstallRoot -Child $nodeDest
if (Test-Path -LiteralPath $nodeDest) {
  if ((Get-Sha256 -LiteralPath $nodeDest) -ne (Get-Sha256 -LiteralPath $nodeSource)) {
    [IO.File]::Delete($nodeDest)
  }
}
if (-not (Test-Path -LiteralPath $nodeDest)) {
  try {
    New-Item -ItemType HardLink -Path $nodeDest -Target $nodeSource -ErrorAction Stop | Out-Null
  }
  catch {
    Copy-Item -LiteralPath $nodeSource -Destination $nodeDest -Force
  }
}

$package = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json
$installInfo = [ordered]@{
  schemaVersion = 1
  appId = 'jingweiji-local-vault'
  appVersion = $package.version
  installedAt = (Get-Date).ToUniversalTime().ToString('o')
  installRoot = $InstallRoot
  dataRoot = $dataDir
  url = 'http://127.0.0.1:17688/'
  htmlSha256 = Get-Sha256 -LiteralPath $destHtml
  serverSha256 = Get-Sha256 -LiteralPath $destServer
  vaultCoreSha256 = Get-Sha256 -LiteralPath $destCore
  desktopLauncherSha256 = Get-Sha256 -LiteralPath $destDesktopLauncher
  nodeSha256 = Get-Sha256 -LiteralPath $nodeDest
  nodeVersion = (& $nodeDest --version)
}
[IO.File]::WriteAllText(
  (Join-Path $InstallRoot 'install-info.json'),
  (($installInfo | ConvertTo-Json -Depth 5) + [Environment]::NewLine),
  [Text.UTF8Encoding]::new($false)
)

$shortcutPath = $null
if ($CreateDesktopShortcut) {
  $desktop = [Environment]::GetFolderPath('Desktop')
  $shortcutPath = Join-Path $desktop $shortcutName
  $cmdPath = "$env:SystemRoot\System32\cmd.exe"
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = $cmdPath
  $shortcut.Arguments = "/d /c `"`"$nodeDest`" `"$destDesktopLauncher`"`""
  $shortcut.WorkingDirectory = $InstallRoot
  $shortcut.Description = 'Jingweiji local learning app with durable computer backups'
  $shortcut.IconLocation = "$env:SystemRoot\System32\imageres.dll,109"
  $shortcut.WindowStyle = 7
  $shortcut.Save()
  Start-Sleep -Milliseconds 150
  if (-not (Test-Path -LiteralPath $shortcutPath)) {
    throw "Desktop shortcut was not written: $shortcutPath"
  }
  $savedShortcut = $shell.CreateShortcut($shortcutPath)
  if ($savedShortcut.TargetPath -ne $cmdPath -or $savedShortcut.WorkingDirectory -ne $InstallRoot) {
    throw 'Desktop shortcut verification failed.'
  }
}

[ordered]@{
  ok = $true
  installRoot = $InstallRoot
  dataRoot = $dataDir
  shortcut = $shortcutPath
  launcher = $destDesktopLauncher
  html = $destHtml
  url = 'http://127.0.0.1:17688/'
  appVersion = $package.version
  htmlSha256 = $installInfo.htmlSha256
  nodeVersion = $installInfo.nodeVersion
} | ConvertTo-Json -Depth 5
