$ErrorActionPreference = "Stop"
$ue = "C:\Program Files\Epic Games\UE_5.3\Engine\Binaries\Win64\UnrealEditor.exe"
$uproj = "C:\Users\leon\dev\bay-area-foothills-ue5\BayAreaFoothills.uproject"
$script = "C:\Users\leon\dev\bay-area-foothills-ue5\Tools\ue_scripts\capture_milestone1_shots.py"

$argsList = @(
    "`"$uproj`"",
    "/Game/Maps/L_StanfordDish",
    "-ExecCmds=`"py $script`"",
    "-ResX=1920",
    "-ResY=1080",
    "-Windowed",
    "-NoSplash",
    "-Unattended",
    "-NoSound",
    "LOG=RTX5080Capture.log"
)

Write-Host "Launching UnrealEditor.exe on RTX 5080 (DX12 SM6 + HW RT Lumen + Path Tracer)..."
$proc = Start-Process -FilePath $ue -ArgumentList $argsList -Wait -PassThru
Write-Host "UnrealEditor.exe exited with code $($proc.ExitCode)"
exit $proc.ExitCode
