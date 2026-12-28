---
trigger: always_on
description: Enforces Bay Area Foothills visual, mechanical, audio, and authenticity realism standards (docs/REALISM_ASSURANCE.md) across every session.
---

# Bay Area Foothills — Realism Assurance Rules

All changes to this repository must comply with [`docs/REALISM_ASSURANCE.md`](../../docs/REALISM_ASSURANCE.md). Treat these standards as non-negotiable engineering gates:

1. **Real-Photo Visual Pass Bar**:
   - Grade **Web Edition** renders side-by-side against GPS/heading/FOV/time/season-matched **real-life Bay Area Trail photographs** stored in `docs/references/<trail-id>/` (with archived UE5 Path Tracer renders on `origin/desktop` as secondary material reference only).
   - On every visual/rendering iteration, capture canonical Trail cameras in a headless cloud browser and run a **fresh blinded AI vision-judge subagent** to list every remaining synthetic tell (plastic specular, tiling, floating props, flat silhouettes, lighting/haze mismatch, low-poly fauna, aliasing). Final pass requires **owner sign-off**.

2. **Hardware Probe, 6 Playable Presets (`F1`–`F6`) & Tiered Streaming**:
   - Maintain 6 playable **Quality Presets** (`F1 Battery`, `F2 Low`, `F3 Medium`, `F4 High`, `F5 Ultra`, `F6 Photorealistic Max`).
   - **`F6 Photorealistic Max`** is the uncompromised visual max AND must sustain **`>= 60 FPS`** on the owner's **RTX 5080** via **WebGPU-first** rendering (with automatic **WebGL2 fallback**).
   - Probe GPU/WebGPU limits on startup and highlight recommended presets (`>= 60 FPS` within VRAM) **green** and unrecommended presets **red** in the **Journal** back cover (all presets remain manually selectable).
   - Auto-select the highest green preset, boot fast on lightweight base assets, and progressively stream missing `2K`/`4K` KTX2 PBR textures and `LOD0` hero meshes in the background (browser-cached). Migrate heavy bundles to external object storage (`VITE_ASSET_BASE_URL`) once total web assets exceed `~80–100 MB`.

3. **Physical & Diegetic Realism Without Tedium**:
   - Strictly **zero HUD** (only the bottom-right **Action Prompt**) and **zero survival/stamina bars**.
   - Use true-to-life human movement (`~1.5 m/s` walk, `~3.2 m/s` jog, **Tobler's hiking function** slope-grade slowdown, wet/loose surface footing, steep-slope blocking, natural **step-over** instead of arcade jumping, subtle uphill breath cues).
   - Model real physical gear: Bay Area **magnetic declination (`~13.0°E`)** and fluid damping on the **Compass**, optical focus/sway on **Binoculars**, and extensible **Gear Model** instant-print **Camera** with physical controls and developing/mountable **Prints**.

4. **Real Audio Realism**:
   - Use real **CC0 field recordings** (authentic Bay Area birdsong: Red-Tailed Hawk, California Quail, Scrub-Jay, Western Meadowlark; surface-specific footsteps; oak wind; rain) — not pure oscillator/noise synthesis.
   - Apply 3D Web Audio HRTF spatialization, **`343 m/s` speed-of-sound delay**, and **acoustic Doppler shift** for live 3D GPS **Aircraft**.

5. **Strict Bay Area Authenticity & Contemplative Presence**:
   - Every Trail's terrain (USGS 1m LiDAR + erosion), path geometry (OSM), **Landmarks**, native botanical flora, sun/moon/star ephemeris, weather (Open-Meteo), magnetic declination, and 40 km **Distant Vista** must come from real Bay Area sources. Zero generic biomes or invented landmarks.
   - Keep Trails **solitary** (no human NPCs). Include authentic ambient life: photorealistic native **Wildlife**, **real grazing cattle** in Stanford Dish pastures, live **3D GPS Aircraft** overhead, and subtle distant freeway/city lights at night.

6. **Rollout Gate & Ironclad Tie-Breaker**:
   - **"Stanford Dish First" Gate**: Do not scale the pipeline to the remaining 11 Trails until Stanford Dish passes the visual (blind real-photo judge + owner sign-off), `F6 >= 60 FPS`, mechanical, and audio gates.
   - **Never silently ship a fake/plastic shortcut or sub-60 FPS on `F6`**. Optimize the technique until **both** pass. If genuinely blocked, do **not** mark the task done — record it in the **Open Realism Blockers Log** inside `docs/REALISM_ASSURANCE.md`.
