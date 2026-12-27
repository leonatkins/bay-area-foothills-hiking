# Bay Area Foothills — Unreal Engine 5.3 Photorealistic Simulation

Physically grounded Unreal Engine 5.3 (DX12 SM6) hiking simulation built for RTX hardware.

## Milestone 1 (Completed)
- **Light Transport & Rendering**: DirectX 12 SM6, 16-bit floating-point HDR (`PF_FloatRGBA`), Hardware Ray-Traced Lumen GI & Reflections (Hit Lighting), Virtual Shadow Maps (SMRT), Nanite virtualized micropolygon terrain, 100,000-lux calibrated Directional Sun (`0.5357°` angular diameter), physical `SkyAtmosphere` (Rayleigh/Mie/Ozone), 3D `VolumetricCloud`, TSR, and **Path Tracer Reference Mode** (OptiX/OIDN denoised).
- **Geological Terrain**: Real **USGS 3DEP Bay Area LiDAR** for Stanford Dish (`37.4085°N, -122.1795°W`, 2.017 km × 2.017 km, 40.2m–162.4m true elevation) refined by a native C++20 **500,000-droplet hydraulic erosion + 45-pass thermal talus + watershed flow simulator**, exported as **64 seamless Nanite chunks (8.1M triangles)**.
- **4K CC0 Photogrammetry + HLSL Master Material (`M_FoothillsLandscape`)**: Real 4K Poly Haven photogrammetry scans (`asphalt_04`, `brown_mud_dry`, `sparse_grass`, `rock_face`, `river_small_rocks`) driven by custom HLSL **stochastic hex-tiling** (zero macro repetition), **world-space triplanar cliff projection**, **adaptive Parallax Occlusion Mapping (POM)**, height-based 5-layer geological blending, and physical wetness response.
- **5 Graphics Presets + Path Tracer Reference**:
  - `F1`: Low
  - `F2`: Medium (Software Lumen + VSM)
  - `F3`: High (HW RT Lumen Surface Cache + VSM)
  - `F4`: Ultra (HW RT Lumen Hit-Lighting + High-Res VSM + Native TSR)
  - `F5`: Photorealistic Max (Max HW RT Iterations + 16-Ray SMRT VSM + 200% TSR History)
  - `F6`: Uncompromised Path Tracer Ground-Truth Reference Mode
