# Creates a 512 px upload asset from the same simple geometry as the SVG.
Add-Type -AssemblyName System.Drawing
$size = 512
$scale = 2
$bitmap = [System.Drawing.Bitmap]::new($size, $size)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$graphics.ScaleTransform($scale, $scale)
function Brush([string]$hex) { return [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml($hex)) }
function Rounded([single]$x,[single]$y,[single]$w,[single]$h,[single]$r,[string]$color) {
  $path = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $d = $r * 2
  $path.AddArc($x,$y,$d,$d,180,90); $path.AddArc($x+$w-$d,$y,$d,$d,270,90)
  $path.AddArc($x+$w-$d,$y+$h-$d,$d,$d,0,90); $path.AddArc($x,$y+$h-$d,$d,$d,90,90)
  $path.CloseFigure()
  $brush = Brush $color
  $graphics.FillPath($brush,$path)
  $brush.Dispose(); $path.Dispose()
}
$graphics.Clear([System.Drawing.Color]::Transparent)
Rounded 8 8 240 240 58 '#ed773e'
Rounded 34 61 188 133 22 '#fffaf4'
Rounded 51 78 154 16 8 '#f3e7dd'
$brush = Brush '#ed7748'; $graphics.FillEllipse($brush,56,81,10,10); $brush.Dispose()
$brush = Brush '#e8c7b8'; $graphics.FillEllipse($brush,74,81,10,10); $brush.Dispose()
Rounded 59 112 79 12 6 '#24243a'
Rounded 59 135 65 8 4 '#a6a6b4'
Rounded 59 151 72 8 4 '#c6c4cf'
Rounded 152 140 15 29 5 '#8e6dff'
Rounded 174 120 15 49 5 '#ec7440'
$pen = [System.Drawing.Pen]::new([System.Drawing.ColorTranslator]::FromHtml('#ded7d5'),5)
$pen.StartCap = 'Round'; $pen.EndCap = 'Round'; $graphics.DrawLine($pen,149,180,194,180); $pen.Dispose()
$output = Join-Path (Split-Path $PSScriptRoot -Parent) 'bundle/assets/slidecraft-logo-512.png'
$bitmap.Save($output,[System.Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose(); $bitmap.Dispose()
Write-Output $output
