# Bay Area Foothills • Web playtest

**Goal** • Open Stanford Dish, walk to the orientation kiosk, photograph the landscape and leave a record in the Journal. The Web Edition is the only active build. The [longer rendering plan](MILESTONE_3.md) continues in parallel with usable builds.

## Play on a desktop browser

Open `Bay-Area-Foothills.html` in a WebGL2 browser with hardware acceleration. For a fresh build, run `npm ci` and `npm run playtest` in [web](../web/). The generated file lives in `web/playtest/` outside the hosted build. A browser that blocks local HTML can use the same file served over HTTP.

Click to look around or hold and drag. Use **WASD** to walk, **Shift** to jog, **E** to interact, **G** for the Backpack, **M** for the Trail Map and **R** to flip to the Regional Map. **T** raises the Watch, **F** opens the Weather Forecast and **L** switches the Headlamp. **Esc** stows gear or releases the pointer. Use **F1–F5** to change quality.

Press **J** to read the Journal and **A/D** to turn pages. **B** raises Binoculars, **K** raises the Compass and **C** raises the Camera. Click or press **E** with the Camera raised to download a PNG. Repeat a gear shortcut to stow that item. **H** hides or restores the corner prompts for an uninterrupted view.

Progress lives in browser storage where available. Changing browsers, file paths or origins can start a separate Journal. A portable copy contains game assets only. It does not carry personal progress.

## Development log

### Baseline and delivery decision

- Branch `feat/playable-hike` builds on the design consolidation in `618269e` and `68e70a4`. Preserve the current Web Edition while the AI handles engineering and testing. Commit and push small changes, record tests and keep owner approval for final realism.
- The existing WebGL build has five Quality Presets. The other eleven Trails retain their earlier procedural versions. See the [open realism issues](REALISM_ASSURANCE.md#65-open-realism-blockers-log). This playtest does not claim photorealism or RTX performance.
- Built with TypeScript and Vite. Captured the Stanford Dish Trailhead and a walking frame in Chromium with software WebGL. Continuous rendering exceeded the first automation timeout. The test machine has two CPU cores and no exposed RTX device. Optional live weather and web fonts failed certificate checks here. Local assets loaded.
- Inspection found that 258 copies of one shrub submit about 5.8 million triangles before shadow passes. Test culling and track errors before making performance claims.

### Portable build

- Added `npm run playtest` to embed the existing production JavaScript, CSS and shared terrain, textures, buildings and models into one HTML file. The hosted build still uses its normal asset paths. The portable version uses local fallback fonts and still attempts live weather, with the existing simulated fallback.
- Tested the isolated HTML through a loopback HTTP server with no companion assets in Chromium. Captured the Stanford Dish Trailhead and another frame after pressing W. The managed browser blocks direct file navigation. Direct double-click launch remains unverified here. The production bundle still triggers Vite's size advisory.

### Static scene performance

- Partitioned scanned shrubs and boulders into 128 m cells. Three.js can now skip entire cells outside the viewing and shadow frustums. Placements, collision geometry and materials are unchanged. Release instancing buffers when leaving the Trail.
- Rebuilt the portable file and captured the same two Trailhead frames at F1 in software Chromium. The second frame plus screenshot took about 6.8 seconds versus 11.6 seconds in the previous run. These single samples include readback and are diagnostic only. Software rendering remains too slow for interactive use here. Hardware FPS is unmeasured.

### Trail records and controls

- Fixed a mismatch between the six Stanford Dish Landmark identifiers used by terrain and the list checked by the Journal. Match both benches by ID, preserve the correct route fractions and keep stored records intact. Walking after Fast Travel to another Landmark no longer awards the starting gate.
- Save partial walks when the tab hides or unloads. Use elapsed walking time for autosaves. Checking the Watch while seated now returns to the bench. Added direct gear shortcuts, a prompt toggle and key-repeat protection.
- Added `npm test` in `web/`. It reads the real Dish manifest and height data, checks Landmark alignment and completion, simulates Fast Travel and a short walk, and reloads the Journal. This test and TypeScript/Vite passed.

### Walking pass

- Replaced sprint-like defaults with 1.5 m/s walking and 3.2 m/s jogging on dry, level pavement. Applied Tobler's grade curve relative to flat ground, provisional loose/wet surface factors and a gentler head motion. Removed jumping. Preserve seated height when looking around on a bench.
- Extended the regression test with measured one-second walks and jogs, gentle and steep slopes, wet gravel and Space while walking. Tests and production build passed. Steep-slope blocking, small obstacle handling and field calibration remain open under RB-005.

### Browser playthrough

- In a fresh Chromium profile, served just the portable HTML over loopback HTTP. Used a controlled clear-weather response, midday, F1 and manually advanced animation frames for the software renderer. Confirmed the Dish manifest loaded, with no procedural fallback or page exceptions.
- Recorded the starting gate, moved forward, toggled prompts, opened the Backpack, flipped the Trail Map, raised Binoculars and Compass, paged through the Journal and downloaded a PNG with the Camera. Reloading preserved the gate entry and nonzero distance. This checks the control flow. It does not measure animation smoothness, live weather, or physical audio output.
- The browser control run started on the Journal build. Subsequent changes to speed and surfaces have dedicated tests. The final rendering review uses the rebuilt portable file.

### Route and materials

- The first blind review covered all seven F5 views. White rocks, washed-out Dish highlights, angular foliage, uniform soils, repetitive buildings and low-contrast signage were visible. No field photos are available for a matched comparison.
- Use the existing path samples to calculate distance to pavement in a 2048 × 2048 single-channel texture. Use the same configured width for footwear and visual edges. Release terrain resources when leaving Stanford Dish. The geometry-only boulder scans now receive vertex normals and three-axis projection of the existing Franciscan rock material. Reduced indirect sky fill alongside the sun and ambient light. These material and lighting choices still require field calibration.
- Expanded `npm test` to check all 321 route samples, a distant unpaved location, a centered simulated hawk and persistence of its sighting. All regression checks passed. Rebuilt with `npm run playtest`. This is still WebGL with F1–F5.

### Final playtest checks for build `0c5fda6`

- Captured all seven Stanford Dish shot IDs again in Chromium at F5, 800 × 450, with clear-weather test data. All seven completed without shader or page errors. Software WebGL reported readback stalls. Shots 06 and 07 share a pose.
- A second independent blind reviewer found no obvious blocker in the stills. The gate appeared to cross the path. Confirmed only the posts have colliders and added a test that walks through the center. All five test groups passed.
- Remaining issues include oval clouds, low Dish contrast, partial occlusion by a tree, angular vegetation, repeated buildings and grass, stretched hillside textures and flat foreground structures. Track these under RB-002 and RB-003. No verified photo pairs or hardware performance results yet.
- The handoff ZIP contains the standalone HTML and a short controls guide. Verified ZIP integrity and byte equality with the portable build. Rebuild from this branch with `npm run playtest`. Generated copies stay outside version control.

### Stanford Dish sky

- Replaced the overlapping cloud meshes on Stanford Dish with a seeded 3D density field. The sky shader samples it along each viewing ray. Wind drives drift, weather controls coverage, and sunlight affects shading. Elevation and shape are estimates. Other Trails retain their previous rendering.
- The five presets sample 3 to 14 points per ray. The approximate sky probe still omits the cloud layer. Thin bands remain visible at grazing angles. Type checking and the portable build passed. All seven F5 views rendered in headless Chromium at 800 × 450 with 44% test cloud cover and no shader errors. Readback stalls continue with software rendering.

### Meadow and cloud filtering

- The first independent sky review reported horizontal banding at the horizon, pale contrast behind the Dish, angular leaves and distant repetition. Filtered the sampled noise based on the distance between steps along the cloud ray. More distant details use coarser mip levels.
- Added a local meadow to Stanford Dish. Nearby 8 m cells grow repeatable clumps of curved, tapered wild oats. The hiker bends nearby blades, wind drives gusts and the current Season sets the balance of green and straw. Sample the exact rendered ground triangles for root height and the Trail distance texture to keep new roots clear of pavement. Existing distant vegetation stays in place.
- Use a 9–32 m radius across five Quality Presets. Each departing cell releases its instancing buffers. The distribution, colors and density are inferred. Expect a visible transition to the older ground layer at distance. There is no per-blade collision or lasting grass disturbance yet.
- Seven automated test groups pass in `web/` via `npm test`. New checks cover soil contact, pavement clearance, deterministic return visits, preset changes, cleanup, shader integration, wind bearing and cloud cover. The production build passes with the existing bundle size advisory.

### Saved stopping point • Meadow build 4370b47

- Rebuilt the portable HTML and verified its ZIP against the build. The [browser test](../tools/qa/playtest.py) passed on loopback HTTP in Chromium, including PNG export and Journal persistence. Direct file launch and RTX performance remain unverified.
- Captured all seven F5 views at 800 × 450 with 44% test cloud cover. No runtime or shader errors. The independent review found no visible play blockers. The grass transition, repeated clumps, speckled edges, terrain stripes and jagged tree foliage remain visible. Matched field photographs remain unavailable.
