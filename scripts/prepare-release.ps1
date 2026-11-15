param([switch]$SkipTests)
$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
Push-Location -LiteralPath $projectRoot
try {
  $manifest = Get-Content -LiteralPath package.json -Raw -Encoding UTF8 | ConvertFrom-Json
  $releaseDir = Join-Path $projectRoot 'release'
  New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $projectRoot 'artifacts') -Force | Out-Null
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw 'Build failed.' }
  & npm.cmd run typecheck
  if ($LASTEXITCODE -ne 0) { throw 'TypeScript check failed.' }
  if (-not $SkipTests) {
    & npm.cmd test -- --reporter=json --outputFile=artifacts/unit-tests.json
    if ($LASTEXITCODE -ne 0) { throw 'Unit tests failed.' }
  }
  & npm.cmd pack --ignore-scripts --pack-destination release --silent
  if ($LASTEXITCODE -ne 0) { throw 'Build or npm pack failed.' }
  & node scripts/audit-package.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Package audit failed.' }
  & (Join-Path $PSScriptRoot 'package-source.ps1')
  if (-not $?) { throw 'Source packaging failed.' }
  Copy-Item -LiteralPath docs/release-notes.md -Destination (Join-Path $releaseDir 'RELEASE_NOTES.md') -Force
  $hashes = foreach ($name in @(($manifest.name + '-' + $manifest.version + '.tgz'), ($manifest.name + '-' + $manifest.version + '-source.zip'))) {
    $hash = Get-FileHash -LiteralPath (Join-Path $releaseDir $name) -Algorithm SHA256
    $hash.Hash.ToLowerInvariant() + '  ' + $name
  }
  [IO.File]::WriteAllText((Join-Path $releaseDir 'SHA256SUMS.txt'), (($hashes -join "`n") + "`n"), [Text.UTF8Encoding]::new($false))
  & node scripts/check-release.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Release verification failed.' }
  Write-Output ('Local release ready: ' + $releaseDir)
} finally { Pop-Location }
