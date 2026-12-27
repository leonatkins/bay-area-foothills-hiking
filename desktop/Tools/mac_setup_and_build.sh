#!/usr/bin/env bash
# One-command macOS Apple Silicon (M4 MacBook Air) setup, C++20 pipeline compile, UE 5.3 headless build, and ARM64 .app package.
# Usage: ./Tools/mac_setup_and_build.sh [/Users/Shared/Epic Games/UE_5.3]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJ_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
UE_ROOT="${1:-/Users/Shared/Epic Games/UE_5.3}"
UE_CMD="$UE_ROOT/Engine/Binaries/Mac/UnrealEditor-Cmd"
UAT="$UE_ROOT/Engine/Build/BatchFiles/RunUAT.sh"
UPROJ="$PROJ_ROOT/BayAreaFoothills.uproject"

echo "=== Bay Area Foothills — macOS Apple Silicon (Metal 3) Pipeline ==="
echo "Project: $PROJ_ROOT"
echo "UE 5.3 : $UE_ROOT"

mkdir -p "$PROJ_ROOT/Generated/Terrain" "$PROJ_ROOT/Generated/NaniteChunks" "$PROJ_ROOT/Saved/PackagedMac"

echo "--- 1. Compiling portable C++20 terrain generators with clang++ ---"
clang++ -O3 -std=c++20 "$PROJ_ROOT/Tools/terrain_gen/erode_terrain.cpp" -o "$PROJ_ROOT/Tools/terrain_gen/erode_terrain"
clang++ -O3 -std=c++20 "$PROJ_ROOT/Tools/terrain_gen/build_nanite_chunks.cpp" -o "$PROJ_ROOT/Tools/terrain_gen/build_nanite_chunks"

if [ -f "$PROJ_ROOT/Generated/RawDownloads/stanford_dish_dem.f32" ]; then
  echo "--- 2. Running hydraulic/thermal erosion & Nanite chunk generation ---"
  "$PROJ_ROOT/Tools/terrain_gen/erode_terrain" \
    "$PROJ_ROOT/Generated/RawDownloads/stanford_dish_dem.f32" \
    "$PROJ_ROOT/Generated/Terrain"
  "$PROJ_ROOT/Tools/terrain_gen/build_nanite_chunks" \
    "$PROJ_ROOT/Generated/Terrain" \
    "$PROJ_ROOT/Generated/NaniteChunks"
else
  echo "Note: Raw USGS DEM not cached yet; run Tools/terrain_gen/fetch_usgs_lidar.py first if regenerating terrain."
fi

if [ -x "$UE_CMD" ]; then
  echo "--- 3. Running UE 5.3 headless Milestone 2 level & asset builder ---"
  "$UE_CMD" "$UPROJ" \
    "-ExecutePythonScript=$PROJ_ROOT/Tools/ue_scripts/build_milestone2_dish.py" \
    -NullRHI -NoSplash -Unattended -NoSound -stdout

  echo "--- 4. Packaging native Apple Silicon ARM64 .app bundle ---"
  "$UAT" BuildCookRun \
    -project="$UPROJ" \
    -noP4 -platform=Mac -clientconfig=Shipping -cook -allmaps -build -stage -pak -archive \
    -archivedirectory="$PROJ_ROOT/Saved/PackagedMac"
  echo "Packaged macOS .app -> $PROJ_ROOT/Saved/PackagedMac"
else
  echo "UE 5.3 not found at $UE_CMD — C++20 tools compiled cleanly. Pass your UE_5.3 path as arg 1 to build & package."
fi
