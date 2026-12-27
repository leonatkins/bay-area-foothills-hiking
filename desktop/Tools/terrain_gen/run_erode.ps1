$ErrorActionPreference = "Stop"
$projRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$rawDem = Join-Path $projRoot "Generated\RawDownloads\stanford_dish_dem.f32"
$outDir = Join-Path $projRoot "Generated\Terrain"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$vsDevCmd = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\Common7\Tools\VsDevCmd.bat"
$src = Join-Path $PSScriptRoot "erode_terrain.cpp"
$exe = Join-Path $PSScriptRoot "erode_terrain.exe"
$obj = Join-Path $PSScriptRoot "erode_terrain.obj"

cmd.exe /c "`"$vsDevCmd`" -arch=amd64 -no_logo && cl.exe /O2 /EHsc /std:c++20 /Fe:`"$exe`" /Fo:`"$obj`" `"$src`""
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if ($args -contains "-CompileOnly") { exit 0 }
& $exe $rawDem $outDir
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
