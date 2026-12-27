# 0010: Baked Open 3D Distant Vista & Live-Synced World (Calendar Season + GPS Aircraft)

Beyond each Trail's playable 2 km × 2 km high-resolution terrain (bounded physically by steep slopes, restricted compound fences, and outer ranch fences/treelines while allowing free off-trail roaming inside), the **Distant Vista** is built from baked open real-world 3D data—coarse ~40 km USGS DEM terrain, San Francisco Bay water, **Overture Maps / OpenStreetMap** real 3D building footprints and heights (procedurally extruded and roof/facade-detailed at compact binary size), plus detailed hero skyline landmarks (Hoover Tower, Stanford Stadium, Dumbarton & San Mateo bridges)—so players can resolve real buildings and terrain clearly through **Binoculars**.

Everything in the living world syncs strictly to real-time reality with no manual theme overrides: real-time Pacific **Time of Day** (offsettable only diegetically by resting on a bench), live Open-Meteo weather, live Bay Area calendar **Season** (driving green winter/spring hills and wildflowers vs. golden summer/fall grass), and live **Aircraft** positioned from public Bay Area ADS-B flight feeds in true 3D GPS latitude, longitude, and altitude relative to the hiker's exact spot (so bearing, elevation angle, speed-of-sound delay, and acoustic Doppler shift are physically accurate everywhere, with automatic realistic SFO/SJC/PAO/SQL corridor fallback when offline).

## Considered Options

- **Live-streamed Google Photorealistic 3D Tiles (Cesium):** Rejected due to per-session API billing, inability to legally cache/bake into an offline standalone Desktop build or public Web repo, and lighting/material seams where streamed photogrammetry meets our eroded terrain.
- **Static golden California season / manual season toggle:** Rejected to uphold full real-world synchronization alongside live weather and Pacific Time.
- **Always-simulated sky planes at fixed angles:** Rejected in favor of real 3D GPS coordinates so aircraft geometry and Doppler audio respond accurately to the hiker's true location across all 12 Trails.
