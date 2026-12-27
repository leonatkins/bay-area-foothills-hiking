# 0008: Monorepo Consolidation (`desktop/` + `web/`)

Supersedes [ADR 0006](0006-shared-asset-pipeline-two-linked-repos.md).

We consolidate the **Desktop Edition** (`desktop/`) and **Web Edition** (`web/`) into one Git repository (`leonatkins/bay-area-foothills-hiking`) with shared documentation (`CONTEXT.md`, `roadmap.md`, `docs/adr/`) at the root.

## Why

- Keeping everything in one GitHub repository eliminates manual syncing of `CONTEXT.md`, `roadmap.md`, and cross-cutting ADRs across two repos and ensures Desktop + Web changes travel together in atomic commits.
- Because `desktop/.gitignore` excludes all multi-GB regenerable Unreal caches, 4K raw textures, and Nanite chunk outputs, the entire Desktop Edition adds only ~16 MB to Git—avoiding the bloat concern originally raised in ADR 0006.
- Vercel natively supports monorepos by setting **Root Directory** to `web`, so Web deployments remain fast and isolated.

## Consequences

- `CONTEXT.md`, `roadmap.md`, and all ADRs (`0001+`) live once at the repository root as the single source of truth.
- Both `web/` and `desktop/` retain their full prior Git commit histories via a history-preserving merge.
- Multi-GB generated UE5 textures/caches stay gitignored and reproducible via `desktop/Tools/` scripts.
