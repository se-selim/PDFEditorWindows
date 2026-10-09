<#
.SYNOPSIS
  Stage the external engines that SKPdfEditor bundles on Windows:
    helpers\qpdf\bin\qpdf.exe              (compress, linearize, repair, AES-256)
    helpers\LibreOffice\program\soffice.exe (Office <-> PDF conversion)

  Run from the repository root before `npm run dist:win`.
  Requires PowerShell 5+ and internet access. LibreOffice is ~350 MB.

.PARAMETER SkipLibreOffice
  Only stage qpdf (smaller installer; Office conversion then needs a user-installed LibreOffice).
#>
param([switch]$SkipLibreOffice, [string]$QpdfVersion = "12.2.0", [string]$LibreOfficeVersion = "25.8.7")

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$helpers = Join-Path $root "helpers"
$tmp = Join-Path $env:TEMP "pdfeditor-helpers"
New-Item -ItemType Directory -Force -Path $helpers, $tmp | Out-Null

# ---- qpdf ------------------------------------------------------------------
$qpdfDir = Join-Path $helpers "qpdf"
if (-not (Test-Path (Join-Path $qpdfDir "bin\qpdf.exe"))) {
  $zip = Join-Path $tmp "qpdf.zip"
  $url = "https://github.com/qpdf/qpdf/releases/download/v$QpdfVersion/qpdf-$QpdfVersion-msvc64.zip"
  Write-Host "Downloading qpdf $QpdfVersion ..."
  Invoke-WebRequest -Uri $url -OutFile $zip
  Expand-Archive -Path $zip -DestinationPath $tmp -Force
  $extracted = Get-ChildItem $tmp -Directory | Where-Object { $_.Name -like "qpdf-*" } | Select-Object -First 1
  if (Test-Path $qpdfDir) { Remove-Item $qpdfDir -Recurse -Force }
  Move-Item $extracted.FullName $qpdfDir
  Write-Host "qpdf staged at $qpdfDir"
} else { Write-Host "qpdf already staged" }

# ---- LibreOffice -----------------------------------------------------------
if (-not $SkipLibreOffice) {
  $loDir = Join-Path $helpers "LibreOffice"
  if (-not (Test-Path (Join-Path $loDir "program\soffice.exe"))) {
    $msi = Join-Path $tmp "LibreOffice.msi"
    $url = "https://download.documentfoundation.org/libreoffice/stable/$LibreOfficeVersion/win/x86_64/LibreOffice_${LibreOfficeVersion}_Win_x86-64.msi"
    Write-Host "Downloading LibreOffice $LibreOfficeVersion (this is large) ..."
    Invoke-WebRequest -Uri $url -OutFile $msi
    $extract = Join-Path $tmp "lo-extract"
    if (Test-Path $extract) { Remove-Item $extract -Recurse -Force }
    Write-Host "Extracting MSI (administrative install, no system changes) ..."
    Start-Process msiexec.exe -ArgumentList "/a `"$msi`" /qn TARGETDIR=`"$extract`"" -Wait
    $program = Get-ChildItem $extract -Recurse -Directory | Where-Object { $_.Name -eq "program" -and (Test-Path (Join-Path $_.FullName "soffice.exe")) } | Select-Object -First 1
    if (-not $program) { throw "soffice.exe not found in extracted MSI" }
    if (Test-Path $loDir) { Remove-Item $loDir -Recurse -Force }
    Move-Item $program.Parent.FullName $loDir
    Write-Host "LibreOffice staged at $loDir"
  } else { Write-Host "LibreOffice already staged" }
}

Write-Host "`nDone. Build the installer with:  npm run dist:win"
