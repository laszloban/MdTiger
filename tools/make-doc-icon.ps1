# Draws the document icon of .md / .markdown files (a page with the tiger and an "MD" band) and writes
# src-tauri/icons/document.ico (PNG frames, 16..256 px). Run it again only when assets/icon/Tiger.png changes.
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$tiger = [System.Drawing.Image]::FromFile((Join-Path $root 'assets\icon\Tiger.png'))
$out = Join-Path $root 'src-tauri\icons\document.ico'
$sizes = 16, 24, 32, 48, 64, 128, 256

function New-Frame([int]$s) {
  $bmp = New-Object System.Drawing.Bitmap $s, $s, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.InterpolationMode = 'HighQualityBicubic'
  $g.Clear([System.Drawing.Color]::Transparent)
  $x0 = 0.16 * $s; $y0 = 0.03 * $s; $w = 0.68 * $s; $h = 0.94 * $s; $f = 0.22 * $s
  $page = New-Object 'System.Drawing.PointF[]' 6
  $page[0] = New-Object System.Drawing.PointF $x0, $y0
  $page[1] = New-Object System.Drawing.PointF ($x0 + $w - $f), $y0
  $page[2] = New-Object System.Drawing.PointF ($x0 + $w), ($y0 + $f)
  $page[3] = New-Object System.Drawing.PointF ($x0 + $w), ($y0 + $h)
  $page[4] = New-Object System.Drawing.PointF $x0, ($y0 + $h)
  $page[5] = New-Object System.Drawing.PointF $x0, $y0
  $fill = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 250, 246, 238))
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 122, 92, 62)), ([Math]::Max(1.0, $s / 40.0))
  $g.FillPolygon($fill, $page)
  $g.DrawPolygon($pen, $page)
  # Folded corner.
  $fold = New-Object 'System.Drawing.PointF[]' 3
  $fold[0] = $page[1]
  $fold[1] = New-Object System.Drawing.PointF ($x0 + $w - $f), ($y0 + $f)
  $fold[2] = $page[2]
  $foldBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 226, 214, 196))
  $g.FillPolygon($foldBrush, $fold)
  $g.DrawPolygon($pen, $fold)
  # Orange band with MD (readable from 32 px up).
  $bandH = 0.24 * $s
  $bandY = $y0 + $h - $bandH
  $band = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 187, 79, 21))
  $g.FillRectangle($band, [single]($x0 + $pen.Width / 2), [single]$bandY, [single]($w - $pen.Width), [single]($bandH - $pen.Width / 2))
  if ($s -ge 32) {
    $font = New-Object System.Drawing.Font 'Segoe UI', ([single]($bandH * 0.52)), ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment = 'Center'; $sf.LineAlignment = 'Center'
    $rect = New-Object System.Drawing.RectangleF $x0, $bandY, $w, $bandH
    $g.TextRenderingHint = 'AntiAliasGridFit'
    $g.DrawString('MD', $font, [System.Drawing.Brushes]::White, $rect, $sf)
  }
  # The tiger above the band.
  $areaTop = $y0 + $f * 0.7
  $areaH = $bandY - $areaTop - 0.02 * $s
  $t = [Math]::Min($w * 0.78, $areaH)
  $g.DrawImage($tiger, [single]($x0 + ($w - $t) / 2), [single]($areaTop + ($areaH - $t) / 2), [single]$t, [single]$t)
  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  , $ms.ToArray()
}

$frames = foreach ($s in $sizes) { , (New-Frame $s) }
$fs = [System.IO.File]::Create($out)
$bw = New-Object System.IO.BinaryWriter $fs
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $s = $sizes[$i]; $data = $frames[$i]
  $dim = if ($s -ge 256) { 0 } else { $s }
  $bw.Write([byte]$dim); $bw.Write([byte]$dim); $bw.Write([byte]0); $bw.Write([byte]0)
  $bw.Write([uint16]1); $bw.Write([uint16]32); $bw.Write([uint32]$data.Length); $bw.Write([uint32]$offset)
  $offset += $data.Length
}
foreach ($data in $frames) { $bw.Write($data) }
$bw.Dispose(); $fs.Dispose(); $tiger.Dispose()
Write-Host "wrote $out"
