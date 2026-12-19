# Builds a release locally into release\<version>\: runs every check, builds the installer, makes the portable zip
# and the checksums, and makes sure CHANGELOG.md has an entry for the version. It publishes nothing: no tag, no push,
# no GitHub release (the release workflow and the owner do that).
#
#   pwsh tools/release.ps1                 full run: npm run check, npm run perf, build, package
#   pwsh tools/release.ps1 -SkipChecks     only build and package (after a run that already passed)
#
# Close every running MdTiger first: the end-to-end tests need the single instance.
param([switch]$SkipChecks)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Invoke-Step([string]$What, [scriptblock]$Do) {
  Write-Host "== $What"
  & $Do
  if ($LASTEXITCODE -ne 0) { throw "$What failed (exit code $LASTEXITCODE)" }
}

$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
Write-Host "MdTiger $version"
Invoke-Step 'version is the same everywhere' { node tools/set-version.mjs --check }

$dirty = git status --porcelain
if ($dirty) { Write-Warning "the working tree has uncommitted changes:`n$dirty" }

if (-not $SkipChecks) {
  Invoke-Step 'npm run check (typecheck, unit tests, release build, cargo test, end-to-end)' { npm run check }
  Invoke-Step 'npm run perf' { npm run perf }
}

Invoke-Step 'installer (NSIS)' { npx tauri build --bundles nsis }
Invoke-Step 'package: installer copy, portable zip, checksums' { & (Join-Path $PSScriptRoot 'package.ps1') }

# A CHANGELOG entry template, if this version has none yet.
$changelog = Join-Path $root 'CHANGELOG.md'
$heading = "## [$version]"
$text = if (Test-Path $changelog) { Get-Content $changelog -Raw } else { "# Changelog`n`n" }
if (-not $text.Contains($heading)) {
  $entry = "$heading - $(Get-Date -Format 'yyyy-MM-dd')`n`n### Added`n`n- `n`n### Changed`n`n- `n`n### Fixed`n`n- `n`n"
  $marker = "# Changelog`n`n"
  $text = if ($text.StartsWith($marker)) { $marker + $entry + $text.Substring($marker.Length) } else { $entry + $text }
  Set-Content $changelog -Value $text -NoNewline
  Write-Warning "CHANGELOG.md: added an empty entry for $version, fill it in"
}

# The winget manifest for this build (the installer URL is the GitHub release this version will be published as).
Invoke-Step 'winget manifest' { node tools/winget-manifest.mjs $version }

Write-Host ""
Write-Host "Done. Files: release\$version\"
Write-Host "Next (by hand): commit, tag v$version, push the tag; the workflow makes a draft release; publish the draft; then submit winget\ (winget\README.md)."
