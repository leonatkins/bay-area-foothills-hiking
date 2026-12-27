# 0003: Real-Time Per-Trail Bay Area Weather with Static Paper Forecasts

Each Trail syncs live atmospheric conditions (temperature, wind, clouds, fog, precipitation) to its real Bay Area coordinates via the Open-Meteo API (with realistic microclimate offline fallback), and the sky/Analog Watch sync to real-time Pacific Time (offsettable by resting on trail benches). Because the player's Weather Forecast sheet (`F`) is physical paper, its printed forecast stays static from the moment it was taken; hikers obtain updated forecasts by physically taking a fresh printed sheet from Trail Bulletins along the trail, which silently replenish after 15 minutes only when unobserved by the camera.

## Consequences

- Weather state is split cleanly into two models: live world weather (driving 3D sky, wind, rain, and audio) and the hiker's static printed snapshot persisted in `localStorage`.
- Bulletin board replenishment must track per-board depletion timestamps and verify the board is outside the player's view frustum before refilling.
