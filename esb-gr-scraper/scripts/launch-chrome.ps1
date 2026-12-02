$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$ProfileDir = Join-Path $ProjectRoot "data\chrome-profile"
if (-not (Test-Path $ProfileDir)) {
  New-Item -ItemType Directory -Path $ProfileDir -Force | Out-Null
}

$ChromePath = "C:\Program Files\Google\Chrome\Application\chrome.exe"
if (-not (Test-Path $ChromePath)) {
  $ChromePath = "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
}
if (-not (Test-Path $ChromePath)) {
  $ChromePath = "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
}

if (-not (Test-Path $ChromePath)) {
  Write-Error "Google Chrome tidak ditemukan. Silakan set CHROME_EXECUTABLE_PATH di .env"
  exit 1
}

$TargetUrl = "https://erp.esb.co.id/report/report-po-payment"
Write-Host "Membuka Google Chrome (CDP 127.0.0.1:9222) -> $TargetUrl ..."
Start-Process -FilePath $ChromePath -ArgumentList @(
  "--remote-debugging-port=9222",
  "--remote-debugging-address=127.0.0.1",
  "--user-data-dir=`"$ProfileDir`"",
  $TargetUrl
)
Write-Host "Chrome dibuka. Silakan login ESB dan pastikan berada di halaman Report PO Payment."
