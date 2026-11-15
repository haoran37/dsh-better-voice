param([string]$Output)
$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$manifest = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $Output) { $Output = Join-Path $projectRoot ('release/' + $manifest.name + '-' + $manifest.version + '-source.zip') }
$archivePath = [IO.Path]::GetFullPath($Output)
if (-not $archivePath.StartsWith($projectRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Archive output must remain inside this project.' }
New-Item -ItemType Directory -Force -Path ([IO.Path]::GetDirectoryName($archivePath)) | Out-Null
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$files = [Collections.Generic.List[string]]::new()
foreach ($name in @('package.json','package-lock.json','tsconfig.json','README.md','README.en.md','CHANGELOG.md','LICENSE','NOTICE','icon.svg','icon.ico','cordis.patch.yml','.gitignore','.gitattributes')) { $files.Add((Join-Path $projectRoot $name)) }
foreach ($folder in @('src','scripts','tests','docs','locale','media','.github')) {
  Get-ChildItem -LiteralPath (Join-Path $projectRoot $folder) -File -Recurse | Where-Object { -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } | ForEach-Object { $files.Add($_.FullName) }
}
$stream = [IO.File]::Open($archivePath, [IO.FileMode]::Create)
$zip = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($file in $files) {
    $fullPath = [IO.Path]::GetFullPath($file)
    if (-not $fullPath.StartsWith($projectRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Source entry is outside the project.' }
    $relative = $fullPath.Substring($projectRoot.Length + 1).Replace('\','/')
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $fullPath, ($manifest.name + '-' + $manifest.version + '/' + $relative), [IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
} finally { $zip.Dispose(); $stream.Dispose() }
Write-Output $archivePath
