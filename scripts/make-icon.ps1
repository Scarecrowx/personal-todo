Add-Type -AssemblyName System.Drawing

$size = 256
$bmp = New-Object System.Drawing.Bitmap($size, $size)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.Clear([System.Drawing.Color]::Transparent)

# 圆角方块
$r = 56
$d = $r * 2
$path = New-Object System.Drawing.Drawing2D.GraphicsPath
$path.AddArc(0, 0, $d, $d, 180, 90)
$path.AddArc($size - $d, 0, $d, $d, 270, 90)
$path.AddArc($size - $d, $size - $d, $d, $d, 0, 90)
$path.AddArc(0, $size - $d, $d, $d, 90, 90)
$path.CloseFigure()

$brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  (New-Object System.Drawing.Point(0, 0)),
  (New-Object System.Drawing.Point($size, $size)),
  [System.Drawing.ColorTranslator]::FromHtml('#1e86dd'),
  [System.Drawing.ColorTranslator]::FromHtml('#0a4a8c'))
$g.FillPath($brush, $path)

# 白色对勾
$pen = New-Object System.Drawing.Pen([System.Drawing.Color]::White, 26)
$pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
$pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
$pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
$pts = @(
  (New-Object System.Drawing.PointF(70, 132)),
  (New-Object System.Drawing.PointF(110, 172)),
  (New-Object System.Drawing.PointF(188, 86))
)
$g.DrawLines($pen, $pts)
$g.Dispose()

$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$png = $ms.ToArray()
$bmp.Dispose()
$ms.Dispose()

$outDir = Join-Path $PSScriptRoot '..\build'
if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir | Out-Null }

# 单独的 PNG（打包窗口图标时也能用）
[System.IO.File]::WriteAllBytes((Join-Path $outDir 'icon.png'), $png)

# PNG 压缩的 ICO（Vista 及以上支持，256×256）
# 直接拼字节，别用 BinaryWriter —— PowerShell 对它的构造绑定会失败
$bytes = New-Object System.Collections.Generic.List[byte]
$bytes.AddRange([byte[]]@(0, 0))          # reserved
$bytes.AddRange([byte[]]@(1, 0))          # type = icon
$bytes.AddRange([byte[]]@(1, 0))          # count = 1
$bytes.Add(0)                              # width 256
$bytes.Add(0)                              # height 256
$bytes.Add(0)                              # palette
$bytes.Add(0)                              # reserved
$bytes.AddRange([byte[]]@(1, 0))          # planes
$bytes.AddRange([byte[]]@(32, 0))         # bpp
$bytes.AddRange([BitConverter]::GetBytes([UInt32]$png.Length))
$bytes.AddRange([BitConverter]::GetBytes([UInt32]22))
$bytes.AddRange($png)
[System.IO.File]::WriteAllBytes((Join-Path $outDir 'icon.ico'), $bytes.ToArray())

Write-Output ("icon.ico bytes: " + (Get-Item (Join-Path $outDir 'icon.ico')).Length)
