# Bay Area Foothills — Web Edition

## Stanford Dish mobile preview

Open `/` in a WebGL2 browser. Tap **Begin hike** to start the guided walk and ambient audio. Drag down to look up, tap the scenery to face forward and use **Pause** to stop walking and silence the audio. The walk follows the loop continuously at fixed golden hour. Wind and birdsong are generated ambience.

The guided walk uses procedural 3D vegetation and a procedural sky. Soil uses the Foothill Dirt PBR maps with parallax relief. Both the sky and the hillside lighting use the same approximate atmospheric scattering model. The sun stays six degrees above the horizon. The mobile preview uses a dirt path for this study. The real Stanford Dish route is paved.

The Vercel deployment checks `/api/sky` every two minutes. NOAA GOES-West ABI cloud masks (ACMC), channel 13 infrared imagery (CMIPC) and cloud-top heights (ACHAC), cloud-top phase (ACTPC) and optical depth (CODC) are matched by acquisition time. The 129 × 129 grid spans 256 km centred on Stanford Dish, with north at the top. The menu shows the scan midpoint in Pacific time. The satellite observes at intervals, and the local footprint of a GOES pixel can be larger than the 2 km grid spacing.

Cloud tops are corrected for satellite parallax, then distributed by height into low, middle and high layers. The renderer traces each sightline from the walker's position and elevation through this field. Motion comes from matching cloud edges and thermal patterns across two scans in 49 overlapping windows. Nearby airport METARs can indicate an underlying ceiling. [Open-Meteo](https://open-meteo.com/) supplies model weather and winds at 925, 700 and 300 hPa.

Each cloudy cell selects a formation profile from the 12 available using the cloud-top phase, optical depth, height, local coverage and height variation. Weather and airport reports provide regional context. GOES reports physical properties. Names in the menu are estimates of the most common genera nearby. Where the optical inversion fails, flagged thin or thick clouds use representative bounds and other cells use profile estimates. The same moving field drives skylight, direct light, height-dependent haze and bloom. The sun stays fixed.

The 12 formation profiles supply estimated depth and fine structure. Infrared temperature or model heights fill missing satellite heights. Lower clouds obscured by higher ones, movements between scans and detail below the pixel size are approximate. If satellite data is unavailable, the menu indicates model or offline mode. The standalone file and plain Vite preview use the offline sky without the Vercel function. Run `vercel dev` with network access for live data. To check coordinate orientation, parallax, height and motion with Node 22.18+ run `node --test tests/cloudMap.test.mjs`.

Coast live oaks and blue oaks use seven procedural variants with closed leaf geometry near the trail. Four distance levels and angular batches allow the view and light cameras to cull groups independently. Shrubs use four growth forms. Near oaks, leaves detach from procedural twig tips. Dust and leaves use growable buffers. A landed leaf becomes eligible for removal after 45 seconds and needs four continuous seconds outside the camera frustum to disappear.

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
