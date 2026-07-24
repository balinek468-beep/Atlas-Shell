param(
  [string]$OutputDirectory = (Join-Path $PSScriptRoot "..\assets")
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$sizes = @(16, 24, 32, 48, 64, 128, 256)
$sizeDirectory = Join-Path $OutputDirectory "icon-sizes"
New-Item -ItemType Directory -Force -Path $sizeDirectory | Out-Null

function New-RoundedRectanglePath([System.Drawing.RectangleF]$rect, [float]$radius) {
  $path = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $diameter = $radius * 2
  $arc = [System.Drawing.RectangleF]::new($rect.X, $rect.Y, $diameter, $diameter)
  $path.AddArc($arc, 180, 90)
  $arc.X = $rect.Right - $diameter
  $path.AddArc($arc, 270, 90)
  $arc.Y = $rect.Bottom - $diameter
  $path.AddArc($arc, 0, 90)
  $arc.X = $rect.X
  $path.AddArc($arc, 90, 90)
  $path.CloseFigure()
  return $path
}

$pngFiles = @()
foreach ($size in $sizes) {
  $bitmap = [System.Drawing.Bitmap]::new($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $graphics.Clear([System.Drawing.Color]::Transparent)

  $margin = [Math]::Max(1.0, $size * 0.035)
  $bounds = [System.Drawing.RectangleF]::new($margin, $margin, $size - (2 * $margin), $size - (2 * $margin))
  $radius = $size * 0.22
  $shape = New-RoundedRectanglePath $bounds $radius
  $background = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
    $bounds,
    [System.Drawing.Color]::FromArgb(255, 24, 25, 27),
    [System.Drawing.Color]::FromArgb(255, 5, 6, 7),
    52.0
  )
  $graphics.FillPath($background, $shape)
  $border = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(95, 241, 228, 200), [Math]::Max(1.0, $size * 0.018))
  $graphics.DrawPath($border, $shape)

  $stroke = [Math]::Max(1.5, $size * 0.075)
  $markPen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(255, 246, 243, 236), $stroke)
  $markPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $markPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $markPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $left = [System.Drawing.PointF]::new($size * 0.25, $size * 0.75)
  $apex = [System.Drawing.PointF]::new($size * 0.50, $size * 0.23)
  $right = [System.Drawing.PointF]::new($size * 0.75, $size * 0.75)
  $graphics.DrawLines($markPen, [System.Drawing.PointF[]]@($left, $apex, $right))
  $crossPen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(230, 241, 228, 200), [Math]::Max(1.0, $size * 0.055))
  $crossPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $crossPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $graphics.DrawLine($crossPen, $size * 0.37, $size * 0.58, $size * 0.63, $size * 0.58)
  $nodeBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 241, 228, 200))
  $nodeSize = [Math]::Max(1.5, $size * 0.075)
  $graphics.FillEllipse($nodeBrush, ($size - $nodeSize) / 2, $size * 0.76, $nodeSize, $nodeSize)

  $pngPath = Join-Path $sizeDirectory "atlas-shell-$size.png"
  $bitmap.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $pngFiles += $pngPath

  $nodeBrush.Dispose()
  $crossPen.Dispose()
  $markPen.Dispose()
  $border.Dispose()
  $background.Dispose()
  $shape.Dispose()
  $graphics.Dispose()
  $bitmap.Dispose()
}

Copy-Item -Force (Join-Path $sizeDirectory "atlas-shell-256.png") (Join-Path $OutputDirectory "atlas-shell-icon.png")

$icoPath = Join-Path $OutputDirectory "atlas-shell.ico"
$images = @()
foreach ($pngFile in $pngFiles) {
  $source = [System.Drawing.Bitmap]::FromFile($pngFile)
  $memory = [System.IO.MemoryStream]::new()
  $dibWriter = [System.IO.BinaryWriter]::new($memory)
  try {
    $width = $source.Width
    $height = $source.Height
    $pixelBytes = $width * $height * 4
    $maskStride = [Math]::Ceiling($width / 32.0) * 4
    $dibWriter.Write([UInt32]40)
    $dibWriter.Write([Int32]$width)
    $dibWriter.Write([Int32]($height * 2))
    $dibWriter.Write([UInt16]1)
    $dibWriter.Write([UInt16]32)
    $dibWriter.Write([UInt32]0)
    $dibWriter.Write([UInt32]$pixelBytes)
    $dibWriter.Write([Int32]0)
    $dibWriter.Write([Int32]0)
    $dibWriter.Write([UInt32]0)
    $dibWriter.Write([UInt32]0)
    for ($y = $height - 1; $y -ge 0; $y--) {
      for ($x = 0; $x -lt $width; $x++) {
        $pixel = $source.GetPixel($x, $y)
        $dibWriter.Write([Byte]$pixel.B)
        $dibWriter.Write([Byte]$pixel.G)
        $dibWriter.Write([Byte]$pixel.R)
        $dibWriter.Write([Byte]$pixel.A)
      }
    }
    for ($index = 0; $index -lt ($maskStride * $height); $index++) { $dibWriter.Write([Byte]0) }
    $dibWriter.Flush()
    $images += ,$memory.ToArray()
  }
  finally {
    $dibWriter.Dispose()
    $memory.Dispose()
    $source.Dispose()
  }
}
$stream = [System.IO.File]::Open($icoPath, [System.IO.FileMode]::Create)
$writer = [System.IO.BinaryWriter]::new($stream)
try {
  $writer.Write([UInt16]0)
  $writer.Write([UInt16]1)
  $writer.Write([UInt16]$sizes.Count)
  $offset = 6 + (16 * $sizes.Count)
  for ($index = 0; $index -lt $sizes.Count; $index++) {
    $size = $sizes[$index]
    $writer.Write([Byte]$(if ($size -eq 256) { 0 } else { $size }))
    $writer.Write([Byte]$(if ($size -eq 256) { 0 } else { $size }))
    $writer.Write([Byte]0)
    $writer.Write([Byte]0)
    $writer.Write([UInt16]1)
    $writer.Write([UInt16]32)
    $writer.Write([UInt32]$images[$index].Length)
    $writer.Write([UInt32]$offset)
    $offset += $images[$index].Length
  }
  foreach ($image in $images) { $writer.Write($image) }
}
finally {
  $writer.Dispose()
  $stream.Dispose()
}

Write-Host "ATLAS Shell icon assets written to $OutputDirectory"
