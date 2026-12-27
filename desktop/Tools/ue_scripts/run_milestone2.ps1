$ErrorActionPreference = "Stop"
$projRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$ueCmd = "C:\Program Files\Epic Games\UE_5.3\Engine\Binaries\Win64\UnrealEditor-Cmd.exe"
$ueGui = "C:\Program Files\Epic Games\UE_5.3\Engine\Binaries\Win64\UnrealEditor.exe"
$uproj = Join-Path $projRoot "BayAreaFoothills.uproject"
$buildScript = Join-Path $PSScriptRoot "build_milestone2_dish.py"
$capScript = Join-Path $PSScriptRoot "capture_milestone2_shots.py"

if (-not ($args -contains "-CaptureOnly")) {
    Write-Host "=== Step 1: UE 5.3 Headless Milestone 2 Build (Flora, Dish 46m, Real 3D Distant Vista) ==="
    & $ueCmd $uproj "-ExecutePythonScript=$buildScript" -NullRHI -NoSplash -Unattended -NoSound -stdout
    if ($LASTEXITCODE -ne 0) {
        Write-Error "build_milestone2_dish.py failed with exit code $LASTEXITCODE"
        exit $LASTEXITCODE
    }
}

if (-not ($args -contains "-BuildOnly")) {
    Write-Host "=== Step 2: Launching UnrealEditor.exe on RTX 5080 for 7-shot Milestone 2 Capture ==="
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
        "LOG=RTX5080Capture_M2.log"
    )
    $proc = Start-Process -FilePath $ueGui -ArgumentList $argsList -Wait -PassThru
    Write-Host "UnrealEditor.exe exited with code $($proc.ExitCode)"
    exit $proc.ExitCode
}
