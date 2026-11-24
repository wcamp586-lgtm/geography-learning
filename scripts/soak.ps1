param(
  [ValidateRange(1, 86400)]
  [int]$DurationSeconds = 7800,

  [ValidateRange(1, 3600)]
  [int]$ProbeIntervalSeconds = 30,

  [ValidateRange(1, 3600)]
  [int]$InteractionIntervalSeconds = 90,

  [switch]$DryRun,
  [switch]$Headed,
  [switch]$NoFaults,
  [switch]$FailFast,
  [string]$BrowserExecutable = '',
  [string]$PlaywrightModule = '',
  [string]$Artifact = '',
  [string]$OutputDirectory = ''
)

$ErrorActionPreference = 'Stop'
$scriptDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectDirectory = Split-Path -Parent $scriptDirectory
$runner = Join-Path $scriptDirectory 'soak\run-soak.mjs'

if (-not (Test-Path -LiteralPath $runner -PathType Leaf)) {
  throw "找不到 soak runner：$runner"
}

$arguments = @(
  $runner,
  '--duration', [string]$DurationSeconds,
  '--probe-interval', [string]$ProbeIntervalSeconds,
  '--interaction-interval', [string]$InteractionIntervalSeconds
)

if ($DryRun) {
  $arguments += '--dry-run'
  if (-not $PSBoundParameters.ContainsKey('DurationSeconds')) {
    $durationIndex = [Array]::IndexOf($arguments, '--duration')
    $arguments[$durationIndex + 1] = '90'
  }
  if (-not $PSBoundParameters.ContainsKey('ProbeIntervalSeconds')) {
    $probeIndex = [Array]::IndexOf($arguments, '--probe-interval')
    $arguments[$probeIndex + 1] = '5'
  }
  if (-not $PSBoundParameters.ContainsKey('InteractionIntervalSeconds')) {
    $interactionIndex = [Array]::IndexOf($arguments, '--interaction-interval')
    $arguments[$interactionIndex + 1] = '10'
  }
}
if ($Headed) { $arguments += '--headed' }
if ($NoFaults) { $arguments += '--no-faults' }
if ($FailFast) { $arguments += '--fail-fast' }
if ($BrowserExecutable) { $arguments += @('--browser', $BrowserExecutable) }
if ($PlaywrightModule) { $arguments += @('--playwright-module', $PlaywrightModule) }
if ($Artifact) { $arguments += @('--artifact', $Artifact) }
if ($OutputDirectory) { $arguments += @('--output', $OutputDirectory) }

Write-Host "经纬记 soak：项目=$projectDirectory，持续=$($arguments[[Array]::IndexOf($arguments, '--duration') + 1])秒"
& node @arguments
exit $LASTEXITCODE

