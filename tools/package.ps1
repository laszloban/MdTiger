# Assembles the release folder from a finished build: the installer, the portable zip and the checksums.
# Publishes nothing. Used by tools/release.ps1 and by the release workflow, so both produce the same files.
#
#   pwsh tools/package.ps1 [-OutDir release/1.0.0]
#
# Needs: the installer (npx tauri build --bundles nsis) and src-tauri/target/release/mdtiger.exe.
param([string]$OutDir)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
if (-not $OutDir) { $OutDir = Join-Path $root "release\$version" }
New-Item -ItemType Directory -Force $OutDir | Out-Null
$OutDir = (Resolve-Path $OutDir).Path

$setup = Join-Path $root "src-tauri\target\release\bundle\nsis\MdTiger_${version}_x64-setup.exe"
$exe = Join-Path $root 'src-tauri\target\release\mdtiger.exe'
foreach ($f in $setup, $exe) { if (-not (Test-Path $f)) { throw "missing ${f}: build first (npx tauri build --bundles nsis)" } }

# Installer.
Copy-Item $setup $OutDir -Force

# Portable zip: mdtiger.exe, README.txt, portable.flag and an empty-ish data folder.
$stage = Join-Path ([IO.Path]::GetTempPath()) "mdtiger-portable-$([guid]::NewGuid().ToString('N'))"
$folder = Join-Path $stage "MdTiger-$version-portable"
New-Item -ItemType Directory -Force (Join-Path $folder 'data') | Out-Null
Copy-Item $exe (Join-Path $folder 'mdtiger.exe')
Copy-Item (Join-Path $PSScriptRoot 'portable-readme.txt') (Join-Path $folder 'README.txt')
Set-Content (Join-Path $folder 'portable.flag') -Value '' -NoNewline
Set-Content (Join-Path $folder 'data\README.txt') -Value "Settings, styles, drafts and logs of this portable copy are kept in this folder."
$zip = Join-Path $OutDir "MdTiger_${version}_x64-portable.zip"
if (Test-Path $zip) { Remove-Item $zip }
Compress-Archive -Path $folder -DestinationPath $zip -CompressionLevel Optimal
Remove-Item $stage -Recurse -Force

# Checksums, in the format `sha256sum -c` reads.
$sums = Get-ChildItem $OutDir -File | Where-Object { $_.Name -match '\.(exe|zip)$' } | Sort-Object Name | ForEach-Object {
  "$((Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower()) *$($_.Name)"
}
Set-Content (Join-Path $OutDir 'SHA256SUMS.txt') -Value $sums
Write-Host "Release files in ${OutDir}:"
Get-ChildItem $OutDir -File | ForEach-Object { Write-Host ("  {0,-48} {1,10:N0} bytes" -f $_.Name, $_.Length) }
Write-Host ($sums -join "`n")
