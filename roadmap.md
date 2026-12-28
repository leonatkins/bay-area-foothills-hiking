# Bay Area Foothills — Roadmap

AAA photorealistic, 100% diegetic first-person hiking game across 12 iconic San Francisco Bay Area foothill **Trails**, developed and deployed **100% in the cloud** for modern browsers (**Web Edition** on Vercel). The archived Unreal Engine 5.3 **Desktop Edition** (Milestones 1–2) is preserved on the `desktop` branch.

References: [CONTEXT.md](CONTEXT.md) · [ADR 0010 (Open 3D Vista + Live World)](docs/adr/0010-baked-open-3d-distant-vista-and-live-world.md) · [ADR 0011 (Gear Models + Instant Camera)](docs/adr/0011-extensible-gear-models-and-instant-print-camera.md) · [ADR 0012 (Cloud-Native Web Flagship & AAA Visuals)](docs/adr/0012-cloud-native-web-flagship-aaa-visuals-and-parked-desktop.md)

---

## Core Product Principles
- **Absolute AAA Visual Quality First**: Visual photorealism is the #1 priority. High-tier **Quality Presets** (`F4 Ultra`, `F5 Photorealistic`) target modern WebGPU / WebGL2 hardware with uncompromised PBR photogrammetry, high-LOD flora/landmarks, physical sky atmosphere, volumetric clouds/marine fog, soft cascaded shadows, contact AO, and filmic HDR post-processing — while `F1`–`F3` scale smoothly to laptops and mobile browsers.
- **100% Cloud-Native Workflow**: Every part of development — Three.js rendering, Linux/Python/C++20 USGS LiDAR & photogrammetry asset generation (`tools/`), headless browser visual verification, and Vercel deployment — runs purely in the cloud with zero local PC/workstation dependency.
- **100% Live-Synced World**: Live Pacific **Time of Day** (offsettable only by resting on a trail bench), live Bay Area Open-Meteo weather, strictly live calendar **Season** (green winter/spring + wildflowers ↔ golden summer/fall), and live 3D GPS **Aircraft** (with offline corridor fallback).
- **Free Off-Trail Roam with Physical Boundaries**: Roam freely off-trail inside realistic physical bounds (steep slopes, compound fences, buildings, outer ranch fences/treelines) overlooking a real **Distant Vista** detailed enough for **Binoculars**.
- **Contemplative Naturalist Loop**: Zero HUD, zero stamina bars/survival stats; subtle uphill grade pace feel + breath audio; progression via `Visited` / `Hiked` / `Completed` **Journal** **Entries**, **Wildlife** logs, and mounted instant-camera **Prints** using extensible **Gear Models**.

---

## Status Overview

| Phase | Focus | Target | Status |
| :--- | :--- | :--- | :--- |
| **Web v2.0** | Living Foothills (12 Trails, diegetic gear, live weather) | Web (`web/`) | **Done** |
| **Milestone 1** | UE 5.3 reference renderer, USGS LiDAR erosion, 4K photogrammetry | Archived (`desktop` branch) | **Done** |
| **Milestone 2** | Shared Asset Pool, hybrid flora, real 3D Distant Vista, Stanford Dish Web upgrade | Web + Cloud `tools/` | **Done** |
| **Milestone 3** | **AAA Photorealistic Browser Rendering Overhaul** (WebGPU/WebGL2, 2K/4K KTX2 PBR, POM, LOD0 flora, volumetric atmosphere, CSM, GTAO, AgX HDR) | Web (`web/`) + `tools/` | **Next (Priority #1)** |
| **Milestone 4** | Living World: volumetric live weather, wet surfaces/creeks, realistic Wildlife, live 3D GPS Aircraft w/ Doppler & spatial audio | Web (`web/`) | Planned |
| **Milestone 5** | Extensible Gear Models, face-held instant-print Camera + Journal Prints, physical diegetic polish | Web (`web/`) | Planned |
| **Milestone 6** | All 12 Bay Area Trails via Cloud Pipeline, CDN asset streaming (`VITE_ASSET_BASE_URL`), & public release | Web (`web/`) + `tools/` | Planned |

---

## Completed

### Web Edition v2.0 — "Living Foothills" (`web/`)
- **12 Bay Area Foothill Trails** (initial procedural terrain & biomes): Stanford Dish Loop, Windy Hill, Mission Peak, Rancho San Antonio, Arastradero, Edgewood, Pulgas Ridge, Russian Ridge, Foothills Nature Preserve, Black Mountain, Purisima Creek Redwoods, Almaden Quicksilver.
- **Zero-HUD Diegetic Interface**: Bottom-right **Action Prompt** only; physical **Backpack** (`G`), **Trail Map** (`M`), **Regional Map**, **Journal** (`Visited` / `Hiked` / `Completed` **Entries** + inside-back-cover preferences), **Watch** (`T`), **Weather Forecast** (`F`), **Compass**, **Binoculars**, **Camera**, **Headlamp** (`L`), and finger-pointed **Fast Travel** aerial cutscenes.
- **Living World**: Live Open-Meteo per-Trail weather, static printed **Weather Forecast** sheets, 15-minute unobserved **Trail Bulletin** refills, real-time Pacific **Time of Day** + bench resting, native **Wildlife**, procedural Web Audio soundscape, and spatial-hash physical collisions.

### Milestone 1 (Archived on `desktop` branch) — "Photorealistic Reference & Terrain Pipeline"
- Built the USGS 3DEP LiDAR fetcher, native C++20 500k-droplet hydraulic + 45-pass thermal erosion engine (now in [`tools/terrain_gen/`](tools/terrain_gen/)), and 4K Poly Haven photogrammetry pipeline that established the project's photorealistic visual bar and Path Tracer reference renders.

### Milestone 2 — Shared Asset Pool, Hybrid Flora, Real 3D Distant Vista & Cloud Pivot
- **Cloud-Native Asset Pipeline (`tools/`)**: Promoted all cross-platform Python + C++20 terrain, photogrammetry, botanical 3D asset, Distant Vista, and Trail bundle exporters to root `tools/` with zero Windows/UE5 dependency; archived UE 5.3 on `desktop` branch ([ADR 0012](docs/adr/0012-cloud-native-web-flagship-aaa-visuals-and-parked-desktop.md)).
- **Shared Asset Pool & Lazy Trail Bundles**: Split reusable global assets (`web/public/shared/common/`) from lazy-loaded per-Trail bundles (`web/public/shared/dish/`) behind `VITE_ASSET_BASE_URL`.
- **Hybrid Botanical Flora, Landmarks & Live Calendar Season**: Real CC0 3D-scanned boulders/bushes/grass, 4K oak bark photogrammetry, Coast Live Oaks, Blue Oaks, Coyote Brush, wild oat grass, 46 m Stanford Dish radio telescope + control hut + compound fence, Trailhead Kiosk / **Trail Bulletin**, Redwood benches, signposts, entry gate, and outer ranch fences wired to live Bay Area calendar **Season** shading.
- **Binocular-Grade Real 3D Distant Vista**: Stitched 40 km × 40 km real USGS DEM surround, San Francisco Bay water, **13,997 real OpenStreetMap** Bay Area buildings packed into 218 KB `bay_buildings.bin` for GPU extrusion, plus hero **Hoover Tower**, **Stanford Stadium**, **Dumbarton Bridge**, and **San Mateo–Hayward Bridge**.
- **Web Edition Parity & Verification**: Upgraded Stanford Dish with real eroded heightmap, 5-layer stochastic shader, shared GLBs, Distant Vista, 5 **Quality Presets** (`F1`–`F5` + Journal ink checkboxes), and `web/vercel.json`.

---

## Upcoming

### Milestone 3 — AAA Photorealistic Browser Rendering Overhaul *(Priority #1)*
*Goal: Elevate Stanford Dish in Web Edition to true AAA photorealism in modern browsers, rivaling flagship desktop engines via modern Three.js WebGPU / WebGL2 rendering, high-res photogrammetry, multi-LOD hero geometry, physical atmosphere, and rigorous visual verification.*

- [ ] **Next-Gen Renderer & Filmic HDR Pipeline**:
  - Adopt Three.js WebGPU renderer (with seamless WebGL2 fallback) + 16-bit HDR render target, **AgX / ACES Filmic** tone mapping, physical exposure / auto-exposure, subtle optical bloom, and crisp anti-aliasing (TAA / MSAA / SMAA) tuned across `F1`–`F5`.
- [ ] **AAA Terrain Shading & Micro-Detail**:
  - Upgrade ground photogrammetry to **2K/4K KTX2 (Basis Universal)** textures (Albedo, Normal, Roughness, AO, Height/Displacement) for `F4`/`F5` with lazy resolution tiering.
  - True **Parallax Occlusion Mapping (POM)** + world-space triplanar cliff texturing + 3-tap stochastic hex-tiling + macro/micro detail normal blending so close-up trail asphalt, decomposed granite, dry grass, and Franciscan bedrock look razor-sharp at boot level.
  - Higher-resolution terrain mesh / CDLOD / quadtree tessellation near the hiker so eroded rills, trail berms, and rocky banks hold physical silhouette detail.
- [ ] **Hero LOD0 Flora, Dense Grass & Subsurface Lighting**:
  - Multi-LOD GPU-instanced flora (`LOD0` high-poly hero close-ups seamlessly blending to `LOD1`/`LOD2` at distance) with normal-mapped 4K bark, crisp alpha-tested / alpha-to-coverage serrated oak leaves, leaf **subsurface scattering (SSS)** backlit by the sun, and physically grounded root/boulder contact blending.
  - Dense wind-swept California wild oat grass & spring wildflower fields using GPU-instanced curved blades/clumps with smooth wind gusts, hiker-proximity bend, and seamless distance fade into terrain meadow shading.
  - Upgraded architectural hero detail on the **46 m Stanford Dish**, SRI hut, weathered redwood benches, and galvanized ranch fencing (PBR roughness variation, crisp bolts/trusses, realistic wood grain).
- [ ] **Physical Atmosphere, Volumetric Clouds, Shadows & Contact AO**:
  - Physically based Rayleigh/Mie **Sky Atmosphere** with true solar/lunar ephemeris, aerial perspective / distance haze scattering over the 40 km Bay Area **Distant Vista**, and sun-lit Bay water specular reflections + animated ripples.
  - Real-time raymarched **Volumetric Clouds** and Bay Area coastal marine-layer fog drifting over the Santa Cruz Mountains and SF Bay.
  - **Cascaded Shadow Maps (CSM)** with PCSS/VSM soft contact-hardening shadows, screen-space/ground-truth ambient occlusion (**GTAO**), and crisp bounced sky/sun indirect lighting (PMREM HDR environment probes dynamically updated by Time of Day & weather).
- [ ] **Cloud Visual QA Harness**:
  - Automated headless browser capture across all 7 canonical Stanford Dish verification cameras (`dish_manifest.json`) — close-up trail micro-detail, 46 m Dish, oak grove, ridge vista, binocular Hoover Tower zoom, golden hour — benchmarked directly against our AAA visual bar on every rendering iteration.

### Milestone 4 — Living World: Volumetric Weather, Water/Wetness, Wildlife & Live 3D GPS Aircraft
*Goal: Bring the AAA foothills to life with physically responsive weather, seasonal water, realistic native wildlife, live sky traffic, and spatial audio.*

- [ ] **Physically Responsive Live Weather & Wetness**:
  - Live Open-Meteo conditions driving volumetric cloud coverage, coastal marine fog, rain streaks & ground ripple splashes, dynamic wind gusts across trees/grass, and material wetness/puddle roughness darkening in eroded drainage channels.
- [ ] **Seasonal Creeks & Reflective Water**:
  - Realistic refractive/reflective flowing water along eroded watershed channels (modulated by live calendar **Season** and recent Bay Area rainfall) plus upgraded San Francisco Bay water shaders in the **Distant Vista**.
- [ ] **Live 3D GPS Aircraft with Acoustic Doppler Shift**:
  - Poll public Bay Area **ADS-B** flight feeds (`airplanes.live` / OpenSky) with realistic SFO/SJC/PAO/SQL corridor fallback when offline.
  - Render commercial jets & light prop planes (with contrails/navigation lights at dusk/night) in **true 3D GPS lat/lon/altitude** with physically exact speed-of-sound delay (`343 m/s`) and Web Audio **Doppler shift**.
- [ ] **Photorealistic Wildlife & 3D Spatial Audio**:
  - Smoothly animated Red-Tailed Hawks soaring on thermals, Mule Deer grazing and alerting, Wild Turkeys, and Monarch Butterflies.
  - Rich Web Audio spatial soundscape: rustling oak leaves, grass wind swells, birdsong, rain, aircraft Doppler flyovers, subtle uphill breath cues, and surface-aware footsteps.

### Milestone 5 — Extensible Diegetic Gear Models, Instant-Print Camera & Physical Polish
*Goal: Elevate every diegetic hand-held tool to AAA physical craftsmanship with extensible Gear Models and real instant-print photography.*

- [ ] **Extensible Gear Model Architecture**:
  - Data-driven **Gear Model** registry (`Camera`, `Watch`, `Binoculars`, `Headlamp`, `Compass`, `Backpack`) ready for unlocking and swapping faithfully modeled real-world gear variants.
- [ ] **Face-Held Instant-Print Camera & Journal Prints**:
  - Physically modeled starter instant-print film **Camera** raised to the eye with optical viewfinder, depth-of-field / exposure / flash / focus controls, shutter animation, and ejected **Print** developing over seconds in-hand — mountable into the **Journal** and exportable as a real image file.
- [ ] **AAA Diegetic Craftsmanship**:
  - High-detail PBR materials and lighting on the leather **Journal**, creased fiber-textured **Trail Map** / **Regional Map** / **Weather Forecast** sheets, metallic **Compass**, optical glass **Binoculars** (crisp telescopic zoom onto Distant Vista skyscrapers & Wildlife), analog **Watch**, and **Headlamp** volumetric beam at Twilight/Night.

### Milestone 6 — All 12 Bay Area Trails via Cloud Pipeline & Public Release
*Goal: Bring all remaining 11 iconic Bay Area Trails up to the exact same AAA LiDAR, photogrammetry, biome, and Distant Vista standard using `tools/` in the cloud.*

- [ ] **Cloud Biome & Landmark Expansion Packs (`tools/` → `web/public/shared/common/`)**:
  - Coast Redwoods, Douglas Fir, Sword Ferns, Bay Laurel, Manzanita, California Poppies, Lupines, Serpentine grassland.
  - Landmark architecture: Deer Hollow Red Barn & corral, Mission Peak Pole, Almaden Quicksilver brick mine furnace ruins, Black Mountain radio station, Purisima Creek footbridges, Trailhead kiosks & trail markers.
- [ ] **Batch Cloud Rollout of 11 Remaining Trails**:
  - Windy Hill Open Space · Mission Peak · Rancho San Antonio · Arastradero Preserve · Edgewood Park · Pulgas Ridge · Russian Ridge · Foothills Nature Preserve · Black Mountain · Purisima Creek Redwoods · Almaden Quicksilver.
- [ ] **CDN Asset Scaling & Final Production Release**:
  - Move multi-Trail high-res KTX2/GLB bundles to external object storage (e.g. Cloudflare R2 via `VITE_ASSET_BASE_URL`) as total assets grow past ~100 MB, verify smooth performance across `F1`–`F5` on desktop/laptop/mobile, and ship production release on Vercel.
