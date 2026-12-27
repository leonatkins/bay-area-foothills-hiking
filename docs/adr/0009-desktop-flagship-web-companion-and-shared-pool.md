# 0009: Desktop Flagship, Web Companion & Optimized Shared Asset Pool

**Desktop Edition** (`desktop/`) is the flagship full-fidelity simulation (heavy physics, hydrodynamics, Path Tracing, full physical gear fidelity), while **Web Edition** (`web/`) is a lightweight browser-playable companion built from the exact same real-world Trails, terrain, textures, and 3D assets without chasing Desktop-only physics or rendering simulations.

To keep repository size and Web downloads small as the game scales to 12 Trails, the Shared Asset Pipeline splits output into a shared global pool (`web/public/shared/common/` — reusable textures, hybrid CC0/botanical dual-LOD flora, shared Bay Area horizon/building assets) plus compact lazy-loaded per-Trail bundles (`web/public/shared/<trail>/`), using aggressive geometry compression (Meshopt/quantization), GPU instancing, and procedural expansion on load behind a configurable `VITE_ASSET_BASE_URL` so multi-Trail bundles can later move to external object storage (e.g. Cloudflare R2) with a one-line config change.

## Considered Options

- **Strict 100% engine parity:** Rejected because re-implementing every UE 5.3 physics/rendering simulation in Three.js roughly doubles engineering effort across all milestones without improving Web playability.
- **100% external Megascans/paid 3D library:** Rejected because Megascans licensing prohibits exporting meshes into a public Web repository; instead we use a hybrid approach (CC0 3D scans first + Blender/Python botanical generators textured with 4K CC0 bark/leaf scans for unique California species and landmarks).
- **External object storage from day one:** Deferred until total Web assets exceed ~100 MB (Milestone 5) to avoid premature infrastructure overhead during Milestone 2.
