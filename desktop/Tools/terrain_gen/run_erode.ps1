$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path "C:\Users\leon\dev\bay-area-foothills-ue5\Generated\Terrain" | Out-Null

$vsDevCmd = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\Common7\Tools\VsDevCmd.bat"
$src = "C:\Users\leon\dev\bay-area-foothills-ue5\Tools\terrain_gen\erode_terrain.cpp"
$exe = "C:\Users\leon\dev\bay-area-foothills-ue5\Tools\terrain_gen\erode_terrain.exe"
$obj = "C:\Users\leon\dev\bay-area-foothills-ue5\Tools\terrain_gen\erode_terrain.obj"

cmd.exe /c "`"$vsDevCmd`" -arch=amd64 -no_logo && cl.exe /O2 /EHsc /std:c++20 /Fe:`"$exe`" /Fo:`"$obj`" `"$src`""
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& $exe
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
