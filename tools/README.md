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

## Web playtest checks

From the repository root with web dependencies installed, build and run the GPU-independent tests.

```bash
cd web
npm test
npm run playtest
cd ..
```

The optional [browser test](qa/playtest.py) uses Python Playwright and Chromium. Install them if needed with `python3 -m pip install playwright` and `python3 -m playwright install chromium`. An existing system Chromium is preferred when available.

```bash
python3 tools/qa/playtest.py
```

The test serves the isolated portable HTML on an ephemeral loopback port, uses an empty profile, provides controlled weather and advances one frame at a time. It checks that the real Stanford Dish bundle loaded, records the gate, walks, takes a PNG photograph, reloads the game and verifies the stored Journal. It requires WebGL2 and can take several minutes under software rendering. Use separate continuous hardware tests for frame rate.
