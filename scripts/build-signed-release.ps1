$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

if ([string]::IsNullOrWhiteSpace($env:CSC_LINK)) {
  throw "CSC_LINK is required for a signed ATLAS Shell release."
}
if ([string]::IsNullOrWhiteSpace($env:CSC_KEY_PASSWORD)) {
  throw "CSC_KEY_PASSWORD is required for a signed ATLAS Shell release."
}
if ([string]::IsNullOrWhiteSpace($env:ATLAS_UPDATE_URL) -or -not $env:ATLAS_UPDATE_URL.StartsWith("https://", [StringComparison]::OrdinalIgnoreCase)) {
  throw "ATLAS_UPDATE_URL must be an HTTPS generic update feed."
}

npm run native:publish
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npx electron-builder --win nsis --publish never "--config.publish.provider=generic" "--config.publish.url=$env:ATLAS_UPDATE_URL"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$root = Split-Path -Parent $PSScriptRoot
$installer = Get-ChildItem -LiteralPath (Join-Path $root "dist") -Filter "ATLAS Shell-*-setup.exe" |
  Sort-Object LastWriteTimeUtc -Descending |
  Select-Object -First 1
if (-not $installer) { throw "Signed installer artifact was not found." }
$signature = Get-AuthenticodeSignature -LiteralPath $installer.FullName
if ($signature.Status -ne "Valid") {
  throw "Release signature validation failed: $($signature.Status)"
}
if (-not (Test-Path -LiteralPath (Join-Path $root "dist\latest.yml"))) {
  throw "The signed release did not produce dist\latest.yml."
}

Write-Host "Signed ATLAS Shell release verified."
