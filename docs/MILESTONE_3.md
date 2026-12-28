# Milestone 3 • Stanford Dish rendering

**Accepted design, pending implementation.** The first place to judge the overhaul is a coast live oak grove. Walk into shade, approach the bark, look up through moving leaves, then turn toward the Bay. The tree should hold its shape and identity throughout. Texture upgrades, changes of scale and camera motion should leave no visible seams.

The [game design](GAME_DESIGN.md) defines the experience. The [roadmap](../roadmap.md) tracks implementation. The [Realism Assurance Plan](REALISM_ASSURANCE.md) governs verification and blockers. This plan consolidates the 30 decisions from the Milestone 3 interview. Decision numbers below refer to those three rounds.

## Starting point

At `618269e`, the [Web Edition](../web/src/main.ts) already loads Stanford Dish, provides five Quality Presets and exposes a camera test hook. [Shared assets](../web/src/world/sharedAssets.ts) and a [Linux generation pipeline](../tools/README.md) exist. We can reuse them.

- The renderer uses WebGL. WebGPU, the sixth preset, hardware recommendations and progressive asset tiers are outstanding.
- [Reference coverage](references/dish/COVERAGE.md) starts with seven shot IDs, six distinct camera setups and no matched field photographs. The existing shot hook approximates daylight with two clock settings. A real comparison needs the photograph's actual conditions.
- Start gathering references and arranging access to the owner's RTX 5080 immediately. Neither task needs to hold up renderer prototypes. Both affect final sign-off.

## Delivery sequence and effort

**Planning estimate only.** Assume one experienced full-time developer using AI assistance, the existing Web Edition and tools, a starting spend of $0, and timely access to evidence, hardware and owner feedback. These are rough engineering weeks, including iteration, with no measured project velocity yet. The table counts each phase once. Checkpoint estimates assume the listed order.

| Phase | Deliverable to inspect | Weeks |
| --- | --- | ---: |
| 3.1 | Replay the existing seven shots and a walking route. Record missing references, camera settings, errors, frame times and baseline memory use. | 2–4 |
| 3.2 | Walk the existing Trail with the WebGPU renderer, WebGL2 fallback, calibrated view, HDR pipeline, hardware probe and six presets. | 4–8 |
| 3.3 | Generate, version, stream and cache one complete family of assets. Demonstrate an upgrade, offline use and rollback. | 5–9 |
| 3.4 | Inspect asphalt, soil, granite, rock, erosion and grass boundaries at walking and ground level. | 5–9 |
| 3.5 | Demonstrate the first grove with distinct oak structure, bark, roots, foliage, transmitted light and ground contact. | 4–8 |
| 3.6 | Walk through wind-driven wild oats, shrubs and seasonal wildflowers without visible density changes. | 3–6 |
| 3.7 | Test sunlight, indirect light, shadows, contact and reflections across shade, water and moving vegetation. | 4–8 |
| 3.8 | Match sky, sun, moon, stars, clouds, marine fog and atmospheric perspective to recorded conditions. | 3–6 |
| 3.9 | Inspect the 46 m Dish, hut, fences, benches, signs and material wear at close range. | 2–4 |
| 3.10 | Resolve the 40 km Distant Vista, Bay water, buildings and recognizable Landmarks through Binoculars. | 3–6 |
| 3.11 | Move continuously from landscape to fine surface detail. Demonstrate stable close inspection across a generator upgrade. | 5–10 |
| 3.12 | Run cross-device, streaming, memory, offline, display and sustained performance tests. Fix regressions. | 6–12 |
| 3.13 | Run independent visual reviews, replay held-out routes and resolve defects. Assemble evidence for owner sign-off. | 6–12 |
| **Total** | **Stanford Dish rendering and reusable infrastructure** | **52–102** |

The first playable renderer comparison is a **6–12 week** checkpoint. The first integrated grove is **20–38 weeks** at this pace. Neither checkpoint constitutes a visual pass. The total is roughly **one to two years of full-time work**, with an open upper bound if evidence, browser capabilities or performance fall short. A slower schedule extends elapsed time. Re-estimate after 3.1 using actual capture throughput and missing evidence, after 3.2 using measured GPU costs, and after 3.5 using the cost of regenerating and validating a second grove.

Work in focused passes. Begin tests in 3.1, use the grove as the first subject for renderer experiments, and revisit earlier work as measurements change priorities. The later test phases concentrate on integration and independent review.

## What the hiker sees

| Decisions | Behavior |
| --- | --- |
| 1–2 • Output and adaptation | Target 3840 × 2160 output at F6 Photorealistic Max on the owner's RTX 5080. Permit high-quality upscaling. Aim for native 4K as a stretch goal. Allow bounded automatic adjustment of internal resolution and individual effects during play, with a quality lock. Lock the benchmark configuration. |
| 3–4 • Perspective and focus | Offer a comfortable adjustable field of view, optional monitor-size and viewing-distance calibration, and support for ultrawide and multiple displays. Keep ordinary vision broadly sharp. Use gentle focus changes during deliberate inspection. Allow opt-in eye tracking where supported. Instrument optics remain independent. |
| 5 • Display | Render internally in 16-bit floating-point HDR. Calibrate black level, brightness and peak luminance for supported HDR output. Verify SDR separately and document actual browser, operating system and display support. |
| 6 • Close contact | Combine physical head clearance, posture, dynamic near clipping and close-range shadows and geometry. Test a cheek near bark and grass directly in front of the eyes. |
| 7–8 • Motion and stillness | Predict demand from walking direction and gear use, including raising Binoculars. Blend detail smoothly or swap it while hidden. Accumulate valid samples for stable surfaces while still. Discard stale history as leaves move, lighting changes or the hiker turns. Never delay input to finish refinement. |
| 9 • First subject | Prioritize the oak grove. Validate the same generator at another Stanford Dish location without hand-placing corrective details. |

Use the six [Quality Presets](REALISM_ASSURANCE.md) across hardware. Start quickly on base assets, select the highest recommended preset and mark recommended choices green and others red in the Journal. Keep every preset manually selectable. Preserve geography, object identity and gameplay across settings.

## Evidence, assets and rendering

**10, 20 • Research and cost.** Start with appropriately licensed public material and owner contributions. Automate discovery, geolocation, validation and cataloging across LiDAR, aerial and satellite imagery, field photos and video, historical archives, university research, ecological observations, infrastructure records, soil surveys and weather stations. Track source, dates, precision, confidence, refresh history and permissions for observation, reconstruction and redistribution separately. Protect private and sensitive locations. Keep uncertain matches in the coverage log. Only verified, permitted real photos enter the visual benchmark.

Start at **$0**. Enforce configurable spending limits and require explicit approval before any expense. Present paid options with their expected benefit, alternatives and recurring cost.

**11, 19 • Delivery and offline use.** Treat the estimated 300–500 MB F6 download as a planning figure. Set device storage, transfer, memory and loading budgets without a fixed maximum Trail size. Stream missing tiers, share common assets, support configurable cache limits and let players select offline packages for Trails, gear, ecology and library material. Preserve offline selections when managing disposable cached data. Show freshness and inferred conditions in the Journal. Resume live updates on reconnection. Milestone 3 proves this with available content and package types for future systems.

**12–13 • Reconstruction.** Combine measured specimens, scans, photogrammetry and botanical and geological generators. Evaluate neural reconstruction, including 3D Gaussian splatting, against conventional geometry for relighting, seasonal variation, motion, inspection, file size and frame time. Convert useful results into editable geometry and materials where appropriate. Document experiments even when a technique proves unsuitable.

**14–15, 18, 27 • Continuity.** Anchor fine structures to stable parent objects and local coordinates. Use surface textures, displacement or explicit geometry according to projected size, silhouette and shadow contribution. Preserve identifiers, seeds, distinctive marks, evidence and generator versions. Regenerate affected assets in isolation, compare old and new views, migrate observations, promote passing changes selectively and retain rollback data. A hiker must be able to relocate the same bark fissure after an upgrade. Build the hierarchy now so later microscopy can extend it.

**16–17, 29 • Lighting and portability.** Keep WebGPU first and automatic WebGL2 fallback under [ADR 0012](adr/0012-cloud-native-web-flagship-aaa-visuals-and-parked-desktop.md). Separate conventional lighting, software tracing and future hardware acceleration. Select environment, screen-space, dedicated reflected views or tracing by material, distance, visibility and cost. Test off-screen objects in close reflections. When a technique fails, benchmark alternatives and record the limitation. Reconsider platforms only with measured evidence and an owner decision.

## How a pass works

**21–22, 28 • Development loop.** Rank defects by dependencies, measured impact and recurrence. Within configured compute, time and storage limits, automate research, implementation, generation, capture, evaluation and revision. Stop a loop when it passes, stops improving or exhausts its budget. Keep creative direction, major architecture, spending and final acceptance with the owner.

Development-only tools should expose free camera movement, environmental controls, source history, inferred properties, generator inputs, material and geometry details, rendering cost and comparisons with earlier versions. Keep them out of the hiker's view. Save the revision, evidence, reproduction steps, change, measurements, unresolved defects and next action for each pass.

**23–25 • Independent verification.** On each visual iteration, capture all seven canonical shots in a headless browser. Run a fresh blinded AI vision judge against matched real photographs and record every visible defect. Separate withheld field photographs from tuning data. Add randomized positions and recorded routes. An automated hiker should turn quickly, crouch, approach surfaces, inspect through Binoculars, cross asset boundaries and revisit locations under different conditions. Save failing routes and random seeds for replay.

Measure dimensions, vegetation density, reflectance, color, perceptual similarity and stability in motion separately. Check for shimmer, ghosting, clipping, floating objects, asset transitions and repeated patterns. Record missing evidence as a blocker. Keep fictional campsites out of real-world comparisons.

**26 • Benchmark.** Require sustained ≥60 genuinely rendered frames per second in each demanding scenario at F6 on the owner's RTX 5080. Exclude generated frames. Record output and internal resolutions, upscaling mode, preset, browser, GPU, driver, cache state and route. Lock adaptive resolution and effects. Test both cold streaming and warm revisits, rapid turns, dense foliage, fog, reflections and Binoculars. Report frame-time distributions, 1% lows, stalls, memory and long-run drift. Set explicit stutter thresholds from the 3.1 baseline before evaluating changes. Test adaptive play separately. Cloud captures alone cannot certify the owner's hardware.

## Completion checklist

**30 • All items require evidence.** Track unresolved issues in the [blocker log](REALISM_ASSURANCE.md#65-open-realism-blockers-log).

- [ ] The Web Edition builds and runs without missing assets, shader warnings or runtime errors across both renderer paths.
- [ ] Blinded matched-photo comparisons, held-out views and moving tests pass. All credible visual defects are resolved and the owner signs off.
- [ ] The locked 4K output benchmark passes on the owner's RTX 5080. Verify probe accuracy, streaming, offline recovery and all six playable presets.
- [ ] Demonstrate reusable generation at multiple Stanford Dish locations, stable identity, selective upgrades, rollback and automated regression detection.
- [ ] Document platform limits and extension points for later microscopy, ecology and astronomy. Publish the evidence alongside the decision.

Full animal behavior, physical locomotion, audio, finished scientific instruments and the complete library belong to later work. Milestone 3 covers rendering and its supporting infrastructure. The other eleven Trails remain gated on Stanford Dish passing the visual, performance, mechanical and audio requirements.
