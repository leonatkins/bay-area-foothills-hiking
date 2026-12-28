# 0012: Cloud-Native Web Flagship (AAA Visual Priority) & Parked Desktop Branch

Supersedes [ADR 0008](0008-monorepo-consolidation.md) and [ADR 0009](0009-desktop-flagship-web-companion-and-shared-pool.md).

We pivot `main` to a **100% cloud-native, Web-first flagship** (`web/` + cross-platform `tools/`) whose #1 engineering priority is **absolute AAA photorealistic visual quality in the browser**, and archive the Unreal Engine 5.3 **Desktop Edition** on the `desktop` branch (parked at Milestone 2 commit `6b01cfd`).

## Why

- **Zero local workstation dependency**: Developing, building, running the USGS LiDAR / CC0 photogrammetry / 3D flora / OSM Distant Vista asset pipeline, visually verifying renders, and deploying to Vercel can all happen 100% in the cloud on Linux — eliminating friction from UE 5.3 installs, Windows/Mac local builds, and manual hardware transfers.
- **Uncompromised AAA visual quality as the flagship goal**: Rather than treating **Web Edition** as a "lightweight compromised companion" to UE 5.3, all rendering investment now concentrates on pushing modern browser graphics (WebGPU / WebGL2 via Three.js) to photo-indistinguishable AAA realism across 6 playable **Quality Presets** (`F1`–`F6`), with **`F6 Photorealistic Max`** engineered to sustain `>= 60 FPS` on an RTX 5080 while `F1`–`F5` scale smoothly across hardware (see [`docs/REALISM_ASSURANCE.md`](../REALISM_ASSURANCE.md)).
- **Clean repository without losing Desktop history**: Parking `desktop/` (UE 5.3 `.uproject`, `Config/`, `Content/`, UE scripts, and 35 MB of UE verification screenshots) on `origin/desktop` preserves all Milestone 1–2 Desktop work intact while keeping `main` lean, searchable, and focused.

## Technical Direction for AAA Browser Visuals

- **High-resolution photogrammetry & micro-detail**: 2K/4K CC0 PBR textures (with KTX2/Basis Universal GPU compression for fast load & low VRAM), stochastic hex-tiling to eliminate repetition, Parallax Occlusion Mapping (POM), world-space triplanar cliffs, and micro-normal detail maps.
- **Hero-grade geometry & foliage**: Multi-LOD instanced flora and landmarks (promoting full LOD0 botanical oaks, CC0 3D-scanned rocks/shrubs, dense wind-animated California wild oat grass, and 46 m Stanford Dish geometry on high presets) backed by lazy per-Trail streaming and external object storage (`VITE_ASSET_BASE_URL`) as assets grow.
- **Physical atmosphere, lighting & post-processing**: Physically based Rayleigh/Mie sky atmosphere synced to real Pacific **Time of Day**, volumetric clouds and Bay Area coastal marine-layer fog, Cascaded Shadow Maps (CSM) with soft filtering, screen-space/ground-truth ambient occlusion (GTAO), realistic water & wet-surface response, HDR AgX/ACES filmic tone mapping, subtle optical bloom, and crisp anti-aliasing (TAA/MSAA/SMAA) targeting WebGPU with clean WebGL2 fallback.
- **Cloud-native asset pipeline (`tools/`)**: All USGS 3DEP LiDAR fetching, C++20 hydraulic/thermal erosion (`g++`), Poly Haven 4K photogrammetry downloading (pure Python replacing PowerShell), botanical GLB synthesis, and 3D OpenStreetMap **Distant Vista** generation run natively on Linux using `.cache/` (gitignored) and output directly into `web/public/shared/`.

## Consequences

- `main` contains `web/`, `tools/`, `docs/`, `CONTEXT.md`, and `roadmap.md`.
- Vercel deployment (`Root Directory = web`) continues working with zero configuration changes.
- All Milestone 1–2 Unreal Engine 5.3 Desktop Edition files remain preserved on the `desktop` branch (`origin/desktop`) if Desktop development is ever resumed.
