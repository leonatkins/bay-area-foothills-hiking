# Bay Area Foothills

Realistic, 100% diegetic first-person hiking game across 12 iconic San Francisco Bay Area foothill **Trails**, built as a single **monorepo** sharing one terrain, photogrammetry, and 3D asset pipeline across **Desktop Edition** and **Web Edition**.

## Repository Layout

- [`desktop/`](desktop/) — **Desktop Edition** (Unreal Engine 5.3 for Windows DX12 PC & macOS Apple Silicon Metal 3) + Shared Asset Pipeline tools (`desktop/Tools/`).
- [`web/`](web/) — **Web Edition** (Vite + TypeScript + Three.js, deployed via Vercel with Root Directory set to `web`).
- [`CONTEXT.md`](CONTEXT.md) — Canonical domain glossary and terminology.
- [`roadmap.md`](roadmap.md) — Completed milestones and upcoming roadmap (Milestones 2–6).
- [`docs/adr/`](docs/adr/) — Architecture Decision Records (`0001`–`0008`).

## Quick Start

### Web Edition
```bash
cd web
npm install
npm run dev
```

### Desktop Edition (UE 5.3)
See [`desktop/README.md`](desktop/README.md) for Unreal Engine 5.3 requirements, presets (`F1`–`F6`), and pipeline scripts.
