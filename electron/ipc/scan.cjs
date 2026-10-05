// Scanning from real scanners through Windows Image Acquisition (WIA).
//
// WIA is a COM API every Windows scanner driver (and every network scanner
// that speaks eSCL/AirScan) exposes. It is driven from PowerShell so the app
// needs no native module. Settings reach the script through environment
// variables, never by splicing text into the script, and pages are written as
// image files into a fresh temporary folder that the renderer reads back.
const { ipcMain, app } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const isWin = process.platform === 'win32';

// WIA property IDs and constants
const COMMON = String.raw`
$ErrorActionPreference = 'Stop'
function Set-Prop($props, $id, $value) { foreach ($p in $props) { if ($p.PropertyID -eq $id) { try { $p.Value = $value } catch { } } } }
function Get-Prop($props, $id) { foreach ($p in $props) { if ($p.PropertyID -eq $id) { return $p.Value } } return $null }
`;

const LIST = COMMON + String.raw`
$dm = New-Object -ComObject WIA.DeviceManager
$out = @()
foreach ($info in $dm.DeviceInfos) {
  if ($info.Type -ne 1) { continue }            # 1 = scanner
  $out += [pscustomobject]@{ id = $info.DeviceID; name = [string]$info.Properties.Item('Name').Value }
}
ConvertTo-Json -Compress -InputObject @($out)
`;

// what one scanner can do: flatbed, feeder, duplex (asked when it is chosen)
const CAPS = COMMON + String.raw`
$dm = New-Object -ComObject WIA.DeviceManager
$info = $null
foreach ($d in $dm.DeviceInfos) { if ($d.DeviceID -eq $env:SCAN_DEVICE) { $info = $d } }
if (-not $info) { throw 'SCANNER_NOT_FOUND' }
$caps = 0
try { $dev = $info.Connect(); $caps = [int](Get-Prop $dev.Properties 3086) } catch { throw 'OFFLINE' }
ConvertTo-Json -Compress -InputObject ([pscustomobject]@{
  feeder = [bool]($caps -band 1); flatbed = [bool](($caps -band 2) -or $caps -eq 0); duplex = [bool]($caps -band 4); known = [bool]($caps -ne 0)
})
`;

const ACQUIRE = COMMON + String.raw`
$dm = New-Object -ComObject WIA.DeviceManager
$info = $null
foreach ($d in $dm.DeviceInfos) { if ($d.DeviceID -eq $env:SCAN_DEVICE) { $info = $d } }
if (-not $info) { throw 'SCANNER_NOT_FOUND' }
$dev = $info.Connect()
$feeder = $env:SCAN_SOURCE -eq 'feeder'
$handling = if ($feeder) { 1 } else { 2 }
if ($feeder -and $env:SCAN_DUPLEX -eq '1') { $handling = 5 }
Set-Prop $dev.Properties 3088 $handling             # document handling select
Set-Prop $dev.Properties 3096 1                     # pages per transfer
$item = $dev.Items.Item(1)
$dpi = [int]$env:SCAN_DPI
$intent = switch ($env:SCAN_MODE) { 'gray' { 2 } 'bw' { 4 } default { 1 } }
Set-Prop $item.Properties 6146 $intent              # current intent
Set-Prop $item.Properties 6147 $dpi                 # horizontal resolution
Set-Prop $item.Properties 6148 $dpi                 # vertical resolution
$fmt = if ($env:SCAN_MODE -eq 'color') { '{B96B3CAE-0728-11D3-9D7B-0000F81EF32E}' } else { '{B96B3CAF-0728-11D3-9D7B-0000F81EF32E}' }
$ext = if ($env:SCAN_MODE -eq 'color') { 'jpg' } else { 'png' }
$files = @()
$n = 0
while ($true) {
  try { $img = $item.Transfer($fmt) }
  catch {
    $code = $_.Exception.HResult
    # 0x80210003: the feeder is empty — the normal end of a feeder scan
    if ($feeder -and $n -gt 0 -and ($code -eq -2145320957)) { break }
    if ($code -eq -2145320957) { throw 'FEEDER_EMPTY' }
    if ($code -eq -2145320958) { throw 'PAPER_JAM' }
    if ($code -eq -2145320954) { throw 'DEVICE_BUSY' }
    if ($code -eq -2145320938) { throw 'COVER_OPEN' }
    if ($code -eq -2145320955) { throw 'OFFLINE' }
    throw
  }
  if ($img.FormatID -ne $fmt) {
    # drivers may ignore the requested format (often returning a bitmap); convert it
    $ip = New-Object -ComObject WIA.ImageProcess
    $ip.Filters.Add($ip.FilterInfos.Item('Convert').FilterID)
    # set inline: values passed through a function arrive wrapped and COM rejects them
    foreach ($p in $ip.Filters.Item(1).Properties) {
      if ($p.Name -eq 'FormatID') { $p.Value = [string]$fmt }
      if ($p.Name -eq 'Quality' -and $ext -eq 'jpg') { $p.Value = [int]88 }
    }
    $img = $ip.Apply($img)
  }
  $n++
  $file = Join-Path $env:SCAN_OUT ('page-{0:D3}.{1}' -f $n, $ext)
  $img.SaveFile($file)
  $files += $file
  if (-not $feeder) { break }
  if ($n -ge 500) { break }
}
ConvertTo-Json -Compress -InputObject @($files)
`;

const DIALOG = COMMON + String.raw`
$dlg = New-Object -ComObject WIA.CommonDialog
# device type scanner, unspecified intent, minimise size = false, always show device picker
$img = $dlg.ShowAcquireImage(1, 0, 0, '{B96B3CAE-0728-11D3-9D7B-0000F81EF32E}', $false, $true, $false)
if (-not $img) { ConvertTo-Json -Compress -InputObject @(); exit 0 }
$file = Join-Path $env:SCAN_OUT 'page-001.jpg'
$img.SaveFile($file)
ConvertTo-Json -Compress -InputObject @($file)
`;

const FRIENDLY = {
  SCANNER_NOT_FOUND: 'That scanner is no longer available. Check it is switched on and connected, then refresh the list.',
  FEEDER_EMPTY: 'The document feeder is empty. Load the pages, or scan from the glass instead.',
  PAPER_JAM: 'The scanner reports a paper jam.',
  DEVICE_BUSY: 'The scanner is busy. Wait for it to finish, then try again.',
  COVER_OPEN: 'The scanner cover is open.',
  OFFLINE: 'The scanner is offline. Check it is switched on and connected.',
};

function powershell(script, env, timeout) {
  return new Promise((resolve, reject) => {
    if (!isWin) { reject(new Error('Scanning is available on Windows.')); return; }
    // run as a script file: Windows PowerShell mishandles multi-line scripts
    // given on stdin or as an encoded command (COM calls silently return nothing)
    const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'pdfeditor-wia-'));
    const file = path.join(dir, 'scan.ps1');
    fs.writeFileSync(file, `﻿${script}`, 'utf8');
    const cleanup = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} };
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], {
      env: { ...process.env, ...env }, windowsHide: true,
    });
    let out = '', err = '';
    const timer = setTimeout(() => { try { child.kill(); } catch {} reject(new Error('The scanner did not respond in time.')); }, timeout);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); cleanup(); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      cleanup();
      const known = Object.keys(FRIENDLY).find((k) => err.includes(k) || out.includes(k));
      if (known) { reject(new Error(FRIENDLY[known])); return; }
      if (code !== 0) { reject(new Error(`Scanning failed: ${(err || out).split('\n').find((l) => l.trim()) || `exit ${code}`}`)); return; }
      const last = out.trim().split(/\r?\n/).pop() || '[]';
      try { resolve(JSON.parse(last)); } catch { reject(new Error('The scanner returned an unreadable answer.')); }
    });
  });
}

function freshFolder() {
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'pdfeditor-scan-'));
  return dir;
}

async function readPages(files) {
  const out = [];
  for (const f of files || []) {
    out.push({ bytes: fs.readFileSync(f), type: /\.png$/i.test(f) ? 'png' : 'jpg' });
    try { fs.unlinkSync(f); } catch { /* temp file */ }
  }
  return out;
}

function register() {
  ipcMain.handle('scan:list', async () => {
    const list = await powershell(LIST, {}, 60000);
    return (Array.isArray(list) ? list : [list]).filter(Boolean);
  });

  ipcMain.handle('scan:caps', async (_e, deviceId) => powershell(CAPS, { SCAN_DEVICE: String(deviceId || '') }, 90000));

  ipcMain.handle('scan:acquire', async (_e, { deviceId, dpi = 300, mode = 'color', source = 'flatbed', duplex = false } = {}) => {
    const dir = freshFolder();
    try {
      const files = await powershell(ACQUIRE, {
        SCAN_DEVICE: String(deviceId || ''), SCAN_DPI: String(Math.max(75, Math.min(1200, Number(dpi) || 300))),
        SCAN_MODE: ['color', 'gray', 'bw'].includes(mode) ? mode : 'color',
        SCAN_SOURCE: source === 'feeder' ? 'feeder' : 'flatbed', SCAN_DUPLEX: duplex ? '1' : '0', SCAN_OUT: dir,
      }, source === 'feeder' ? 30 * 60000 : 5 * 60000);
      return { pages: await readPages(Array.isArray(files) ? files : [files]), dpi: Number(dpi) || 300 };
    } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
  });

  ipcMain.handle('scan:dialog', async () => {
    const dir = freshFolder();
    try {
      const files = await powershell(DIALOG, { SCAN_OUT: dir }, 10 * 60000);
      return { pages: await readPages(Array.isArray(files) ? files : [files].filter(Boolean)) };
    } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
  });
}

module.exports = { register, _scripts: { LIST, CAPS, ACQUIRE, DIALOG } };
