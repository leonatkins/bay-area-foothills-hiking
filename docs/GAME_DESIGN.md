# Bay Area Foothills — Game design

**Design direction · Web Edition · Stanford Dish first**

A hiker returns to a familiar oak after the first rain. The bark has darkened. A trail of ants crosses a fallen branch. They take a macro photograph, look up the species, and compare it with a Print from last summer. They might spend the entire hike at that tree.

**Exploration and emergence** are the reasons to return. A short walk, a night at camp and a year spent following one hawk family are equally valid ways to play.

This document describes the intended experience. The [roadmap](../roadmap.md) tracks delivery, the [glossary](../CONTEXT.md) defines terms, and the [Realism Assurance Plan](REALISM_ASSURANCE.md) sets release criteria. Proposed mechanics and open decisions are marked below. The design interview did not change the current build.

## One world, solitary hikes

| What belongs where | Behavior |
| --- | --- |
| Observed geography | Verified terrain, routes, trees, buildings and Landmarks take precedence over simulation. Keep dated evidence so corrections and past states can be reconstructed. |
| Shared living world | Weather, populations, territories and important individual animals persist between visits. Simulate fine detail locally from consistent inputs. Ecological processes continue between sessions. |
| Personal experience | Footprints, bent grass, disturbed animals, belongings, time offsets and comfort preferences affect only the hiker who caused them. There is no real-time interaction between players. |
| Community | People can browse photographs others chose to share at a location. Separately, they can contribute real observations to improve reconstruction. Both are asynchronous. |

Two hikers can encounter the same deer. If one startles it, only that hiker sees it flee. Reconcile the local animal with the wider simulation when the transition is imperceptible. Avoid visible jumps and duplicate animals.

Trails stay solitary. Distant traffic, trains, boats, Aircraft and city lights convey an inhabited region. Ambient people outside natural areas are a later possibility. Allow off-trail exploration within realistic physical and access limits. Continuous travel across the Bay Area is a long-term ambition. Swimming, fence crossing and exact access boundaries remain open.

## From Trailhead to campsite

- Use one fixed, fully embodied hiker initially. Model hands, individual fingers, boots, clothing, shadows, breathing, footing, weight transfer and posture. Support crouching, kneeling, sitting, leaning and lying down. Offer reduced camera motion.
- Walk at about 1.5 m/s and jog at about 3.2 m/s on level ground. Respond to grade, footing and wetness, step over small obstacles naturally and respect steep terrain. No survival meters, chores or stamina economy.
- Teach reaching, handling gear, navigating, reading, observing and resting in a short, repeatable first hike. Keep a physical instruction booklet. The target is zero HUD, including retirement of the current Action Prompt. Use gaze, reach and consistent hand controls. No smartphone, floating labels or crosshair.
- Keep the Trail Map, Regional Map, finger-pointed Fast Travel, damped magnetic Compass, Watch, Headlamp, Binoculars and printed Weather Forecast. Put preferences on physical pages. Offer Authentic, Balanced (default) and Expedited interaction timing.
- Give every Trail its own automatically sited fictional campsite. Favor stable ground, drainage, shelter, access, views and low ecological impact. Distinguish the campsite from mapped real facilities and explain actual camping and fire restrictions in the guide.
- Walk freely through camp. Sit beside the permanent contained fire, enter the tent, inspect gear, read, sleep or watch the landscape from inside. The fire needs no fuel. Preserve the surrounding world's detail, sound and microscopic inspection down to the ground at the tent flap. No separate scene or house.

## Physical belongings

Pick up, rotate, arrange, stack and set down personal gear. Preserve placements across saves until recovery. Never take natural specimens, break objects, feed or harm Wildlife, or permanently alter the surroundings.

The Backpack can hold an unlimited pocket library. Its visible contents obey ordinary physics. Selecting a topic in the Universal Index makes the hiker reach for the appropriate volume and open it at the relevant page. Grasp a visible book directly. For a buried one, move intervening items and reach into an obscured compartment. Never create an item in view or rearrange the top layer instantly.

### Proposed recovery rule

**Walk away and the gear comes with you.** Distance determines eligibility. Visibility determines when the move can happen.

1. Keep a placed item where it is while nearby. Once the hiker travels beyond a tunable distance, mark it for recovery. Walking back before recovery cancels the move.
2. Wait until the item is safely out of sight, including through lenses, reflections and any active capture. Also check that it is no longer audible or supporting anything visible. Recover dependent stacks together. Looking away briefly while still nearby does nothing.
3. Transfer the same item to a concealed Backpack compartment. Preserve its identity, settings, page, annotations, attached accessories and photographs. The next retrieval uses the normal reach animation. No alert or visible disappearance.
4. Save the transfer as one operation. On Fast Travel, resolve loose gear during the obscured transition. If a hiker requests something still in sight, keep its actual position and let them pick it up there.

Test walking backwards while watching a tripod, returning before the transfer, saving mid-recovery, and leaving an open book under a pencil. Each item must always exist exactly once. Deliberately deployed trail cameras need a way to stay in place until recalled. The exception and distance threshold still need playtesting.

## A changing ecosystem

**Live by default.** Use real Pacific Time of Day, calendar Season, local weather, solar and lunar positions, stars and Aircraft. Rest at a bench or in the tent, maintain a personal offset, watch a stationary time-lapse or return to the present. Offer historical exploration where records exist and plausible custom weather. Clearly identify gaps and inferred conditions. Personal alternatives never rewrite shared history.

**Follow causes across scales.** Couple marine fog, wind, rain, humidity, sunlight and terrain to soil moisture, runoff, creeks, erosion, growth and decay. Connect individual behavior to habitat, life cycles, predation, pollination, migration and population dynamics. Model native species down to ants, nest structure and seasonal reproduction. Use coarser calculations away from observers and preserve continuity on approach. Field observations correct long-term divergence.

**Player control.** Authentic includes uncomfortable realities. Tranquil reduces disturbances. Idyllic allows a pristine, peaceful experience. Custom allows individual changes, including litter, smoke, insects, traffic noise, remains and predation. Keep underlying ecological relationships where possible. Apply choices consistently to sight and sound.

### Spatial sound

Use authentic CC0 field recordings, species-specific calls and surface-specific footsteps. Model material absorption, terrain and tent occlusion, reflections, echoes, wind, distance, propagation delay and Doppler shift. Rain on canvas should sound different when the hiker steps outside. Preserve quiet passages.

- Render binaural spatial audio for headphones. Allow a separate output path for headsets doing their own surround processing to avoid double spatialization.
- Support stereo speakers and discrete multichannel speaker layouts, targeting 5.1 and 7.1 where the device, operating system and browser expose the channels. Provide a clean stereo fallback.
- Verify channel routing on physical systems, localization while turning, device changes, stereo downmix and the timing of a passing Aircraft. A reported channel count alone cannot verify surround reproduction.

## Learning through observation

A beginner should be able to learn every supported activity without leaving the game. Offer illustrated first steps, instrument manuals, guided practice, worked examples, explanations of mistakes and paths into graduate-level theory and primary literature. Include uncertainty and contested findings. Use licensed or public-domain materials and verify generated explanations against cited sources.

| Tool | What the hiker can do |
| --- | --- |
| Field guides and Universal Index | Look up anything encountered. Use identification keys, ask for assistance or request the simulated species directly. Explain which features a real observer could verify and where the evidence falls short. |
| Pocket library | Read legible, adjustable pages with figures, bookmarks, glossaries and cross-references. Cover local history, geology, ecology, meteorology, astronomy, optics and equipment. Fetch chapters and large images on demand, cache recently read pages within a budget and allow offline favorites. |
| Magnifying glass, macro Camera and portable field microscope | Inspect fine structures in place. Respect working distance, lighting and focus. Teach techniques requiring specimen preparation with reference illustrations. |
| Journal | Combine route, date and weather records with handwritten notes, sketches, mounted Prints and voluntary naturalist records. Typed text appears as pen strokes. Support multiple volumes, historical comparisons, search and printable export. The boundary between automatic and intentional sightings remains open. |

Make every Trail, book and instrument available from the start. Keep Visited, Hiked and Completed as personal history. No grind, unlocks, daily obligations or rewards for disturbing Wildlife.

### Photography and astronomy

- The only analog Camera is an instant-print Polaroid. Model its physical controls, exposure limits, ejection and developing Prints. Exclude conventional rolls, negatives and darkroom processing.
- Offer digital Gear Models for general, telephoto, macro, trail and astronomical photography. Match controls to the actual instrument. Teach automatic, priority and manual operation, motion blur, aperture, focal length, ISO, metering, focusing, stabilization, lens effects, noise, long exposures and RAW export where supported.
- Use a portable color printer with unlimited paper and ink. Allow cropping, exposure adjustment and print sizes. Handle, annotate, mount or export Prints. A digital original survives printing.
- Observe a catalog-based night sky through Binoculars and telescopes with appropriate mounts, eyepieces, tracking, filters and safe solar equipment. Respect aperture, light pollution, weather and atmospheric seeing. Model planetary motion, lunar terrain, eclipses and deep-sky objects.
- Give celestial objects their own reference material. Separate the actual eyepiece view, professional imagery and optional scientific reconstructions. A star unresolved by the instrument stays unresolved in the eyepiece.

## Two uses for photographs

**Location galleries.** Let a player open a location's collection and browse every photograph shared there for public viewing. Personal photographs stay private until explicitly shared. Keep the experience optional, with no live presence or interruption to a hike.

**Reconstruction evidence.** A separate contribution flow accepts real-world photographs with permission, location, date and viewing direction where known. An external coverage map and optional Journal research suggestions identify missing observations. In-game photography, simulated weather and Idyllic images can never validate real geography.

**Proposed safeguards.** Separate permission to display a photo from permission to use it as evidence. Strip public GPS metadata, protect sensitive species and private locations, and support reporting and withdrawal. Reserve exact coordinates for authorized reconstruction work. Document moderation and retention before accepting uploads.

## Generating and maintaining Trails

Build reusable systems across all twelve Trails. Start with Stanford Dish. Improve the generator when the same kind of oak, fence or hillside looks wrong. Avoid hand-placing individual fixes.

1. Reconstruct elevation, routes, Landmarks, vegetation structure and Distant Vistas from dated, licensed observations. Use LiDAR, aerial photography, geographic datasets and field imagery. Retain source, date, spatial accuracy and confidence per feature.
2. Fill gaps with ecologically plausible inference from slope, soil, exposure, climate and local species. Keep inferred details stable across visits. Never pass a generated feature off as a verified observation.
3. Maintain a living coverage document and map of missing, stale, uncertain and conflicting evidence. Prioritize research and newly available observations there. Record why each change was made.
4. Automate verification in proportion to impact. A strong observation may refine ground cover. Seek corroboration for persistent trees, benches and signs. Use authoritative evidence for infrastructure, reroutes and closures. Hold conflicting changes for more evidence.
5. Regenerate affected areas, check regressions and retain reversible history. A confirmed fallen tree can become habitat. A simulated storm alone cannot permanently erase a verified tree.

## Delivery and open decisions

Work in focused passes such as bark, insect anatomy or bird behavior. For each pass, record the evidence, reusable improvement, test results, remaining defects and next question. Revisit subjects as knowledge improves. Aim for frequent substantial updates without promising a fixed cadence.

The [Web Edition remains primary](adr/0012-cloud-native-web-flagship-aaa-visuals-and-parked-desktop.md). [Milestone 3](MILESTONE_3.md) remains the rendering priority. Preserve WebGPU-first rendering, WebGL2 fallback, progressive streaming, six Quality Presets and the F6 Photorealistic Max target of at least 60 FPS on RTX 5080. Apply the existing matched-photo review, owner sign-off, performance, mechanical and audio gates before expanding the Stanford Dish pipeline.

The current Action Prompt and bench-only time offsets describe the existing baseline. Future work should retire the prompt and extend personal time controls while preserving the live baseline. Fictional campsites are clearly identified exceptions to geographic reconstruction. Keep them separate from real Landmark records and reference comparisons.

**No advertising.** A paid release is under consideration once the experience justifies it. Pricing, payment model, Steam distribution and the long-term service budget are undecided. A packaged Steam build would require its own distribution and hardware testing. The archived Unreal Desktop Edition stays parked.
