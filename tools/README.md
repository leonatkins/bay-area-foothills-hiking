# Cloud-Native Asset Pipeline (`tools/`)

Cross-platform Python + C++20 pipeline that generates real USGS LiDAR terrain, hydraulic/thermal erosion masks, CC0 photogrammetry textures, dual-LOD botanical/landmark GLBs, and binocular-grade OpenStreetMap 3D Distant Vistas directly into [`web/public/shared/`](../web/public/shared/).

Runs 100% on Linux in the cloud — no Unreal Engine, Windows PC, or local workstation required. Intermediate downloads and raw 4K caches live in `.cache/` (gitignored).

## Setup

```bash
pip install -r tools/requirements.txt
g++ -O3 -std=c++20 tools/terrain_gen/erode_terrain.cpp -o .cache/erode_terrain
```

## Pipeline Stages

1. **USGS 3DEP LiDAR & OSM Trails**:
   ```bash
   python3 tools/terrain_gen/fetch_usgs_lidar.py
   .cache/erode_terrain .cache/RawDownloads/stanford_dish_dem.f32 .cache/Terrain
   ```
2. **4K CC0 Photogrammetry & Botanical Flora Textures**:
   ```bash
   python3 tools/tex_gen/fetch_ground_photogrammetry.py
   python3 tools/tex_gen/fetch_flora_cc0.py
   ```
3. **3D Flora & Landmark GLBs** (`web/public/shared/common/models/`):
   ```bash
   python3 tools/asset_gen/generate_shared_assets.py
   ```
4. **Real 3D Distant Vista** (`web/public/shared/common/vista/`):
   ```bash
   python3 tools/vista_gen/build_distant_vista.py
   ```
5. **Trail Bundle & Ecological Placement Export** (`web/public/shared/dish/`):
   ```bash
   python3 tools/pipeline/export_dish_bundle.py
   ```
