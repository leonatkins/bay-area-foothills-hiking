# Bay Area Foothills — Roadmap

AAA photorealistic, 100% diegetic first-person hiking game across 12 iconic San Francisco Bay Area foothill **Trails**, developed and deployed **100% in the cloud** for modern browsers (**Web Edition** on Vercel). The archived Unreal Engine 5.3 **Desktop Edition** (Milestones 1–2) is preserved on the `desktop` branch.

References: [Game design](docs/GAME_DESIGN.md) · [CONTEXT.md](CONTEXT.md) · [Realism Assurance Plan](docs/REALISM_ASSURANCE.md) · [Reference Photos](docs/references/README.md) · [ADR 0010 (Open 3D Vista + Live World)](docs/adr/0010-baked-open-3d-distant-vista-and-live-world.md) · [ADR 0011 (Gear Models + Instant Camera)](docs/adr/0011-extensible-gear-models-and-instant-print-camera.md) · [ADR 0012 (Cloud-Native Web Flagship & AAA Visuals)](docs/adr/0012-cloud-native-web-flagship-aaa-visuals-and-parked-desktop.md)

---

## Core Product Principles
- **Absolute AAA Visual Quality First (Real-Photo Judge Gate)**: Visual photorealism is the #1 priority, governed by [`docs/REALISM_ASSURANCE.md`](docs/REALISM_ASSURANCE.md). Renders are graded side-by-side against real-life Bay Area Trail photographs (`docs/references/<trail-id>/`) by a fresh blinded AI vision-judge subagent plus final owner sign-off. Six playable **Quality Presets** (`F1`–`F6`) scale from mobile up to **`F6 Photorealistic Max`** (**WebGPU-first**, WebGL2 fallback, **`>= 60 FPS` on RTX 5080**), with startup GPU probing highlighting recommended (**green**) vs. unrecommended (**red**) presets in the **Journal** back cover and progressive tiered background streaming (`2K`/`4K` KTX2 + `LOD0`).
- **100% Cloud-Native Workflow**: Every part of development — Three.js rendering, Linux/Python/C++20 USGS LiDAR & photogrammetry asset generation (`tools/`), headless browser visual verification, and Vercel deployment — runs purely in the cloud with zero local PC/workstation dependency.
- **100% Live-Synced Bay Area Authenticity**: Live Pacific **Time of Day** (offsettable only by resting on a trail bench), real star/moon/sun ephemeris, Bay Area magnetic declination (`~13.0°E`), live Bay Area Open-Meteo weather, strictly live calendar **Season** (green winter/spring + wildflowers ↔ golden summer/fall), and live 3D GPS **Aircraft** (with offline corridor fallback).
- **Free Off-Trail Roam & Solitary Stillness**: Roam freely off-trail inside realistic physical bounds overlooking a real **Distant Vista** detailed enough for **Binoculars**; no human NPCs on-trail, while preserving authentic ambient life (native **Wildlife**, real **grazing cattle** in Dish pastures, live 3D **Aircraft**, distant night freeway/city lights).
- **Contemplative Physical Realism Without Tedium**: Zero HUD, zero stamina bars/survival stats; true-to-life human pace (`~1.5 m/s` walk / `~3.2 m/s` jog + Tobler slope slowdown + natural step-over), real **CC0 field recordings** with 3D spatialization/Doppler, and progression via `Visited` / `Hiked` / `Completed` **Journal** **Entries**, **Wildlife** logs, and mounted instant-camera **Prints** using extensible **Gear Models**.

---

## Status Overview

| Phase | Focus | Target | Status |
| :--- | :--- | :--- | :--- |
| **Web v2.0** | Living Foothills (12 Trails, diegetic gear, live weather) | Web (`web/`) | **Done** |
| **Milestone 1** | UE 5.3 reference renderer, USGS LiDAR erosion, 4K photogrammetry | Archived (`desktop` branch) | **Done** |
| **Milestone 2** | Shared Asset Pool, hybrid flora, real 3D Distant Vista, Stanford Dish Web upgrade | Web + Cloud `tools/` | **Done** |
| **[Milestone 3](docs/MILESTONE_3.md)** | **AAA Photorealistic Browser Rendering Overhaul** (`F1`–`F6`, GPU probe, progressive streaming, WebGPU/WebGL2, 4K KTX2 PBR, POM, LOD0 flora, volumetric atmosphere, CSM, GTAO, AgX HDR, blind real-photo judge) | Web (`web/`) + `tools/` | **Next (Priority #1)** |
| **Milestone 4** | Living World & Physical Realism: human pace/Tobler/step-over, `~13.0°E` Compass, volumetric weather, wet surfaces/creeks, realistic Wildlife + Dish grazing cattle, live 3D GPS Aircraft w/ Doppler & CC0 field audio | Web (`web/`) | Planned |
| **Milestone 5** | Extensible Gear Models, face-held instant-print Camera + Journal Prints, physical diegetic polish | Web (`web/`) | Planned |
| **Milestone 6** | All 11 remaining Bay Area Trails (gated on Stanford Dish passing all 4 Assurance gates), CDN streaming (`VITE_ASSET_BASE_URL`), & public release | Web (`web/`) + `tools/` | Planned |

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

## Immediate priority • Playable Web Edition

Deliver a [browser playtest](docs/PLAYTEST.md) within days from the existing build. AI handles engineering, verification and documentation. Keep each improvement independently playable and push tested increments to the working branch. The full Milestone 3 review applies to the upgraded renderer. Leave the Desktop Edition parked.

## Upcoming

### Milestone 3 — AAA Photorealistic Browser Rendering Overhaul *(Priority #1)*
Follow the [13-phase upgrade plan](docs/MILESTONE_3.md). Start with the [Stanford Dish evidence gaps](docs/references/dish/COVERAGE.md) and a reproducible benchmark. Use the oak grove as the first detailed environment. Apply the [Realism Assurance Plan](docs/REALISM_ASSURANCE.md) throughout.

- [ ] **Baseline and diagnostics (3.1)** — Match field photographs to the seven shot IDs, record a walking route and retain independent test views. Track provenance, coverage and performance from the first pass.

- [ ] **Next-Gen Renderer, Hardware Probe & 6-Preset Ladder (`F1`–`F6`)**:
  - Adopt Three.js WebGPU renderer (with seamless WebGL2 fallback) + 16-bit HDR render target, **AgX / ACES Filmic** tone mapping, physical exposure / auto-exposure, subtle optical bloom, and crisp anti-aliasing (TAA / MSAA / SMAA) across **6 playable presets** (`F1 Battery` → **`F6 Photorealistic Max`**, `>= 60 FPS` on RTX 5080).
  - Add startup GPU/WebGPU hardware analyzer highlighting recommended (**green**) vs. unrecommended (**red**) presets in the **Journal** back cover, auto-selecting the highest green preset, booting fast on base assets, and progressively streaming missing `2K`/`4K` KTX2 textures & `LOD0` hero meshes in the background (browser-cached).
- [ ] **AAA Terrain Shading & Micro-Detail**:
  - Upgrade ground photogrammetry to **2K/4K KTX2 (Basis Universal)** textures (Albedo, Normal, Roughness, AO, Height/Displacement) for `F4`–`F6` with lazy resolution tiering.
  - True **Parallax Occlusion Mapping (POM)** + world-space triplanar cliff texturing + 3-tap stochastic hex-tiling + macro/micro detail normal blending so close-up trail asphalt, decomposed granite, dry grass, and Franciscan bedrock look razor-sharp at boot level.
  - Higher-resolution terrain mesh / CDLOD / quadtree tessellation near the hiker so eroded rills, trail berms, and rocky banks hold physical silhouette detail.
- [ ] **Hero LOD0 Flora, Dense Grass & Subsurface Lighting**:
  - Multi-LOD GPU-instanced flora (`LOD0` high-poly hero close-ups seamlessly blending to `LOD1`/`LOD2` at distance) with normal-mapped 4K bark, crisp alpha-tested / alpha-to-coverage serrated oak leaves, leaf **subsurface scattering (SSS)** backlit by the sun, and physically grounded root/boulder contact blending.
  - Dense wind-swept California wild oat grass & spring wildflower fields using GPU-instanced curved blades/clumps with smooth wind gusts, hiker-proximity bend, and seamless distance fade into terrain meadow shading.
  - Upgraded architectural hero detail on the **46 m Stanford Dish**, SRI hut, weathered redwood benches, and galvanized ranch fencing (PBR roughness variation, crisp bolts/trusses, realistic wood grain).
- [ ] **Physical Atmosphere, Volumetric Clouds, Shadows & Contact AO**:
  - Physically based Rayleigh/Mie **Sky Atmosphere** with true solar/lunar/star ephemeris, aerial perspective / distance haze scattering over the 40 km Bay Area **Distant Vista**, and sun-lit Bay water specular reflections + animated ripples.
  - Real-time raymarched **Volumetric Clouds** and Bay Area coastal marine-layer fog drifting over the Santa Cruz Mountains and SF Bay.
  - **Cascaded Shadow Maps (CSM)** with PCSS/VSM soft contact-hardening shadows, screen-space/ground-truth ambient occlusion (**GTAO**), and crisp bounced sky/sun indirect lighting (PMREM HDR environment probes dynamically updated by Time of Day & weather).
- [ ] **Real-Photo Blind-Judge Cloud Visual QA**:
  - Curate GPS/heading/FOV/time/season-matched real Stanford Dish photos in `docs/references/dish/`; capture all 7 canonical cameras (`dish_manifest.json`) in a headless cloud browser and evaluate side-by-side via a **fresh blinded AI vision-judge subagent** + final owner sign-off.

- [ ] **Asset continuity and close inspection (3.3–3.11)** — Preserve individual features across streaming, offline use, regeneration and rollback. Verify the same generator at a second Stanford Dish location.
- [ ] **Integration and sign-off (3.12–3.13)** — Run automated walking and close inspection tests, review held-out views and verify locked F6 at 3840 × 2160 output on the owner's RTX 5080. Require sustained ≥60 rendered FPS, allowing high-quality upscaling and excluding generated frames. Complete the [Milestone 3 checklist](docs/MILESTONE_3.md#completion-checklist).

### Milestone 4 — Living World, Physical Locomotion & Audio Realism
*Goal: Pass the mechanical and audio Realism Assurance gates on Stanford Dish — realistic movement & Compass declination, live weather/water, photorealistic wildlife + Dish grazing cattle, live 3D GPS Aircraft Doppler, and real CC0 field recordings.*

- [ ] **Human Locomotion & Terrain Physics**:
  - True-to-life pace (`~1.5 m/s` walk, `~3.2 m/s` jog) modulated by **Tobler's hiking function** slope-grade slowdown, wet/loose surface footing, steep-slope blocking, natural **step-over** (replacing arcade jump), and subtle uphill breath audio cues.
- [ ] **Physically Responsive Live Weather & Wetness**:
  - Live Open-Meteo conditions driving volumetric cloud coverage, coastal marine fog, rain streaks & ground ripple splashes, dynamic wind gusts across trees/grass, and material wetness/puddle roughness darkening in eroded drainage channels.
- [ ] **Seasonal Creeks & Reflective Water**:
  - Realistic refractive/reflective flowing water along eroded watershed channels (modulated by live calendar **Season** and recent Bay Area rainfall) plus upgraded San Francisco Bay water shaders in the **Distant Vista**.
- [ ] **Live 3D GPS Aircraft with Acoustic Doppler Shift**:
  - Poll public Bay Area **ADS-B** flight feeds (`airplanes.live` / OpenSky) with realistic SFO/SJC/PAO/SQL corridor fallback when offline.
  - Render commercial jets & light prop planes (with contrails/navigation lights at dusk/night) in **true 3D GPS lat/lon/altitude** with physically exact **`343 m/s` speed-of-sound delay** and Web Audio **Doppler shift**.
- [ ] **Photorealistic Wildlife, Dish Grazing Cattle & Real CC0 Spatial Audio**:
  - Replace primitive cone/box wildlife meshes with photorealistic rigged/animated native species (Red-Tailed Hawks, Mule Deer, Wild Turkeys, Monarch Butterflies) plus authentic **grazing cattle** in Stanford Dish pastures (zero human NPCs on-trail).
  - Replace pure oscillator/noise beds with **real CC0 field recordings** (authentic Bay Area birdsong: Red-Tailed Hawk, California Quail, Scrub-Jay, Western Meadowlark; surface-specific footsteps; oak wind; rain) with 3D HRTF Web Audio spatialization.

### Milestone 5 — Extensible Diegetic Gear Models, Instant-Print Camera & Physical Polish
*Goal: Elevate every diegetic hand-held tool to AAA physical craftsmanship with extensible Gear Models and real instant-print photography.*

- [ ] **Extensible Gear Model Architecture**:
  - Data-driven **Gear Model** registry (`Camera`, `Watch`, `Binoculars`, `Headlamp`, `Compass`, `Backpack`) ready for unlocking and swapping faithfully modeled real-world gear variants.
- [ ] **Face-Held Instant-Print Camera & Journal Prints**:
  - Physically modeled starter instant-print film **Camera** raised to the eye with optical viewfinder, depth-of-field / exposure / flash / focus controls, shutter animation, and ejected **Print** developing over seconds in-hand — mountable into the **Journal** and exportable as a real image file.
- [ ] **AAA Diegetic Craftsmanship**:
  - Apply true Bay Area **magnetic declination (`~13.0°E`, per Trail)** and fluid damping to the metallic **Compass**; add optical focus/sway to **Binoculars** (crisp telescopic zoom onto Distant Vista skyscrapers & Wildlife); upgrade PBR detail on the leather **Journal**, creased fiber-textured **Trail Map** / **Regional Map** / **Weather Forecast** sheets, analog **Watch**, and **Headlamp** volumetric beam at Twilight/Night.

### Milestone 6 — All 12 Bay Area Trails via Cloud Pipeline & Public Release
*Goal: Once **Stanford Dish** passes all four Assurance gates (visual real-photo judge + owner sign-off, `F6 >= 60 FPS` on RTX 5080, mechanical, and audio), roll out the remaining 11 iconic Bay Area Trails through `tools/` in the cloud.*

- [ ] **Cloud Biome & Landmark Expansion Packs (`tools/` → `web/public/shared/common/`)**:
  - Coast Redwoods, Douglas Fir, Sword Ferns, Bay Laurel, Manzanita, California Poppies, Lupines, Serpentine grassland.
  - Landmark architecture: Deer Hollow Red Barn & corral, Mission Peak Pole, Almaden Quicksilver brick mine furnace ruins, Black Mountain radio station, Purisima Creek footbridges, Trailhead kiosks & trail markers.
- [ ] **Batch Cloud Rollout of 11 Remaining Trails**:
  - Windy Hill Open Space · Mission Peak · Rancho San Antonio · Arastradero Preserve · Edgewood Park · Pulgas Ridge · Russian Ridge · Foothills Nature Preserve · Black Mountain · Purisima Creek Redwoods · Almaden Quicksilver.
- [ ] **CDN Asset Scaling & Final Production Release**:
  - Move multi-Trail high-res KTX2/GLB bundles to external object storage (e.g. Cloudflare R2 / Vercel Blob via `VITE_ASSET_BASE_URL`) as total assets grow past ~80–100 MB, verify smooth performance across `F1`–`F6` on mobile/laptop/desktop/RTX 5080, and ship production release on Vercel.
