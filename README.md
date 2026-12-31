# Bay Area Foothills

AAA photorealistic, 100% diegetic first-person hiking game across 12 iconic San Francisco Bay Area foothill **Trails**, built and deployed **100% in the cloud** for modern browsers (**Web Edition**), using real USGS 3DEP LiDAR terrain, 4K CC0 photogrammetry, botanical 3D flora, and binocular-grade OpenStreetMap **Distant Vistas**.

## Repository Layout

- [`web/`](web/) — **Web Edition** flagship (Vite + TypeScript + Three.js, deployed via Vercel with Root Directory set to `web`).
- [`tools/`](tools/) — **Cloud-Native Asset Pipeline** (cross-platform Python + C++20 for USGS LiDAR, hydraulic/thermal erosion, Poly Haven photogrammetry, 3D flora/landmark GLBs, and real 3D Distant Vistas).
- [`CONTEXT.md`](CONTEXT.md) — Canonical domain glossary and terminology.
- [Playtest and development log](docs/PLAYTEST.md) — Current Web Edition, controls and test evidence.
- [Game design](docs/GAME_DESIGN.md) — Intended player experience, simulation, learning, community and open decisions.
- [Milestone 3](docs/MILESTONE_3.md) — Stanford Dish rendering decisions, upgrade sequence and completion checklist.
- [`docs/REALISM_ASSURANCE.md`](docs/REALISM_ASSURANCE.md) — Active Realism Assurance Plan (real-photo judge bar, `F1`–`F6` RTX 5080 ≥60 FPS ladder, mechanical/audio/authenticity gates, and blockers log), enforced automatically via [`.agents/rules/realism-assurance.md`](.agents/rules/realism-assurance.md) and [`AGENTS.md`](AGENTS.md).
- [`docs/references/`](docs/references/README.md) — Ground-truth real-life Bay Area reference photographs for blind visual comparison.
- [`roadmap.md`](roadmap.md) — Completed milestones and upcoming AAA Web roadmap.
- [`docs/adr/`](docs/adr/) — Architecture Decision Records (`0001`–`0012`).

> **Archived Desktop Edition (UE 5.3):** The Unreal Engine 5.3 Desktop Edition (Milestones 1–2) is preserved on the [`desktop`](../../tree/desktop) branch (see [ADR 0012](docs/adr/0012-cloud-native-web-flagship-aaa-visuals-and-parked-desktop.md)).

## Quick Start

### Web Edition
```bash
cd web
npm install
npm run dev
```

### Cloud Asset Pipeline
See [`tools/README.md`](tools/README.md) to run the Linux/cloud-native terrain, photogrammetry, flora, and Distant Vista generators.
