# Realism Assurance Plan — Bay Area Foothills

> **Status:** Active Governance Specification (Single Source of Truth)
> **Scope:** Cloud-native **Web Edition** (`web/` + `tools/`) — archived UE 5.3 **Desktop Edition** resides on branch `origin/desktop` (`6b01cfd`).
> **Enforcement:** Enforced automatically on every session via [`.agents/rules/realism-assurance.md`](../.agents/rules/realism-assurance.md) and [`AGENTS.md`](../AGENTS.md).

---

## North Star & Pass Criteria

Bay Area Foothills must feel indistinguishable from standing on a real San Francisco Bay Area foothill **Trail**. Visual, mechanical, audio, and ecological shortcuts are never acceptable substitutes for engineering rigor.

| Dimension | Pass Bar |
| :--- | :--- |
| **Visual Realism** | Side-by-side comparison of live browser renders against **real-life Bay Area Trail photographs** of the exact same scene (matched GPS, heading, FOV, time of day, and season). A scene passes only when it fools a **fresh blinded AI vision-judge subagent** and receives **final human sign-off** from the project owner. |
| **Performance** | Every hardware-recommended (**green**) **Quality Preset** — explicitly including **`F6 Photorealistic Max`** at 3840 × 2160 output on the owner's **RTX 5080** — must remain smoothly playable at **`>= 60 FPS`** during live gameplay. |
| **Mechanical & Sensory Realism** | High physical authenticity without tedium: real human pace and slope physics, surface/wetness footing, natural step-over, true magnetic declination, physical optics, and real CC0 field recordings with 3D spatialization/Doppler — strictly **zero HUD** and **zero survival/stamina bars**. |
| **Real-World Authenticity** | **100% real Bay Area sources** for terrain, path geometry, **Landmarks**, native botanical species, sun/moon/star ephemeris, magnetic declination (`~13.0°E`), live weather, and the 40 km **Distant Vista**. Zero generic biomes or invented landmarks. |

---

## Pillar 1 — Visual Realism & Real-Photo Judge Verification Loop

### 1.1 Ground-Truth Reference Curation (`docs/references/<trail-id>/`)
- Every **Trail** maintains curated real-world reference photographs under [`docs/references/`](references/README.md) (`docs/references/<trail-id>/`) sourced from Creative Commons / public-domain Bay Area photography plus any owner-supplied photos.
- Each photo records exact GPS lat/lon, heading, elevation, FOV estimate, capture date/season, Pacific **Time of Day**, weather condition, and license/attribution in `docs/references/<trail-id>/manifest.json`.
- Archived Unreal Engine 5.3 **Path Tracer** renders on branch `origin/desktop` serve purely as secondary material/lighting reference — **real photographs are the primary pass benchmark**.

### 1.2 Automated Cloud Blind-Judge Loop
On every visual/rendering iteration:
1. **Headless Capture**: Render all canonical verification cameras for the active Trail (e.g., `web/public/shared/dish/dish_manifest.json`) in a headless cloud browser at the target preset (`F5`/`F6` reference tier, plus spot-checks on `F1`–`F4`), matching each reference photo's pose, FOV, season, and Pacific time.
2. **Blinded Judge Evaluation**: Invoke a fresh, blinded AI vision-judge subagent (`research` or clean evaluation context with no implementation rationale attached) comparing game renders side-by-side against matched real Bay Area photographs.
3. **Tell Itemization**: The judge must explicitly list every remaining synthetic "tell", checking:
   - Plastic or overly uniform specular response / incorrect roughness variation
   - Visible texture tiling, low-res texel blur at boot level, or missing POM depth
   - Floating/sinking props, grass, boulders, fences, or missing contact ambient occlusion
   - Flat/boxy silhouettes (terrain ridges, Dish trusses, oak canopies, rocks, wildlife, cattle)
   - Lighting, shadow hardness, exposure, color temperature, or golden/green seasonal mismatch
   - Flat fog vs. realistic coastal marine layer & aerial perspective over the **Distant Vista**
   - Low-poly wildlife/cattle meshes, stiff animations, shimmer, aliasing, or shadow acne
4. **Iterate Until Clean**: Fix every reported tell and re-run a fresh judge pass. Do not declare victory while any credible synthetic tell remains.
5. **Final Human Sign-Off**: Present final matched photo-vs-render comparisons to the project owner for sign-off before marking a Trail's visual gate passed.

### 1.3 AAA Browser Rendering Architecture Standard
- **Renderer & HDR Pipeline**: **WebGPU-first** (offloading maximum compute/draw work to the RTX 5080 and modern GPUs) with automatic, seamless **WebGL2 fallback**. 16-bit floating-point HDR render pipeline, **AgX / ACES Filmic** tone mapping, physical exposure / gentle auto-exposure, subtle optical bloom, and crisp anti-aliasing (**TAA / MSAA / SMAA**).
- **Terrain & Photogrammetry**: **2K/4K KTX2 (Basis Universal)** PBR textures (Albedo, Normal, Roughness, AO, Height/Displacement) for `F4`–`F6`; true **Parallax Occlusion Mapping (POM)**; **3-tap stochastic hex-tiling**; **world-space triplanar cliff texturing**; macro/micro detail normal blending at boot level; and higher-density / **CDLOD / quadtree** near-hiker terrain tessellation so eroded rills, trail berms, and rocky banks hold physical silhouette detail.
- **Hero Flora, Dense Grass & Landmarks**: Multi-LOD GPU-instanced flora (`LOD0` high-poly hero close-ups smoothly blending to `LOD1`/`LOD2` at distance) with normal-mapped 4K-sourced bark, crisp alpha-to-coverage serrated oak leaves, **backlit leaf subsurface scattering (SSS)**, and grounded root/boulder contact blending. Dense wind-swept California wild oat grass and seasonal wildflowers using GPU-instanced curved blades/clumps with gust waves, hiker-proximity bend, and seamless distance fade into terrain meadow shading. High-craft hero meshes for the **46 m Stanford Dish**, SRI hut, redwood benches, kiosks, and galvanized ranch fencing (PBR roughness variation, crisp bolts/trusses, weathered grain).
- **Physical Atmosphere, Shadows, AO & Water**: Physically based Rayleigh/Mie **Sky Atmosphere** synced to real solar/lunar/star ephemeris; aerial perspective haze over the 40 km Bay Area **Distant Vista**; raymarched **volumetric clouds** and Bay Area coastal marine-layer fog; **Cascaded Shadow Maps (CSM)** with PCSS/VSM contact-hardening soft shadows; screen-space / **Ground-Truth Ambient Occlusion (GTAO)**; dynamic **PMREM** environment probes reacting to Time of Day and weather; and physically grounded San Francisco Bay water / wet-surface specular darkening.

---

## Pillar 2 — Hardware Analysis, 6 Playable Quality Presets (`F1`–`F6`) & Tiered Streaming

### 2.1 Six Playable Quality Presets (`F1`–`F6`)
The preset ladder scales seamlessly from mobile browsers to uncompromised RTX 5080 WebGPU visuals — without changing Trail geometry, layout, or gameplay mechanics.

| Preset | Tier Name | Target Hardware (≥ 60 FPS) | Texture Tier | Mesh / Flora LOD | Grass & Detail Density | Shadows, Atmosphere & Post-FX | Est. Active VRAM / Trail DL |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`F1`** | **Battery** | Mobile browsers, older ultrabooks | `512 px` WebP / KTX2 | `LOD2` simplified | Sparse clusters | Baked/simple sun shadow, basic fog, FXAA, DPR `≤ 0.85` | `< 150 MB` VRAM · `~10–15 MB` DL |
| **`F2`** | **Low** | Thin & light integrated laptops | `1K` WebP / KTX2 | `LOD2` + hero landmarks | Light | 1024 px shadow map, basic sky dome, FXAA, DPR `≤ 1.0` | `~250 MB` VRAM · `~20–30 MB` DL |
| **`F3`** | **Medium** | Modern integrated / base Apple Silicon | `1K–2K` KTX2 | `LOD1` mid, `LOD2` far | Moderate | 2-cascade CSM (2048 px), AgX HDR, SMAA, DPR `≤ 1.25` | `~500 MB` VRAM · `~45–70 MB` DL |
| **`F4`** | **High** | M-series Pro / mid discrete GPUs | `2K` KTX2 PBR | `LOD0` close (`≤ 30 m`), `LOD1`/`LOD2` far | Dense | 3-cascade CSM, basic SSAO/GTAO, volumetric fog, DPR `≤ 1.5` | `~1.0–1.5 GB` VRAM · `~90–140 MB` DL |
| **`F5`** | **Ultra** | High-end discrete / M-series Max GPUs | `2K–4K` KTX2 PBR + POM | `LOD0` extended (`≤ 60 m`), `LOD1` far | Very dense + wind gusts | 4-cascade CSM, GTAO, raymarched clouds, HDR bloom, TAA/SMAA, DPR `≤ 1.75` | `~2.5–3.5 GB` VRAM · `~180–260 MB` DL |
| **`F6`** | **Photorealistic Max** | **RTX 5080** & flagship GPUs (**WebGPU**, ≥ 60 FPS) | **Full `4K` KTX2 PBR** (Albedo/Nrm/Rough/AO/Height) + POM + triplanar | **Full `LOD0` hero meshes** (wide range) + CDLOD terrain | Max continuous wind-swept grass, wildflowers, micro-debris | Full 4-cascade PCSS CSM, GTAO, raymarched volumetric clouds + marine fog, dynamic PMREM, SSS foliage, AgX HDR + optical bloom + TAA, DPR up to `2.0` | `~4–8 GB` VRAM · `~300–500 MB` DL (cached) |

### 2.2 Startup Hardware Probe & Green/Red Journal Indicator
- On startup, the app runs a non-blocking hardware probe inspecting:
  - **WebGPU** `navigator.gpu.requestAdapter()` limits, features (float16, BC/ASTC texture compression, max buffer/texture sizes, compute availability), and adapter info.
  - **WebGL2** fallback renderer string (`WEBGL_debug_renderer_info`), `MAX_TEXTURE_SIZE`, anisotropic filtering, and float render-target support.
  - Optional `navigator.deviceMemory`, hardware concurrency, and a brief startup frame-time micro-probe.
- Inside the **Journal** inside-back-cover preferences (the sole diegetic settings UI), each preset `F1`–`F6` is clearly marked:
  - **Green ink/highlight**: **Recommended** — expected to sustain **`>= 60 FPS`** comfortably within detected VRAM.
  - **Red ink/highlight**: **Unrecommended** — likely below `60 FPS` or over safe VRAM budget on this device.
- **User Override Always Allowed**: Every preset remains manually selectable regardless of red/green status.

### 2.3 Progressive Tiered Asset Streaming & Storage Scaling
- **Fast First Frame + Background Upgrade**: On first load, the app auto-selects the **highest green preset**, boots immediately with lightweight base assets so the Trail is playable right away, and **progressively streams** the selected preset's higher-tier `2K`/`4K` KTX2 textures and `LOD0` hero meshes in the background without hitching.
- **Caching & On-Demand Downloads**: Switching presets downloads **only the missing tier** for that preset. All downloaded bundles are aggressively cached (HTTP immutable headers + browser Cache API / IndexedDB) so users never re-download a tier twice.
- **Object Storage Threshold**: Keep Stanford Dish assets in-repo while total `web/public/shared/` payload stays compact; once total assets exceed **~80–100 MB** (or upon adding 4K `F6` packs / additional Trails), migrate heavy binary bundles to external object storage (Cloudflare R2 or Vercel Blob) behind the existing `VITE_ASSET_BASE_URL` env variable with a one-line config change.

---

## Pillar 3 — Mechanical, Physical & Diegetic Realism (Authentic Without Tedium)

Keep the game contemplative and frictionless (**zero HUD**, **zero stamina/hunger/thirst bars**, **zero tedious busywork**), while ensuring every physical interaction obeys real-world physics:

### 3.1 Human Locomotion & Terrain Physics
- **True-to-Life Pace**: Replace arcade speeds with realistic human speed — **`~1.5 m/s` (~3.4 mph) walking**, **`~3.2 m/s` (~7.2 mph) jogging** (since finger-pointed **Fast Travel** on the **Trail Map** / **Regional Map** covers long distances cleanly).
- **Tobler's Hiking Function (Slope Grade)**: Dynamically modulate walking/jogging velocity from terrain grade along the movement vector (slower uphill, careful braking on steep descents, fastest near slight `-5%` downhill).
- **Surface & Wetness Footing**: Slight traction/cadence differences across asphalt, gravel, dirt, dry grass, redwood duff, and wet rain-slicked surfaces.
- **Steep-Slope Blocking & Natural Step-Over**: Block impassable cliff/ravine slopes naturally with subtle sliding response. Replace arcade jumping with grounded **natural step-over / low-ledge mantle** over roots, curbstones, and small rocks.
- **Subtle Physical Feedback**: Footstep cadence, head-bob, and gentle uphill breath audio cues scaled to sustained grade — never screen clutter or stamina UI.

### 3.2 Physical Gear Fidelity (Extensible Gear Models)
- **Compass**: True Bay Area magnetic declination (**`~13.0°E`** at Stanford / Peninsula, computed dynamically per Trail coordinates) separating Magnetic North needle pointing from True North map grid, plus realistic fluid-damped spring swing.
- **Binoculars**: True optical magnification/FOV, subtle hand-breathing sway (steadier while seated on a bench), optical depth/focus clarity onto the 40 km **Distant Vista** and **Wildlife**, and subtle edge vignette / lens physics.
- **Camera (Extensible Gear Model)**: Starter instant-print film **Camera** raised to the eye with real optical viewfinder framing, functional physical controls on the modeled chassis (shutter, exposure wheel, focus/lens/flash switches), shutter click, and ejected **Print** that develops over seconds in-hand, mounts into the **Journal**, and exports as an image file.
- **Paper Maps & Weather Forecast**: Tactile creased fiber-textured **Trail Map**, **Regional Map**, and static **Weather Forecast** sheets taken from **Trail Bulletins** (refilling after 15 minutes when unobserved).
- **Watch & Headlamp**: Analog **Watch** tracking real Pacific **Time of Day** (offsettable only by resting on a bench); realistic **Headlamp** inverse-square falloff, subtle beam scatter in coastal fog/rain, and crisp paper illumination at Twilight/Night.

---

## Pillar 4 — Audio Realism

- **Real CC0 Field Recordings (No Pure Oscillator/Noise Synthesis)**: Replace pure procedural oscillators and filtered pink-noise beds in [`web/src/audio/soundscape.ts`](../web/src/audio/soundscape.ts) with curated, looping/randomized **CC0 real-world field recordings**:
  - Authentic Bay Area birdsong: **Red-Tailed Hawk**, **California Quail**, **California Scrub-Jay**, **Western Meadowlark** (diurnal/seasonal weighting).
  - Real surface-specific **footsteps**: asphalt, decomposed granite/gravel, compacted dirt, dry/wet grass, redwood duff, and weathered wood bridges.
  - Authentic foothill **wind** through oak canopies and dry summer oat grass, plus **rain** patter modulated by Open-Meteo intensity.
- **Physically Accurate 3D Web Audio Spatialization**:
  - HRTF `PannerNode` placement tied to terrain position, elevation, and canopy occlusion.
  - True **speed-of-sound delay (`343 m/s`)** and **acoustic Doppler shift** driven by live 3D GPS **Aircraft** velocity vectors relative to the hiker.
  - Subtle **uphill breath audio** and realistic gear foley (paper rustle, pencil scratch, brass lid click, shutter snap, instant film eject motor).

---

## Pillar 5 — Strict Geographic, Ecological, Astronomical & Ambient-Life Authenticity

- **Zero Generic Biomes or Invented Landmarks**: Every Trail's elevation grid (USGS 1m LiDAR + hydraulic/thermal erosion), trail geometry (OpenStreetMap), **Landmarks**, native botanical flora species, celestial sky, weather, and 40 km **Distant Vista** must originate from real-world Bay Area sources.
- **Live Ephemeris & Sky**: Real solar/lunar elevation, azimuth, and moon phase synced to Pacific Time at `~37.4°N`; real Northern Hemisphere star catalog positioned accurately for date/time/latitude; real Bay Area magnetic declination (`~13.0°E`).
- **Strictly Live Season & Weather**: Open-Meteo per-Trail live weather and strictly calendar-synced **Season** (green winter/spring + poppies/lupines ↔ golden summer/fall grasses + dry creeks).
- **Solitary Contemplative Trail + Authentic Ambient Life**:
  - **No human NPCs on-trail** (avoids uncanny-valley characters and preserves contemplative solitude).
  - **Authentic Living Presence**: Photorealistic native **Wildlife** (Red-Tailed Hawks, Mule Deer, Wild Turkeys, Monarch Butterflies), **real grazing cattle** in Stanford Dish pastures (authentic to the Stanford foothills), **live 3D GPS Aircraft** overhead (`airplanes.live` / OpenSky ADS-B with realistic SFO/SJC/PAO/SQL corridor fallback), and subtle distant Bay valley **freeway/city lights** emerging at Twilight and Night.

---

## Pillar 6 — Rollout Gate, Tie-Breaker Rule & Baseline Gap Audit

### 6.1 "Stanford Dish First" Vertical Slice Gate
No remaining Trail (`11` others) may begin full production migration until **Stanford Dish** clears **all four gates**:
1. **Visual Gate**: All 7 canonical Stanford Dish verification cameras (`dish_manifest.json`) pass the **fresh blinded AI vision-judge** against matched real Stanford Dish photographs **and** receive **final owner sign-off**.
2. **Performance Gate**: **`F6 Photorealistic Max`** sustains **≥60 rendered FPS** at **3840 × 2160 output** on the owner's **RTX 5080**. Lock adaptive quality and internal resolution for the [benchmark](MILESTONE_3.md#how-a-pass-works). High-quality upscaling is permitted. Exclude generated frames. Verify green/red recommendations in the **Journal** and progressive tiered downloads.
3. **Mechanical Gate**: True-to-life pace + Tobler slope physics + step-over, `~13.0°E` Compass declination, optical Binoculars sway/focus, and working diegetic Camera/Prints verified.
4. **Audio Gate**: Real CC0 Bay Area birdsong, footsteps, wind/rain, and live 3D GPS Aircraft Doppler/delay verified.

### 6.2 Ironclad Tie-Breaker Rule
When a browser constraint creates tension between **photo-indistinguishability** and **`>= 60 FPS`**, **never silently ship a fake/plastic shortcut and never silently miss `60 FPS`**. Optimize the underlying technique (WebGPU compute, KTX2 compression, instanced LODs, CDLOD, hybrid baking, temporal upsampling) until **both** pass. If genuinely blocked by platform limitations, **do not mark the task done** — record the issue in the **Open Realism Blockers** table below and surface it explicitly to the owner.

### 6.3 Realism Gap Audit (Updated on `feat/visual-and-perf-overhaul`)

| File / Module | Current State (Observed) | Gap vs. Realism Assurance Standard | Priority |
| :--- | :--- | :--- | :--- |
| [`web/src/main.ts`](../web/src/main.ts) + [`web/src/game/hardwareProbe.ts`](../web/src/game/hardwareProbe.ts) + [`web/src/world/vision.ts`](../web/src/world/vision.ts) | `THREE.WebGLRenderer` with HDR offscreen vision pass: **AgX filmic tone mapping**, quality-tiered **MSAA**, golden-angle multi-radius **Contact AO**, adaptive exposure, bloom, cloud shadows, sun shafts, binocular **ED optics** chromatic edge dispersion, startup GPU hardware probe driving **green/red Journal inside-back-cover indicators** (`F1`–`F6`) | Needs **WebGPU-first** renderer (with WebGL2 fallback), **TAA**, full **GTAO**, and **4-cascade CSM** | **P0** |
| [`web/src/types.ts`](../web/src/types.ts) + [`web/src/diegetic/journal3d.ts`](../web/src/diegetic/journal3d.ts) | `GraphicsQuality` defines **6 playable presets** (`F1`–`F6`: `'battery' \| 'low' \| 'medium' \| 'high' \| 'ultra' \| 'photorealistic'`) with `HardwareProbeResult` / `PresetRecommendation` and green/red Journal indicators | Needs **WebGPU adapter limit probing** and verified **RTX 5080 4K ≥60 FPS** hardware benchmark for `F6` | **P0** |
| [`web/src/world/realTerrain.ts`](../web/src/world/realTerrain.ts) | **`384×384` terrain mesh** (`~5.25 m` spacing, `294k` tris), `2048×2048` SDF continuous paving, **3-tap rotated stochastic anti-tiling**, **world-space triplanar cliffs**, boot-level tangent **parallax micro-relief** (`< 18 m`), worn **asphalt shoulders/tracks**, and rain-slicked **puddle PBR** flattening/darkening | Still uses `1K` WebP textures; needs CDLOD/quadtree near-hiker tessellation, **`2K`/`4K` KTX2 PBR** (Albedo/Normal/Rough/AO/Height), and progressive streaming | **P0** |
| [`web/src/world/goldenHour.ts`](../web/src/world/goldenHour.ts) | Physical Rayleigh/Mie sky + **dynamic sky PMREM**, **Milky Way galactic band**, **`1,650`-star catalog `ShaderMaterial`** (magnitude, B-V tint, twinkle), real **synodic lunar phase** Moon disc, live GOES-West/METAR/Open-Meteo volumetric clouds, topographic marine fog, and rain on Stanford Dish; legacy `atmosphere.ts` on other 11 Trails | Needs **4-cascade CSM**, true **GTAO**, **WebGPU** compute atmosphere/clouds, and migration of the other 11 Trails | **P0** |
| [`web/src/world/sharedAssets.ts`](../web/src/world/sharedAssets.ts) + [`plantGeometry.ts`](../web/src/world/plantGeometry.ts) / [`meadow.ts`](../web/src/world/meadow.ts) / [`hillsideBrush.ts`](../web/src/world/hillsideBrush.ts) / [`wind.ts`](../web/src/world/wind.ts) | Hybrid 4-LOD oaks/brush + 3-species meadow/wildflowers with **leaf/grass SSS**, **canopy wind rustle**, and **hiker boot parting**; triplanar 128 m-culled boulders; **building variation & night windows**; **animated SF Bay water**; **`1,446` Bay night lights** (1,050 city grid + 300 US-101/I-280 + 84 bridge + 12 aviation beacons) | Needs **`2K`/`4K` KTX2** tiered asset manifests, **progressive background streaming** + browser caching, and external object storage (`VITE_ASSET_BASE_URL`) above ~80–100 MB | **P0** |
| [`web/src/player/firstPersonController.ts`](../web/src/player/firstPersonController.ts) | Grounded `1.5` / `3.2 m/s` pace, Tobler grade response, wet footing, **steep-slope contour-sliding blocking** (`slope > 0.72`), visual **natural step-over** arc (`Space`, camera-only), and periodic **uphill breath exertion cues** (`onUphillExertion`, zero HUD) | Needs live playtest footing & grade feel validation | **P1** |
| [`web/src/diegetic/gear3d.ts`](../web/src/diegetic/gear3d.ts) | Real Bay Area **magnetic declination (`~13.0°E`)** on `BrassCompass3D` with `13°E` index, **AR glass lens**, and night **phosphor tip**; vintage instant-film rangefinder `FieldCamera3D` with ejecting 3D **developing Print** card (`~4.2 s` + PNG export); binocular **ED optics**, eyecup mask & sway | Needs real-photo visual polish pass and full Journal Print mounting UX verification | **P1** |
| [`web/src/world/wildlife.ts`](../web/src/world/wildlife.ts) | **Sculpted species fauna** (Red-Tailed Hawk, Mule Deer, Wild Turkey, Monarch Butterfly) with shared geometries/materials and `> 140 m` distance throttling, plus **12 Stanford Dish grazing cattle** (Black Angus & Hereford) in off-paving pastures | Replace sculpted procedural silhouettes with photorealistic **rigged/animated GLB fauna** | **P1** |
| [`web/src/audio/soundscape.ts`](../web/src/audio/soundscape.ts) + [`web/src/world/aircraft.ts`](../web/src/world/aircraft.ts) | **3D Web Audio HRTF** `PannerNode` spatialization, expanded birdsong synthesis, uphill breath cues, and **live/scheduled `AircraftSystem`** (ADS-B polling with SFO/SJC/PAO corridor fallback) driving **`343 m/s` delay & radial Doppler** | Replace procedural oscillators/noise beds with **real CC0 Bay Area field recordings** (birdsong, surface footsteps, oak wind, rain) | **P1** |

### 6.4 Pre-Merge Realism Verification Checklist
Before marking any rendering, asset, mechanical, or audio PR/milestone complete:
- [ ] **Typecheck & Build**: `cd web && npm run build` passes cleanly (`tsc --noEmit && vite build`).
- [ ] **Zero Console/Asset Errors**: Zero runtime JS errors, shader compile warnings, or missing 404 assets in headless browser verification.
- [ ] **Real-Photo Blind Judge (for visual changes)**: Fresh blinded AI vision-judge subagent compared rendered canonical cameras against matched photos in `docs/references/<trail-id>/` and logged zero unaddressed tells (or logged explicit Realism Blockers).
- [ ] **FPS & VRAM Check**: Target preset budgets respected (`F6 >= 60 FPS` on RTX 5080, green/red indicators accurate).
- [ ] **No Arcade Regression**: No HUD creep, no survival bars, no synthetic placeholders replacing real-world data, no unrecorded shortcuts.
- [ ] **Pipeline Portability**: Any asset-generation changes run cleanly in Linux/cloud via [`tools/`](../tools/README.md) with zero local PC dependency.

### 6.5 Open Realism Blockers Log

| ID | Area | Blocker Description | Impacted Preset / Gate | Opened | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `RB-001` | Visual / Benchmark | No matched real-world photographs or final owner sign-off yet for the [Stanford Dish shots](references/dish/COVERAGE.md). | Stanford Dish Visual Gate | 2026-12-27 | **Open** |
| `RB-002` | Renderer | Landed on `feat/visual-and-perf-overhaul`: AgX filmic tone mapping, dynamic sky PMREM, quality-tiered MSAA, golden-angle multi-radius Contact AO, binocular ED optics, Milky Way band, 1,650-star catalog `ShaderMaterial`, and synodic lunar phase. **Still open:** WebGPU backend, TAA, full GTAO, and 4-cascade CSM. | `F4`–`F6` Visual Gate | 2026-12-27 | **Open** |
| `RB-003` | Terrain & Assets | Landed on `feat/visual-and-perf-overhaul`: `384×384` terrain, 3-tap stochastic anti-tiling, world-space triplanar cliffs, boot-level parallax, asphalt shoulders/tracks, puddle PBR, leaf/grass SSS, canopy wind rustle, boot parting, building variation & night windows, animated SF Bay water, and `1,446` Bay night lights. **Still open:** `2K`/`4K` KTX2 PBR textures, CDLOD quadtree, and progressive background streaming. | `F4`–`F6` Visual Gate | 2026-12-27 | **Open** |
| `RB-004` | Presets / UX | Landed 6 presets (`F1`–`F6` incl. `photorealistic`), startup GPU hardware probe, and green/red Journal inside-back-cover indicators. **Still open:** WebGPU adapter limit probe and real **RTX 5080 4K ≥60 FPS** hardware benchmark. | Performance & UX Gate | 2026-12-27 | **Open** |
| `RB-005` | Locomotion & Gear | Landed steep-slope contour blocking, visual step-over, uphill breath cues, `~13.0°E` magnetic declination Compass (AR glass + phosphor tip), vintage instant-print developing Camera, and binocular ED optics. **Still open:** live playtest footing validation and final optical/print sign-off. | Mechanical Gate | 2026-12-27 | **Open** |
| `RB-006` | Wildlife & Audio | Landed sculpted species fauna, 12 Stanford Dish grazing cattle, 3D HRTF spatial audio, and live/scheduled Aircraft `343 m/s` delay & Doppler. **Still open:** photorealistic **rigged GLB fauna** and **real CC0 Bay Area field recordings** (replacing procedural oscillators/noise). | Authenticity & Audio Gate | 2026-12-27 | **Open** |
| `RB-007` | Other 11 Trails | Remaining 11 Trails still use procedural terrain/flora/landmarks (gated behind Stanford Dish vertical slice pass). | Milestone 6 Rollout Gate | 2026-12-27 | **Gated** |
| `RB-008` | Diegetic Hands | Upgraded procedural hands/arms (1024×1024 arm & 512×512 finger/nail PBR maps with micro-pores, coherent directional hairs, circular aspect-compensated moles & freckles, wrist-faded dorsal venous arch, palm lines, matte-velvet roughness, warm SSS shader, recessed rosy nails, flush watch strap, sealed binocular grip, fixed cool moonlit night bounce). Remaining hairline T-junction seam across WatchLeftArm Ring/Middle/Index MCP roots under raking golden-hour/night light is the ceiling of separate palm/finger primitive meshes; replace with a single welded rigged Blender/GLB hand mesh (plus tuck Watch3D 6 o'clock strap tail & re-audit on RTX 5080 F6). | `F4`–`F6` Visual Gate | 2026-12-31 | **Open** |

