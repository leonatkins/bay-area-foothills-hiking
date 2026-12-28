# Bay Area Foothills • Web playtest

**Goal** • Open Stanford Dish, walk to the orientation kiosk, photograph the landscape and leave a record in the Journal. The Web Edition is the only active build. The [longer rendering plan](MILESTONE_3.md) continues in parallel with usable builds.

## Development log

### Baseline and delivery decision

- Branch `feat/playable-hike` builds on the design consolidation in `618269e` and `68e70a4`. Preserve the current Web Edition while the AI handles engineering and testing. Commit and push small changes, record tests and keep owner approval for final realism.
- The existing WebGL build has five Quality Presets. The other eleven Trails retain their earlier procedural versions. See the [open realism issues](REALISM_ASSURANCE.md#65-open-realism-blockers-log). This playtest does not claim photorealism or RTX performance.
- Built with TypeScript and Vite. Captured the Stanford Dish Trailhead and a walking frame in Chromium with software WebGL. Continuous rendering exceeded the first automation timeout. The test machine has two CPU cores and no exposed RTX device. Optional live weather and web fonts failed certificate checks here. Local assets loaded.
- Inspection found that 258 copies of one shrub submit about 5.8 million triangles before shadow passes. Test culling and track errors before making performance claims.
