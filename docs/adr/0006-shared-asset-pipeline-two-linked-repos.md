# 0006: Two Linked Repositories with Shared Asset Pipeline

> **Status: Superseded by [ADR 0008](0008-monorepo-consolidation.md).** Both Editions now live in a single monorepo (`desktop/` and `web/`).

We keep the Web Edition (`bay-area-foothills-hiking`) and Desktop Edition (`bay-area-foothills-ue5`) in two separate linked repositories rather than merging into a monorepo. The Desktop repository owns the Shared Asset Pipeline (USGS LiDAR terrain, erosion masks, photogrammetry textures, and 3D flora/landmark meshes) and exports lightweight compressed bundles directly into the Web repository so Web stays small for fast free static hosting while preserving its existing Git history and URL.

## Considered Options

- **Single monorepo (`/web`, `/ue5`, `/pipeline`):** Rejected to avoid bloating the Web deployment repository with Unreal Engine project files and disrupting the existing Web repository root.

## Consequences

- Running the pipeline export updates both the Desktop Unreal project and the Web repository's static asset bundle from one source of truth, guaranteeing identical terrain shape, layouts, and 3D silhouettes.
- `CONTEXT.md` and cross-cutting ADRs (`0006+`) are kept synchronized across both repositories.
