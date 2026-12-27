$ErrorActionPreference = "Stop"
$projRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$terrainDir = Join-Path $projRoot "Generated\Terrain"
$chunkDir = Join-Path $projRoot "Generated\NaniteChunks"
New-Item -ItemType Directory -Force -Path $chunkDir | Out-Null

$vsDevCmd = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\Common7\Tools\VsDevCmd.bat"
$src = Join-Path $PSScriptRoot "build_nanite_chunks.cpp"
$exe = Join-Path $PSScriptRoot "build_nanite_chunks.exe"
$obj = Join-Path $PSScriptRoot "build_nanite_chunks.obj"

cmd.exe /c "`"$vsDevCmd`" -arch=amd64 -no_logo && cl.exe /O2 /EHsc /std:c++20 /Fe:`"$exe`" /Fo:`"$obj`" `"$src`""
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if ($args -contains "-CompileOnly") { exit 0 }
& $exe $terrainDir $chunkDir
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
