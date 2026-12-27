$ErrorActionPreference = "Stop"
Set-Location "C:\Users\leon\dev\bay-area-foothills-ue5"
if (-not (Test-Path ".git")) {
    git init -b main
}
git add -A
git status --short
git commit -m "Milestone 1: UE 5.3 photorealistic rendering pipeline, eroded USGS LiDAR Nanite terrain, 4K photogrammetry stochastic POM shader, 6 presets + Path Tracer"
git log -1 --stat
