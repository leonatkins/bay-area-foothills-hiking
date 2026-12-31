# Bay Area Foothills — Agent Instructions

- **Canonical Realism Standard (Always Active):** Follow [`docs/REALISM_ASSURANCE.md`](docs/REALISM_ASSURANCE.md) and [`.agents/rules/realism-assurance.md`](.agents/rules/realism-assurance.md) on every task.
- **Domain Glossary:** Use the exact canonical terminology defined in [`CONTEXT.md`](CONTEXT.md).
- **Roadmap & Decisions:** Check [`roadmap.md`](roadmap.md) and [`docs/adr/`](docs/adr/) (especially [ADR 0012](docs/adr/0012-cloud-native-web-flagship-aaa-visuals-and-parked-desktop.md)) before proposing architectural changes.
- **Core Gates:**
  - Grade visual changes against real Bay Area photos in `docs/references/<trail-id>/` using a fresh blinded AI vision-judge subagent plus owner sign-off.
  - Keep `F6 Photorealistic Max` playable at `>= 60 FPS` on RTX 5080 (WebGPU-first, WebGL2 fallback) with GPU probe green/red recommendations (`F1`–`F6`) and progressive tiered streaming.
  - Keep Stanford Dish as the vertical-slice gate before scaling to the other 11 Trails, and never silently ship fake/plastic shortcuts (log blockers in `docs/REALISM_ASSURANCE.md` instead).
- **Cloud-Native Pipeline:** Run builds in `web/` (`npm run build`) and asset scripts on Linux in [`tools/`](tools/README.md). Archived UE 5.3 files live on branch `origin/desktop`.
- **Live Vercel Testing Link:** Always host the most recent change on `https://bay-area-foothills-hiking-testing.vercel.app` (Vercel project `bay-area-foothills-hiking`, team `leon-2d74`). Every push to `main` auto-updates it; when pushing work on any other branch, also alias `bay-area-foothills-hiking-testing.vercel.app` to that latest ready deployment.
