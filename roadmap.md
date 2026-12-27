# Bay Area Foothills — Roadmap

Realistic, 100% diegetic first-person hiking game across 12 iconic San Francisco Bay Area foothill **Trails**, built as a single monorepo: **Desktop Edition** (flagship full-fidelity UE 5.3 simulation for Windows DX12 PC & macOS Apple Silicon M4 Air) + **Web Edition** (lightweight browser-playable companion on Vercel sharing the same real Trails, terrain, and 3D assets).

References: [CONTEXT.md](CONTEXT.md) · [ADR 0007 (Win + Mac M4)](docs/adr/0007-cross-platform-desktop-windows-and-apple-silicon.md) · [ADR 0008 (Monorepo)](docs/adr/0008-monorepo-consolidation.md) · [ADR 0009 (Flagship + Shared Pool)](docs/adr/0009-desktop-flagship-web-companion-and-shared-pool.md) · [ADR 0010 (Open 3D Vista + Live World)](docs/adr/0010-baked-open-3d-distant-vista-and-live-world.md) · [ADR 0011 (Gear Models + Instant Camera)](docs/adr/0011-extensible-gear-models-and-instant-print-camera.md)

---

## Core Product Principles
- **Desktop Flagship + Web Companion**: Desktop gets full physics, hydrodynamics, Path Tracing, and deep physical gear fidelity; Web stays lightweight and fast via a shared global asset pool (`common/`) + lazy per-Trail loading (`VITE_ASSET_BASE_URL`), without mirroring Desktop-only simulations.
- **100% Live-Synced World**: Live Pacific **Time of Day** (offsettable only by resting on a trail bench), live Bay Area Open-Meteo weather, strictly live calendar **Season** (green winter/spring + wildflowers ↔ golden summer/fall), and live 3D GPS **Aircraft** (with offline corridor fallback).
- **Free Off-Trail Roam with Physical Boundaries**: Roam freely off-trail inside realistic physical bounds (steep slopes, compound fences, buildings, outer ranch fences/treelines) overlooking a real **Distant Vista** detailed enough for **Binoculars**.
- **Contemplative Naturalist Loop**: Zero HUD, zero stamina bars/survival stats; subtle uphill grade pace feel + breath audio; progression via `Visited` / `Hiked` / `Completed` **Journal** **Entries**, **Wildlife** logs, and mounted instant-camera **Prints** using extensible **Gear Models**.

---

## Status Overview

| Phase | Focus | Target | Status |
| :--- | :--- | :--- | :--- |
| **Web v2.0** | Living Foothills (12 Trails, diegetic gear, live weather) | Web (`web/`) | **Done** |
| **Milestone 1** | UE 5.3 rendering pipeline, USGS LiDAR erosion, 4K photogrammetry | Desktop (`desktop/`) | **Done** |
| **Milestone 2** | Shared Asset Pool, hybrid flora, real 3D Distant Vista, Stanford Dish parity, Mac M4 + Vercel | Desktop + Web | **Next (Planned)** |
| **Milestone 3** | Live weather, Pacific Time, hydrodynamics, Wildlife, live 3D GPS Aircraft w/ Doppler & spatial audio | Desktop (+ Web live upgrades) | Planned |
| **Milestone 4** | Extensible Gear Models, face-held instant-print Camera + Prints in Journal, full diegetic gear & paper physics | Desktop (+ Web Camera/Journal Prints) | Planned |
| **Milestone 5** | Remaining 11 Bay Area Trails through optimized Shared Asset Pipeline | Desktop + Web | Planned |
| **Milestone 6** | Packaging, performance/thermal tuning & public release | Win + Mac + Web | Planned |

---

## Completed

### Web Edition v2.0 — "Living Foothills" (`web/`)
- **12 Bay Area Foothill Trails** (procedural terrain & biomes): Stanford Dish Loop, Windy Hill, Mission Peak, Rancho San Antonio, Arastradero, Edgewood, Pulgas Ridge, Russian Ridge, Foothills Nature Preserve, Black Mountain, Purisima Creek Redwoods, Almaden Quicksilver.
- **Zero-HUD Diegetic Interface**: Bottom-right **Action Prompt** only; physical **Backpack** (`G`), **Trail Map** (`M`), **Regional Map**, **Journal** (`Visited` / `Hiked` / `Completed` **Entries** + inside-back-cover preferences), **Watch** (`T`), **Weather Forecast** (`F`), **Compass**, **Binoculars**, **Camera**, **Headlamp** (`L`), and finger-pointed **Fast Travel** aerial cutscenes.
- **Living World**: Live Open-Meteo per-Trail weather, static printed **Weather Forecast** sheets, 15-minute unobserved **Trail Bulletin** refills, real-time Pacific **Time of Day** + bench resting, native **Wildlife**, procedural Web Audio soundscape, and spatial-hash physical collisions.

### Desktop Edition Milestone 1 — "Photorealistic Foundation" (`desktop/`)
- **UE 5.3 DX12 SM6 Renderer**: Hardware Ray-Traced Lumen GI & Reflections (Hit Lighting), Virtual Shadow Maps, 16-bit float HDR, 100,000-lux sun, physical `SkyAtmosphere`, `VolumetricCloud`, TSR, and **Path Tracer** ground-truth reference mode.
- **Real Geological Terrain (Stanford Dish)**: USGS 3DEP LiDAR (`2.017 km × 2.017 km`, `40.26 m`–`162.38 m`) refined with native C++20 500k-droplet hydraulic erosion + 45-pass thermal talus relaxation, exported as 64 seamless **Nanite** chunks (8.1M triangles) with complex collision.
- **4K CC0 Photogrammetry Material (`M_FoothillsLandscape`)**: 25 real 4K Poly Haven scans across 5 strata (asphalt, trail dirt, golden meadow, Franciscan bedrock, drainage silt) with HLSL 3-tap stochastic hex-tiling, world-space triplanar cliffs, adaptive POM, and wetness response.
- **Playable Hiker & 6 Quality Presets**: Zero-HUD first-person hiker + live `F1`–`F6` presets verified on RTX 5080.

---

## Upcoming

### Milestone 2 — Shared Asset Pipeline, Hybrid Flora, Real 3D Distant Vista & Stanford Dish Parity
*Goal: Ship full static-world visual parity on Stanford Dish across Windows PC, macOS M4 Air, and Vercel Web with real hybrid flora, live calendar **Season** shading, and a real 3D **Distant Vista** detailed enough for **Binoculars**.* Detailed plan: [docs/plans/milestone-2.md](docs/plans/milestone-2.md).

- [ ] **Cross-Platform Desktop Tooling**:
  - Portable C++20 terrain/mesh tools (CLI args; MSVC on Windows + Clang on macOS).
  - `desktop/Config/Mac/MacEngine.ini` (Metal 3, SM6, Nanite, TSR, OpenImageDenoise) + `desktop/Tools/mac_setup_and_build.sh` (1-command ARM64 `.app` build on M4 MacBook Air).
  - Tuned `F2 Medium` & `F3 High` **Quality Presets** for fanless M4 Air; `F4`–`F6` uncompromised for RTX 5080.
- [ ] **Optimized Shared Asset Pool & Lazy Web Exporter**:
  - Split shared reusable assets (`web/public/shared/common/`) from compact lazy-loaded Trail bundles (`web/public/shared/dish/`) behind `VITE_ASSET_BASE_URL`.
  - Apply Meshopt/quantized GLB compression, 1K WebP photogrammetry conversion, and procedural/GPU-instanced foliage & building expansion to keep downloads ultra-compact.
- [ ] **Hybrid Botanical Flora, Landmarks & Live Calendar Season**:
  - Source real **CC0** 3D scanned grass, bushes, boulders, and 4K bark/leaf photogrammetry first; build botanical dual-LOD GLBs (LOD0 Desktop Nanite + LOD2 Web) for gnarled Coast Live Oaks, Blue Oaks, Coyote Brush, 46m Stanford Dish radio telescope + control hut + compound fence, Trailhead Kiosk / **Trail Bulletin**, Redwood benches, signposts, entry gate, and outer ranch perimeter fences.
  - Drive grass/meadow/oak greenness & spring wildflowers strictly from real Bay Area calendar **Season** in both Desktop HLSL and Web GLSL shaders.
- [ ] **Real 3D Distant Vista (Binocular-Grade)**:
  - Coarse ~40 km × 40 km real **USGS DEM** surround + San Francisco Bay water plane.
  - Baked open **Overture Maps / OpenStreetMap** real 3D Bay Area buildings (exact footprints, measured heights, roof shapes) procedurally extruded/detailed at compact binary size (Nanite on Desktop; compressed/procedural Web chunks) + detailed hero skyline structures (Hoover Tower, Stanford Stadium, Dumbarton & San Mateo bridges).
- [ ] **Desktop UE 5.3 + Web Parity & Verification**:
  - Import LOD0 Nanite flora, Dish landmarks, and Distant Vista into `/Game/Maps/L_StanfordDish`; verify with RTX 5080 shots (including 64-SPP Path Tracer & zoomed Binocular-equivalent Distant Vista checks).
  - Upgrade Web Stanford Dish with real heightmap, 5-layer stochastic shader, shared compressed flora/landmarks, Distant Vista real 3D buildings, 5 **Quality Presets** (`F1`–`F5` + Journal ink checkboxes), `web/vercel.json`, and side-by-side Desktop vs Browser visual verification.

### Milestone 3 — Live World: Weather, Hydrodynamics, Wildlife, Live 3D GPS Aircraft & Spatial Audio
*Goal: Bring Stanford Dish fully to life with live Bay Area atmosphere, water, wildlife, real-time sky traffic, and physically accurate sound.*

- [ ] **Real-Time Bay Area Weather & Pacific Time of Day (Desktop)**:
  - Astronomical `SunPosition` synced to real Pacific Time + bench resting time offset + night starfield & moonlight.
  - Live Open-Meteo weather driving `VolumetricCloud`, coastal marine-layer fog, rain particles, wind strength, and `MPC_Weather` wetness/puddles.
- [ ] **Hydrodynamics & Seasonal Creeks (Desktop)**:
  - Flowing seasonal streams aligned to eroded watershed drainage masks & live calendar/rainfall seasonality using UE Water + wet-bank shaders.
- [ ] **Live 3D GPS Aircraft with Acoustic Doppler Shift (Desktop + Web)**:
  - Poll public Bay Area **ADS-B** flight feeds (`airplanes.live` / OpenSky) with automatic realistic SFO/SJC/PAO/SQL corridor fallback when offline.
  - Position commercial jets and light prop planes in **true 3D GPS lat/lon/altitude** relative to the hiker's exact Trail location so viewing angle, distance, speed-of-sound delay (`343 m/s`), and acoustic **Doppler shift** are physically exact from every vantage point.
- [ ] **Native Wildlife & Spatial Audio (Desktop)**:
  - Animated Red-Tailed Hawks, Mule Deer, Wild Turkeys, and Monarch Butterflies reacting to hiker proximity.
  - Physically spatialized 3D audio: wind through oaks/grass, birdsong, rain, aircraft Doppler flyovers, subtle uphill breath cues, and surface-aware footsteps.

### Milestone 4 — Extensible Diegetic Gear Models, Instant-Print Camera & Progression
*Goal: Port full diegetic gameplay to Desktop and upgrade the Camera/Journal loop across both Editions using extensible Gear Models.*

- [ ] **Extensible Gear Model Architecture**:
  - Data-driven **Gear Model** slot registry (`Camera`, `Watch`, `Binoculars`, `Headlamp`, `Compass`, `Backpack`) ready for future unlockable/swappable real-world models.
- [ ] **Face-Held Instant-Print Camera & Journal Prints (Desktop + Web)**:
  - Starter instant-print film **Camera** raised to the eye with optical viewfinder and every physical control on that model faithfully functional (shutter, exposure wheel, flash/mode switches, focus/lens settings per model).
  - Physical ejected **Print** developing over seconds in-hand, mountable directly into the **Journal** and exportable as a real image file.
- [ ] **Full Desktop Diegetic Pack, Paper Physics & Progression**:
  - First-person **Backpack** (`G`) with IK hand interaction and subtle uphill grade pace feel.
  - Creased physical paper **Trail Map** (`M`), **Regional Map**, and static **Weather Forecast** (`F`) with cloth/paper flex and finger-pointed **Fast Travel** cutscenes.
  - Working **Watch** (`T`), **Compass**, **Binoculars** (zooming clearly onto Distant Vista buildings & Wildlife), **Headlamp** (`L`), 15-minute unobserved refilling **Trail Bulletins**, leather **Journal** (`Visited` / `Hiked` / `Completed` **Entries** + inside-back-cover ink **Quality Preset** toggles), and sole bottom-right **Action Prompt**.

### Milestone 5 — All 12 Bay Area Trails via Optimized Shared Asset Pipeline (Desktop + Web)
*Goal: Roll out real USGS LiDAR terrain, regional biomes, Landmarks, and true-GPS Distant Vistas across all remaining 11 Trails in both Editions.*

- [ ] **Shared Biome Expansion Packs** (`common/` hybrid CC0 + botanical dual-LOD):
  - Coast Redwoods, Douglas Fir, Sword Ferns, Bay Laurel, Manzanita, California Poppies, Lupines, Serpentine grassland.
- [ ] **Landmark Architecture Packs**:
  - Deer Hollow Red Barn & corral, Mission Peak Pole, Almaden Quicksilver brick mine furnace ruins, Black Mountain radio station, Purisima Creek footbridges, Trailhead kiosks & trail markers.
- [ ] **Batch Trail Rollout (11 Remaining Trails)**:
  - Windy Hill Open Space · Mission Peak · Rancho San Antonio · Arastradero Preserve · Edgewood Park · Pulgas Ridge · Russian Ridge · Foothills Nature Preserve · Black Mountain · Purisima Creek Redwoods · Almaden Quicksilver.
- [ ] **Cross-Trail Regional Map Fast Travel & Asset Scaling**:
  - Seamless **Regional Map** finger-pointed **Fast Travel** across all 12 Trailheads; migrate Web asset bundles to external object storage (e.g. Cloudflare R2 via `VITE_ASSET_BASE_URL`) if total assets exceed ~100 MB.

### Milestone 6 — Packaging, Performance & Public Release
*Goal: Ship verified builds across Windows PC, macOS Apple Silicon, and Vercel Web.*

- [ ] **Windows PC Build**: Packaged DX12 release verified at 60+ FPS on RTX 5080 (`F4 Ultra` / `F5 Photorealistic`) + `F6 Path Tracer` mode.
- [ ] **macOS Apple Silicon Build**: Native ARM64 `.app` compiled and thermally verified on fanless M4 MacBook Air via `desktop/Tools/mac_setup_and_build.sh` (`F2`/`F3`).
- [ ] **Vercel Production Release**: Live Web Companion deployed from `web/`, verified across desktop/laptop/mobile `F1`–`F5` presets, lazy per-Trail loading, and final visual parity audit.
