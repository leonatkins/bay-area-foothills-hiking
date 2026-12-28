# Bay Area Foothills — Agent Instructions

- **Canonical Realism Standard (Always Active):** Follow [`docs/REALISM_ASSURANCE.md`](docs/REALISM_ASSURANCE.md) and [`.agents/rules/realism-assurance.md`](.agents/rules/realism-assurance.md) on every task.
- **Domain Glossary:** Use the exact canonical terminology defined in [`CONTEXT.md`](CONTEXT.md).
- **Roadmap & Decisions:** Check [`roadmap.md`](roadmap.md) and [`docs/adr/`](docs/adr/) (especially [ADR 0012](docs/adr/0012-cloud-native-web-flagship-aaa-visuals-and-parked-desktop.md)) before proposing architectural changes.
- **Core Gates:**
  - Grade visual changes against real Bay Area photos in `docs/references/<trail-id>/` using a fresh blinded AI vision-judge subagent plus owner sign-off.
  - Keep `F6 Photorealistic Max` playable at `>= 60 FPS` on RTX 5080 (WebGPU-first, WebGL2 fallback) with GPU probe green/red recommendations (`F1`–`F6`) and progressive tiered streaming.
  - Keep Stanford Dish as the vertical-slice gate before scaling to the other 11 Trails, and never silently ship fake/plastic shortcuts (log blockers in `docs/REALISM_ASSURANCE.md` instead).
- **Cloud-Native Pipeline:** Run builds in `web/` (`npm run build`) and asset scripts on Linux in [`tools/`](tools/README.md). Archived UE 5.3 files live on branch `origin/desktop`.

## Playable updates during development

- After each working game change, build and smoke-test the corrected mobile version, deploy it to the existing Stanford Dish Vercel project, and immediately share the verified playable URL in a progress update so the owner can explore while work continues. Do this for each playable change during a larger request.
- Keep the last working build available if a check fails. Report any publishing blocker and share a tested standalone build when available. Respect any later instruction to keep changes local or pause deployment.
