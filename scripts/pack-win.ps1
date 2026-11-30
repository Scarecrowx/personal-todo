$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$outRoot = Join-Path $root 'release\v0.1'
$appDir = Join-Path $outRoot 'ToDo-v0.1-win-x64'

if (Test-Path $appDir) {
  throw "Target already exists: $appDir  (rename it first, this script never deletes)"
}

New-Item -ItemType Directory -Path $appDir -Force | Out-Null

# 1) Electron runtime
Copy-Item (Join-Path $root 'node_modules\electron\dist\*') $appDir -Recurse -Force

# 2) app payload under resources\app
$res = Join-Path $appDir 'resources'
$app = Join-Path $res 'app'
New-Item -ItemType Directory -Path $app -Force | Out-Null
Copy-Item (Join-Path $root 'dist') $app -Recurse -Force
Copy-Item (Join-Path $root 'electron') $app -Recurse -Force
Copy-Item (Join-Path $root 'server') $app -Recurse -Force
Copy-Item (Join-Path $root 'package.json') $app -Force

# default_app.asar would make Electron load its own welcome page
$def = Join-Path $res 'default_app.asar'
if (Test-Path $def) { Rename-Item $def 'default_app.asar.disabled' }

# 3) rename entry exe (copy + keep original, no deletion needed)
Copy-Item (Join-Path $appDir 'electron.exe') (Join-Path $appDir 'ToDo.exe') -Force

# 4) stamp icon + version info
$rcedit = Join-Path $root 'node_modules\electron-winstaller\vendor\rcedit.exe'
$icon = Join-Path $root 'build\icon.ico'
$exe = Join-Path $appDir 'ToDo.exe'
& $rcedit $exe `
  --set-icon $icon `
  --set-file-version '0.1.0.0' `
  --set-product-version '0.1.0.0' `
  --set-version-string 'ProductName' 'ToDo' `
  --set-version-string 'FileDescription' 'ToDo - local-first personal todo' `
  --set-version-string 'CompanyName' 'Personal' `
  --set-version-string 'LegalCopyright' 'Personal use only'
if ($LASTEXITCODE -ne 0) { throw "rcedit failed with $LASTEXITCODE" }

# 5) zip for easy transfer
$zip = Join-Path $outRoot 'ToDo-v0.1-win-x64.zip'
if (-not (Test-Path $zip)) {
  Compress-Archive -Path $appDir -DestinationPath $zip -CompressionLevel Optimal
}

Write-Output ("app dir : " + $appDir)
Write-Output ("exe     : " + $exe)
Write-Output ("zip     : " + $zip)
Write-Output ("size MB : " + [math]::Round(((Get-ChildItem $appDir -Recurse | Measure-Object Length -Sum).Sum / 1MB), 1))
