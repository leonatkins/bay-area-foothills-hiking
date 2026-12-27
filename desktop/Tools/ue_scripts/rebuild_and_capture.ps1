$ErrorActionPreference = "Stop"
$ueCmd = "C:\Program Files\Epic Games\UE_5.3\Engine\Binaries\Win64\UnrealEditor-Cmd.exe"
$ueGui = "C:\Program Files\Epic Games\UE_5.3\Engine\Binaries\Win64\UnrealEditor.exe"
$uproj = "C:\Users\leon\dev\bay-area-foothills-ue5\BayAreaFoothills.uproject"
$buildScript = "C:\Users\leon\dev\bay-area-foothills-ue5\Tools\ue_scripts\build_milestone1_dish.py"
$capScript = "C:\Users\leon\dev\bay-area-foothills-ue5\Tools\ue_scripts\capture_milestone1_shots.py"

Write-Host "=== Step 1: Updating Texture2D streaming, M_FoothillsLandscape (bUsedWithNanite), and L_StanfordDish ==="
& $ueCmd $uproj "-ExecutePythonScript=$buildScript" -NullRHI -NoSplash -Unattended -NoSound -stdout
if ($LASTEXITCODE -ne 0) {
    Write-Error "build_milestone1_dish.py failed with exit code $LASTEXITCODE"
    exit $LASTEXITCODE
}

Write-Host "=== Step 2: Launching UnrealEditor.exe on RTX 5080 for DX12 SM6 compile & 5-shot capture ==="
$argsList = @(
    "`"$uproj`"",
    "/Game/Maps/L_StanfordDish",
    "-ExecCmds=`"py $capScript`"",
    "-ResX=1920",
    "-ResY=1080",
    "-Windowed",
    "-NoSplash",
    "-Unattended",
    "-NoSound",
    "LOG=RTX5080Capture.log"
)
$proc = Start-Process -FilePath $ueGui -ArgumentList $argsList -Wait -PassThru
Write-Host "UnrealEditor.exe exited with code $($proc.ExitCode)"
exit $proc.ExitCode
