# Milestone 2 Plan — Shared Asset Pipeline, Hybrid Flora, Real 3D Distant Vista & Stanford Dish Parity

Crystallized via `/grill-with-docs` against [CONTEXT.md](../../CONTEXT.md) and ADRs [0007](../adr/0007-cross-platform-desktop-windows-and-apple-silicon.md)–[0011](../adr/0011-extensible-gear-models-and-instant-print-camera.md).

**Goal**: Build the optimized **Shared Asset Pipeline** inside the monorepo (`desktop/Tools/` → `desktop/` UE 5.3 + `web/public/shared/`) and ship full static-world visual parity on **Stanford Dish Loop** across **Windows PC (RTX 5080)**, **macOS Apple Silicon (M4 MacBook Air)**, and **Web Edition (Vercel)** — including hybrid CC0/botanical flora, live calendar **Season** shading, and a **Binocular-grade real 3D Distant Vista** — with zero quality reduction in Desktop UE 5.3.

---

## 1. Cross-Platform Desktop Tooling (`desktop/`)

- **Portable C++20 Generators** (`desktop/Tools/terrain_gen/erode_terrain.cpp`, `build_nanite_chunks.cpp`):
  - Replace hardcoded Windows paths with CLI arguments so identical C++20 compiles cleanly on Windows (**MSVC**) and macOS (**Clang**).
- **macOS Apple Silicon Config & One-Command Build**:
  - `desktop/Config/Mac/MacEngine.ini`: Metal 3, SM6, Nanite, TSR, `OpenImageDenoise`, zero Windows-only plugins.
  - `desktop/Tools/mac_setup_and_build.sh`: Compiles C++20 tools with `clang++`, runs UE 5.3 headless Python builder, packages native ARM64 `.app` on M4 MacBook Air.
- **Thermal-Safe M4 Presets**:
  - Tune `Preset_1_Medium.cfg` (`F2`) and `Preset_2_High.cfg` (`F3`) using Software Lumen + TSR screen percentage (`67%` / `75%`) for cool 60 FPS on fanless M4 Air; keep `F4`–`F6` uncompromised for RTX 5080.

---

## 2. Optimized Shared Asset Pool & Pipeline (`desktop/Tools/pipeline/`, `desktop/Tools/asset_gen/`)

### A. Shared Global Pool vs. Lazy Per-Trail Bundles
- **`web/public/shared/common/`** (loaded once, reused across all 12 Trails):
  - 1K WebP **photogrammetry** packs converted from Desktop's 4K CC0 scans (asphalt, dirt, meadow, rock, silt, oak bark, botanical leaf cutouts).
  - Dual-LOD compressed **GLB** flora & Trail furniture meshes (**Meshopt** / quantized vertex attributes for 70–90% smaller downloads).
  - Shared Bay Area **Distant Vista** regional shell + compact binary real 3D building dataset.
- **`web/public/shared/dish/`** (lazy-loaded only when hiking Stanford Dish):
  - `height_513.bin` (16-bit eroded USGS LiDAR heightgrid, 1:1 metric `2017 m × 2017 m`, `40.26 m`–`162.38 m`).
  - `splat_1024.webp` (5 geological masks packed in RGBA + remainder).
  - `dish_manifest.json` (GPS origin `37.4085°N, -122.1795°W`, waypoints, Landmarks, shared Desktop/Web verification camera poses).
  - Compact quantized binary/procedural ecological placement seed + hero Landmark transforms (`dish_instances.bin` / `.json`).
- **Configurable Base URL**: Web loader reads `VITE_ASSET_BASE_URL` (defaults to `/shared`, enabling 1-line offload to Cloudflare R2 in Milestone 5).

### B. Hybrid Flora, Landmarks & Physical Boundaries
- **CC0 Scans First + Real-Texture Botanical Generator**:
  - Pull real **CC0** 3D scanned grass tufts, bushes, boulders, and 4K bark/leaf photogrammetry (Poly Haven / AmbientCG / CC0 libraries) wherever authentic Bay Area matches exist.
  - Generate dual-LOD universal **GLB** assets (`LOD0` dense Nanite for Desktop + `LOD2` compressed Web) with real scanned oak bark & serrated-leaf alpha masks for unique California forms:
    - **Coast Live Oak** (`Quercus agrifolia`, 4 variants) & **Blue Oak** (`Quercus douglasii`, 3 variants).
    - **Coyote Brush** (`Baccharis pilularis`, 3 variants) & **California Wild Oat / Bunchgrass** (`Avena fatua`, 3 variants + spring poppy/lupine clusters driven by live Season).
- **Stanford Dish Architectural Landmarks & Physical Boundaries**:
  - **46m Stanford Dish Parabolic Radio Telescope**: concrete pier, steel truss backing, yoke, counterweight drum, ribbed dish, tripod feed horn, aviation beacon, SRI control hut, and chain-link perimeter fence.
  - **Trailhead Kiosk & Trail Bulletin**, **Redwood Trail Benches**, **Wooden Signposts**, **Dish Entry Gate**, and **Outer Ranch Perimeter Fences / Treelines** framing the 2 km playable border (free off-trail roaming inside; physical collisions on fences/trunks/buildings).
- **Live Calendar Season Shading**:
  - Both Desktop (`M_FoothillsLandscape` + foliage master material) and Web shaders compute live Bay Area **Season** strictly from the real-world calendar date (lush emerald green + wildflowers in winter/spring → golden dry grass in summer/fall; zero manual override).

### C. Binocular-Grade Real 3D Distant Vista (`desktop/Tools/vista_gen/`)
- **Coarse ~40 km × 40 km USGS DEM Regional Terrain**:
  - Real elevation grid surrounding Stanford Dish (Santa Cruz Mountains west, San Francisco Bay basin + shoreline east, East Bay mountains across the Bay) + flat SF Bay water plane, seamlessly stitched around the 2 km playable tile so zero floating-square edge exists.
- **Baked Open Real-World 3D Buildings (Overture Maps / OpenStreetMap)**:
  - Extract real Bay Area building footprints, measured heights, roof types, and major road/bridge geometry within visibility of Stanford Dish (Stanford campus, Palo Alto, Menlo Park, Mountain View, Redwood City, East Bay hills).
  - **Optimization / Proceduralization**: Pack building footprints, heights, roof enums, and style seeds into compact binary regional tiles (or Meshopt-compressed batched tiles) and **procedurally extrude roofs, cornices, window bands, and roof materials** — delivering tens of thousands of real Bay Area buildings resolvable through **Binoculars** at tiny download size (~1–3 MB on Web; full Nanite detail on Desktop).
  - **Hero Skyline Landmarks**: Dedicated recognizable 3D models at exact GPS coordinates for **Hoover Tower**, **Stanford Stadium**, **Dumbarton Bridge**, and **San Mateo–Hayward Bridge**.

---

## 3. Desktop Edition Upgrade (`desktop/`)

- `desktop/Tools/ue_scripts/build_milestone2_dish.py`:
  - Imports LOD0 Nanite flora, Dish architectural Landmarks, perimeter fences, 40 km Distant Vista terrain, Bay water, and real 3D building tiles into `/Game/Maps/L_StanfordDish`.
  - Builds Two-Sided Foliage master material with **subsurface scattering** (backlit sun glow), hierarchical wind **WPO**, and live calendar **Season** parameter.
  - Spawns flora via **HISMC** from the unified placement data with physical trunk/fence/building collisions.
- `desktop/Tools/ue_scripts/capture_milestone2_shots.py`:
  - Captures 6+ 1920×1080 RTX 5080 verification shots at `dish_manifest.json` coordinates: close-up oak bark/leaves, trailside Dish landmark, golden/seasonal ridge vista, **zoomed Binocular-equivalent Distant Vista shot** (Hoover Tower + real Palo Alto buildings + SF Bay), and **64-SPP denoised Path Tracer** reference.

---

## 4. Web Edition Parity & 5-Preset Upgrade (`web/`)

- **Real Stanford Dish Terrain + Stochastic Shader** (`web/src/world/terrain.ts`):
  - Lazy-loads `height_513.bin`, `splat_1024.webp`, and `common/` WebP photogrammetry packs for `dish-trail`.
  - 5-layer geological GLSL shader with stochastic anti-tiling, rain wetness, and live calendar **Season** grass/meadow color.
- **Shared Compressed Flora, Landmarks & Real 3D Distant Vista** (`web/src/world/sharedAssets.ts`, `foliage.ts`, `landmarks.ts`, `skyline.ts`):
  - Loads compressed LOD2 GLBs via `GLTFLoader` + `MeshoptDecoder`, spawns GPU `InstancedMesh` groves/grass from unified placement data with GPU wind/variation and spatial-hash collisions.
  - Renders the real 40 km USGS regional backdrop, SF Bay, procedurally extruded real Overture/OSM 3D buildings, and hero landmarks (Hoover Tower, bridges) clearly inspectable through Web **Binoculars**.
  - Preserves 100% of v2.0 diegetic features (Backpack, Maps, Journal, Watch, live weather, Wildlife, Soundscape) and keeps the other 11 Trails working until Milestone 5.
- **5 Quality Presets & Vercel Config**:
  - Expand Web `GraphicsQuality` to 5 tiers (`F1` Battery/Phone → `F5` Ultra) switchable via `F1`–`F5` and physical ink checkboxes inside the **Journal**.
  - Add `web/vercel.json` with immutable `Cache-Control` headers for `.bin` / `.glb` / `.webp` static assets.

---

## 5. Verification Plan

1. **Cross-Platform & Bundle Checks**:
   - Portable C++20 tools compile cleanly with zero hardcoded paths or Windows-only headers.
   - Total Web payload (`common/` + `dish/`, including compressed Distant Vista buildings) verified compact via optimization/proceduralization.
   - `npm --prefix web run build` passes with zero TypeScript/Vite errors.
2. **RTX 5080 Desktop Visual QA**:
   - Inspect all Milestone 2 captures (including 64-SPP Path Tracer & Binocular-zoomed Distant Vista): realistic oak/grass/bush botanical fidelity, authentic 46m Stanford Dish structure, recognizable Hoover Tower & real Palo Alto 3D buildings, live calendar seasonal palette, solid collisions, steady frame times.
3. **Side-by-Side Web Browser Visual & Functional QA**:
   - Capture Web Edition at the exact same Stanford Dish GPS camera poses as Desktop shots (plus Binoculars zoom onto real Distant Vista buildings).
   - Verify matching terrain silhouettes, oak/Dish placement, real 3D Distant Vista, all 5 Quality Presets (`F1`–`F5`), live Season shading, and intact diegetic v2.0 gear.
4. **GitHub & Vercel Readiness**:
   - Commit and push monorepo to `origin/main` ready for Vercel deployment (`Root Directory: web`).
