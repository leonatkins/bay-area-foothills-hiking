# Bay Area Foothills — Web Edition

AAA photorealistic, 100% diegetic first-person hiking game built with Vite, TypeScript, and Three.js, featuring 12 iconic San Francisco Bay Area foothill **Trails** with real USGS LiDAR terrain, CC0 photogrammetry, botanical 3D flora, binocular-grade OpenStreetMap **Distant Vistas**, and live-synced Bay Area weather and Pacific time.

## Features
- **12 Bay Area Foothill Trails**: Stanford Dish Loop (default, upgraded with real eroded USGS LiDAR, 46 m radio telescope, hybrid CC0/botanical flora, and 13,997-building real 3D Distant Vista), plus Windy Hill, Mission Peak, Rancho San Antonio, Arastradero, Edgewood, Pulgas Ridge, Russian Ridge, Foothills Nature Preserve, Black Mountain, Purisima Creek Redwoods, and Almaden Quicksilver.
- **100% Diegetic Zero-HUD Interface**: Only a minimal bottom-right **Action Prompt** — open your **Backpack** (`G`), pull out the paper **Trail Map** (`M`) or **Regional Map** for finger-pointed **Fast Travel**, read your **Watch** (`T`), check static printed **Weather Forecasts** (`F`) from **Trail Bulletins**, use **Compass**, **Binoculars**, **Camera**, and **Headlamp** (`L`), and track `Visited` / `Hiked` / `Completed` **Entries** in your **Journal**.
- **Scalable Quality Presets (`F1`–`F5`)**: Five tiers (plus ink checkboxes inside the **Journal** back cover) scaling smoothly from mobile/laptops up to AAA photorealistic rendering.

## Run Locally / in Cloud
```bash
npm install
npm run dev
```

## Build
```bash
npm run build
```

Asset generation scripts live in [`../tools/`](../tools/). See [`../roadmap.md`](../roadmap.md) and [`../CONTEXT.md`](../CONTEXT.md) for the full project vision and domain language.
