# Bay Area Foothills — Roadmap

Realistic, 100% diegetic first-person hiking game across 12 iconic San Francisco Bay Area foothill **Trails**, powered by one **Shared Asset Pipeline** targeting **Desktop Edition** (Windows DX12 PC + macOS Apple Silicon M4 Air) and **Web Edition** (Vercel).

References: [CONTEXT.md](CONTEXT.md) · [ADR 0007 (Windows + Apple Silicon)](docs/adr/0007-cross-platform-desktop-windows-and-apple-silicon.md) · [ADR 0008 (Monorepo)](docs/adr/0008-monorepo-consolidation.md)

---

## Status Overview

| Phase | Focus | Target | Status |
| :--- | :--- | :--- | :--- |
| **Web v2.0** | Living Foothills (12 Trails, diegetic gear, live weather) | Web (`web/`) | **Done** |
| **Milestone 1** | UE 5.3 rendering pipeline, USGS LiDAR erosion, 4K photogrammetry | Desktop (`desktop/`) | **Done** |
| **Milestone 2** | Shared Asset Pipeline, botanical flora, Stanford Dish parity, Mac M4 + Vercel | Desktop + Web | **Next (Planned)** |
| **Milestone 3** | Live weather, Pacific Time of Day, hydrodynamics, Wildlife & audio | Desktop | Planned |
| **Milestone 4** | Diegetic gear, paper physics, Fast Travel & Journal progression | Desktop | Planned |
| **Milestone 5** | Remaining 11 Bay Area Trails through Shared Asset Pipeline | Desktop + Web | Planned |
| **Milestone 6** | Packaging, performance/thermal tuning & public release | Win + Mac + Web | Planned |

---

## Completed

### Web Edition v2.0 — "Living Foothills" (`web/`)
- **12 Bay Area Foothill Trails** (procedural terrain & biomes): Stanford Dish Loop, Windy Hill, Mission Peak, Rancho San Antonio, Arastradero, Edgewood, Pulgas Ridge, Russian Ridge, Foothills Nature Preserve, Black Mountain, Purisima Creek Redwoods, Almaden Quicksilver.
- **Zero-HUD Diegetic Interface**: Bottom-right **Action Prompt** only; physical **Backpack** (`G`), **Trail Map** (`M`), **Regional Map**, **Journal** (`Visited` / `Hiked` / `Completed` **Entries** + inside-back-cover preferences), **Watch** (`T`), **Weather Forecast** (`F`), **Compass**, **Binoculars**, **Camera**, **Headlamp** (`L`), and finger-pointed **Fast Travel** aerial cutscenes.
- **Living World**: Live Open-Meteo per-Trail weather, static printed **Weather Forecast** sheets, 15-minute unobserved **Trail Bulletin** refills, real-time Pacific **Time of Day** + bench resting, native **Wildlife** (Red-Tailed Hawks, Mule Deer, Wild Turkeys, Monarch Butterflies), procedural Web Audio soundscape, and spatial-hash physical collisions.

### Desktop Edition Milestone 1 — "Photorealistic Foundation" (`desktop/`)
- **UE 5.3 DX12 SM6 Renderer**: Hardware Ray-Traced Lumen GI & Reflections (Hit Lighting), Virtual Shadow Maps, 16-bit float HDR, 100,000-lux sun, physical `SkyAtmosphere`, `VolumetricCloud`, TSR, and **Path Tracer** ground-truth reference mode.
- **Real Geological Terrain (Stanford Dish)**: USGS 3DEP LiDAR (`2.017 km × 2.017 km`, `40.26 m`–`162.38 m`) refined with native C++20 500k-droplet hydraulic erosion + 45-pass thermal talus relaxation, exported as 64 seamless **Nanite** chunks (8.1M triangles) with complex collision.
- **4K CC0 Photogrammetry Material (`M_FoothillsLandscape`)**: 25 real 4K Poly Haven scans across 5 strata (asphalt, trail dirt, golden meadow, Franciscan bedrock, drainage silt) with HLSL 3-tap stochastic hex-tiling, world-space triplanar cliffs, adaptive POM, and wetness response.
- **Playable Hiker & 6 Quality Presets**: Zero-HUD first-person hiker + live `F1`–`F6` presets verified on RTX 5080.

---

## Upcoming

### Milestone 2 — Shared Asset Pipeline, Botanical Realism & Cross-Platform Parity (Stanford Dish)
*Goal: Build flora, Landmarks, and terrain once; export ultra-detailed assets to Desktop (PC + Mac M4 Air) and lightweight compressed bundles to Web (Vercel) with 1:1 visual & placement parity on Stanford Dish Loop.*

- [ ] **Cross-Platform Desktop Tooling**:
  - Make C++20 terrain/mesh tools CLI-driven & portable (MSVC on Windows, Clang on macOS).
  - Add `Config/Mac/MacEngine.ini` (Metal 3, SM6, Nanite, TSR, OpenImageDenoise) and `Tools/mac_setup_and_build.sh` (1-command ARM64 `.app` build on M4 MacBook Air).
  - Tune `F2 Medium` & `F3 High` **Quality Presets** (Software Lumen + TSR) for cool 60 FPS on fanless M4 Air; keep `F4`–`F6` uncompromised for RTX 5080.
- [ ] **Shared Web Bundle Exporter (`Tools/pipeline/export_web_bundle.py`)**:
  - Export eroded Stanford Dish heightmap (`height_513.bin`), 5-layer geological splat (`splat_1024.webp`), 1K WebP Poly Haven textures, and `dish_manifest.json` (<20 MB total) directly into `web/public/shared/dish/`.
- [ ] **Shared 3D Flora, Landmarks & Placement (`Tools/asset_gen/`)**:
  - Generate dual-LOD universal **GLB** models (high-poly LOD0 Nanite for Desktop, lightweight LOD2 for Web): Coast Live Oak, Blue Oak, Coyote Brush, California Wild Oat & Golden Bunchgrass, 46m Stanford Dish parabolic radio telescope + control hut + fence, Trailhead Kiosk / **Trail Bulletin**, Redwood benches, signposts, and entry gate.
  - Generate unified ecological placement manifest (`dish_instances.json`) consumed by both Editions.
- [ ] **Desktop UE 5.3 Flora & Landmarks**:
  - Import LOD0 Nanite meshes, build Two-Sided Foliage subsurface-scattering + wind-sway materials, spawn via HISMC with trunk/building collisions, and verify with 6 RTX 5080 shots (including 64-SPP Path Tracer).
- [ ] **Web Edition Parity & Vercel Deployment**:
  - Load real eroded Stanford Dish heightmap, 5-layer stochastic GLSL shader, and shared LOD2 GLB flora/landmarks via `InstancedMesh`.
  - Expand Web **Quality Presets** to 5 tiers (`F1`–`F5` + Journal ink checkboxes).
  - Add `vercel.json` immutable CDN caching headers, run side-by-side Desktop vs Browser visual verification at identical GPS camera angles, and deploy to Vercel.

### Milestone 3 — Live Weather, Hydrodynamics, Wildlife & Audio (Desktop)
*Goal: Bring Stanford Dish to life in Desktop Edition with real-time Bay Area weather, water, fauna, and spatial sound.*

- [ ] **Real-Time Bay Area Weather & Pacific Time of Day**:
  - Astronomical `SunPosition` synced to real Pacific Time + bench resting time offset + night starfield & moonlight.
  - Open-Meteo live weather feed driving `VolumetricCloud` coverage, coastal marine-layer fog, rain particles, wind strength, and `MPC_Weather` surface wetness/puddles.
- [ ] **Hydrodynamics & Watershed Creeks**:
  - Flowing seasonal streams/creeks aligned to eroded watershed drainage masks using UE Water & foam/wet-bank shaders.
- [ ] **Bay Area Wildlife & Spatial Audio**:
  - Animated Red-Tailed Hawks, Mule Deer, Wild Turkeys, and Monarch Butterflies reacting naturally to hiker proximity.
  - Physically spatialized 3D audio: wind through oaks/grass, birdsong, rain on foliage/asphalt, and surface-aware footsteps (asphalt, dirt, rock, grass, mud).

### Milestone 4 — Diegetic Gear, Paper Physics & Progression (Desktop)
*Goal: Achieve 100% gameplay & diegetic zero-HUD parity between Desktop Edition and Web Edition.*

- [ ] **First-Person Backpack & Physical Paper**:
  - First-person **Backpack** (`G`) with IK hand/arm interaction.
  - Creased physical paper **Trail Map** (`M`), **Regional Map**, and static **Weather Forecast** (`F`) with subtle cloth/paper flex and finger-pointed **Fast Travel** aerial cutscenes.
- [ ] **Tools, Trail Bulletins & Journal**:
  - Working **Watch** (`T`), magnetic **Compass**, optical **Binoculars**, **Headlamp** (`L`), and handheld **Camera** (saving high-res Trail photos).
  - Physical **Trail Bulletins** with 15-minute unobserved forecast replenishment.
  - Physical leather **Journal** with handwritten **Entries** (`Visited`, `Hiked`, `Completed`), **Wildlife** sketches, and inside-back-cover ink **Quality Preset** toggles.
  - Single non-diegetic bottom-right **Action Prompt**.

### Milestone 5 — All 12 Bay Area Trails via Shared Asset Pipeline (Desktop + Web)
*Goal: Replace remaining procedural Web trails and expand Desktop beyond Stanford Dish so all 12 Bay Area Trails share real USGS LiDAR terrain, biomes, and Landmarks.*

- [ ] **Biome Expansion Packs** (shared LOD0 + LOD2 GLB):
  - Coast Redwoods, Douglas Fir, Sword Ferns, Bay Laurel, Manzanita, California Poppies, Lupines, Serpentine grassland.
- [ ] **Landmark Architecture Packs**:
  - Deer Hollow Red Barn & corral, Mission Peak Pole, Almaden Quicksilver brick mine furnace ruins, Black Mountain radio station, Purisima Creek footbridges, Trailhead kiosks & trail markers.
- [ ] **Batch Trail Pipeline Rollout** (11 remaining Trails):
  - Windy Hill Open Space · Mission Peak · Rancho San Antonio · Arastradero Preserve · Edgewood Park · Pulgas Ridge · Russian Ridge · Foothills Nature Preserve · Black Mountain · Purisima Creek Redwoods · Almaden Quicksilver.
- [ ] **Cross-Trail Fast Travel**:
  - Seamless **Regional Map** finger-pointed **Fast Travel** between all 12 Trailheads in both Desktop and Web Editions.

### Milestone 6 — Packaging, Performance & Release
*Goal: Ship polished, verifiable builds across all three target platforms.*

- [ ] **Windows PC Build**: Packaged DX12 executable verified at 60+ FPS on RTX 5080 (`F4 Ultra` / `F5 Photorealistic`) + `F6 Path Tracer` mode.
- [ ] **macOS Apple Silicon Build**: Native ARM64 `.app` compiled and verified on fanless M4 MacBook Air via `Tools/mac_setup_and_build.sh` (steady thermal/frame-time on `F2`/`F3`).
- [ ] **Web Production Release**: Deployed on Vercel with lazy per-Trail asset loading, mobile/laptop `F1`–`F5` verification, and final cross-platform visual parity audit.
