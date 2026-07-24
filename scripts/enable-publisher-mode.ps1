$ErrorActionPreference = "Stop"

$sourceRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$settingsRoot = Join-Path $env:APPDATA "ATLAS Shell"
$configPath = Join-Path $settingsRoot "publisher-mode.json"
$temporaryPath = "$configPath.tmp"

New-Item -ItemType Directory -Force -Path $settingsRoot | Out-Null
@{
  sourceRoot = $sourceRoot
} | ConvertTo-Json | Set-Content -LiteralPath $temporaryPath -Encoding UTF8
Move-Item -LiteralPath $temporaryPath -Destination $configPath -Force

Write-Host "ATLAS Shell Publisher Mode enabled for this Windows account."
Write-Host "Source root: $sourceRoot"
