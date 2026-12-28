# Bay Area Foothills — Web Edition

## Stanford Dish mobile preview

Open `/` in a WebGL2 browser. Tap **Begin hike** to start the guided walk and ambient audio. Drag to look around, tap the scenery to face forward and use **Pause** to stop walking and silence the audio. The walk follows the loop continuously at fixed golden hour. Wind and birdsong are generated ambience.

The mobile scene samples the generated `SunsetClouds` and `SpringMeadow` WebP textures at load time. Sky highlights drive direct light, the sky average drives fill light, and the horizon drives haze. Grass colors come from the ground texture. Both textures were generated from the supplied visual references. The sun stays six degrees above the horizon. Use new filenames when replacing these assets because Vercel caches the shared textures as immutable.

Run `npm ci` and `npm run build` to produce the static site in `dist/`. Run `npm run standalone` afterward for a self-contained `dist/Stanford-Dish.html`. Some phone file viewers disable JavaScript. Serve the HTML over HTTP or HTTPS in that case.

## Full Web Edition

The keyboard and mouse version remains at `/full.html`. Its longer-term target is an AAA photorealistic, 100% diegetic first-person hiking game built with Vite, TypeScript, and Three.js, featuring 12 iconic San Francisco Bay Area foothill **Trails** with real USGS LiDAR terrain, CC0 photogrammetry, botanical 3D flora, binocular-grade OpenStreetMap **Distant Vistas**, and live-synced Bay Area weather and Pacific time.

## Features
- **12 Bay Area Foothill Trails**: Stanford Dish Loop (default, upgraded with real eroded USGS LiDAR, 46 m radio telescope, hybrid CC0/botanical flora, and 13,997-building real 3D Distant Vista), plus Windy Hill, Mission Peak, Rancho San Antonio, Arastradero, Edgewood, Pulgas Ridge, Russian Ridge, Foothills Nature Preserve, Black Mountain, Purisima Creek Redwoods, and Almaden Quicksilver.
- **100% Diegetic Zero-HUD Interface**: Only a minimal bottom-right **Action Prompt** — open your **Backpack** (`G`), pull out the paper **Trail Map** (`M`) or **Regional Map** for finger-pointed **Fast Travel**, read your **Watch** (`T`), check static printed **Weather Forecasts** (`F`) from **Trail Bulletins**, use **Compass**, **Binoculars**, **Camera**, and **Headlamp** (`L`), and track `Visited` / `Hiked` / `Completed` **Entries** in your **Journal**.
- **6 Playable Quality Presets (`F1`–`F6`)**: Scales smoothly from mobile/ultrabooks (`F1`–`F2`) up to **`F6 Photorealistic Max`** (`>= 60 FPS` on RTX 5080 via WebGPU-first rendering with WebGL2 fallback), with a startup hardware probe highlighting recommended presets **green** and unrecommended presets **red** inside the **Journal** back cover, plus progressive tiered background asset streaming.

## Run Locally / in Cloud
```bash
npm install
npm run dev
```

## Build
```bash
npm run build
```

Asset generation scripts live in [`../tools/`](../tools/). See [`../docs/REALISM_ASSURANCE.md`](../docs/REALISM_ASSURANCE.md), [`../roadmap.md`](../roadmap.md), and [`../CONTEXT.md`](../CONTEXT.md) for the Realism Assurance Plan, project vision, and domain language.
