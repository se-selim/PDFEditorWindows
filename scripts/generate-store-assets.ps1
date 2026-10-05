$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$projectRoot = Split-Path -Parent $PSScriptRoot
$assetRoot = Join-Path $projectRoot 'build/appx'
New-Item -ItemType Directory -Force -Path $assetRoot | Out-Null
$source = [System.Drawing.Image]::FromFile((Join-Path $projectRoot 'build/icon.png'))
try {
    $assets = @(
        @{ Name = 'StoreLogo.png'; Width = 50; Height = 50 },
        @{ Name = 'Square44x44Logo.png'; Width = 44; Height = 44 },
        @{ Name = 'Square150x150Logo.png'; Width = 150; Height = 150 },
        @{ Name = 'Wide310x150Logo.png'; Width = 310; Height = 150 }
    )
    foreach ($asset in $assets) {
        $bitmap = New-Object System.Drawing.Bitmap($asset.Width, $asset.Height)
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        try {
            $graphics.Clear([System.Drawing.Color]::Transparent)
            $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
            $size = [int]([Math]::Min($asset.Width, $asset.Height) * 0.85)
            $scale = $size / [Math]::Max($source.Width, $source.Height)
            $width = [int]($source.Width * $scale)
            $height = [int]($source.Height * $scale)
            $rect = New-Object System.Drawing.Rectangle([int](($asset.Width - $width) / 2), [int](($asset.Height - $height) / 2), $width, $height)
            $graphics.DrawImage($source, $rect)
            $bitmap.Save((Join-Path $assetRoot $asset.Name), [System.Drawing.Imaging.ImageFormat]::Png)
        } finally { $graphics.Dispose(); $bitmap.Dispose() }
    }
} finally { $source.Dispose() }
Write-Host 'Generated Store assets from build/icon.png.'
