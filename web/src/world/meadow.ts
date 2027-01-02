import * as T from 'three';
import { GraphicsQuality } from '../types';
import { SeededRandom } from '../utils/prng';
import { getLiveBayAreaSeason } from '../weather/season';
import { leaf } from './goldenHour';
import { grassGeometry, seedHead, wildflower } from './grassland';
import { RealHeightmapTerrain } from './realTerrain';
import { TrailTerrain } from './terrain';

function meadowConfigForQuality(q: GraphicsQuality) {
  switch (q) {
    case 'battery':
      return { maxDist: 42, rows: [18, 12, 7] as const, castNear: false };
    case 'low':
      return { maxDist: 64, rows: [22, 15, 8] as const, castNear: false };
    case 'medium':
      return { maxDist: 85, rows: [27, 18, 10] as const, castNear: true };
    case 'high':
      return { maxDist: 102, rows: [30, 20, 11] as const, castNear: true };
    case 'ultra':
      return { maxDist: 117, rows: [32, 21, 11] as const, castNear: true };
    case 'photorealistic':
      return { maxDist: 132, rows: [36, 24, 13] as const, castNear: true };
  }
}

export interface MeadowSystem {
  readonly group: T.Group;
  update(p: T.Vector3): void;
  setQuality(q: GraphicsQuality): void;
  dispose(): void;
}

export function addMeadow(
  container: T.Group,
  terrain: TrailTerrain,
  grass: T.Material,
  quality: GraphicsQuality,
  mask?: Uint8Array
): MeadowSystem {
  const group = new T.Group();
  group.name = 'ProceduralMeadow';
  container.add(group);

  const species = [0, 1, 2];
  const shapes = [
    ...species.map((i) => grassGeometry(0, i)),
    grassGeometry(1, 0),
    grassGeometry(2, 0),
    ...species.map(seedHead),
    wildflower(true),
    wildflower(false),
  ];

  const isReal = terrain instanceof RealHeightmapTerrain;
  const size = Math.round(terrain.worldHalfSize * 2);
  const half = size / 2;
  const height = (x: number, z: number) => (isReal ? terrain.meshHeight(x, z) : terrain.getHeight(x, z));
  const distToPath = (x: number, z: number) =>
    isReal
      ? terrain.distanceToPaving(x, z)
      : terrain.queryTrail(x, z).dist - terrain.trail.biome.trailWidth * 0.5;
  const season = getLiveBayAreaSeason();
  // Season greenness shifts dryness from emerald winter/spring (low dry) to golden summer/fall (high dry).
  const seasonDryBias = (1 - season.greenness) * 0.44 - 0.16;

  // Biome-aware understory: dense redwood canyon trails suppress sunny poppies & golden wild oats.
  const redwoodCount = terrain.trail.biome.foliage.redwood;
  const isRedwoodCanyon = terrain.trail.biome.id === 'redwood-canyon' || redwoodCount > 150;
  const isRedwoodUnderstory = isRedwoodCanyon || redwoodCount > 40;
  const flowerChance = isRedwoodUnderstory ? 0 : 0.08 + season.wildflowerBloom * 0.34;

  // Two-tier hierarchy: 12 m fine tiles ONLY for near LOD0 (d < 24 m), 36 m coarse tiles (3×3 fine) for LOD1 & LOD2.
  const fineEdge = 12;
  const subDiv = 3;
  const coarseEdge = fineEdge * subDiv; // 36 m
  const keyOf = (x: number, z: number) => x * 2048 + z;

  // 0 = open meadow, 1 = bare road / oak root-flare leaf litter, 2 = oak drip-line grass thinning ring
  const maskVal = (x: number, z: number): number => {
    if (!mask) return 0;
    const mu = Math.floor(x + half);
    const mv = Math.floor(z + half);
    return mu >= 0 && mu < size && mv >= 0 && mv < size ? mask[mv * size + mu] : 0;
  };

  // Generate dense verge shoulder points indexed by 12 m fine cell so path edges transition organically.
  const shoulders = new Map<number, T.Vector3[]>();
  const vergeRng = new SeededRandom(941);
  const samples = terrain.samples;
  const segCount = terrain.trail.isLoop ? samples.length : Math.max(0, samples.length - 1);
  const vergeBase = terrain.trail.biome.trailWidth * 0.5 + 0.12;
  for (let i = 0; i < segCount; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % samples.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const segLen = Math.hypot(dx, dz);
    if (segLen < 0.01) continue;
    const dirX = dx / segLen;
    const dirZ = dz / segLen;
    const sideX = dirZ;
    const sideZ = -dirX;
    for (let m = 0; m < segLen; m += 2) {
      const px = a.x + dirX * m;
      const pz = a.z + dirZ * m;
      for (const sign of [-1, 1]) {
        for (let k = 0; k < 24; k++) {
          const fringe =
            0.108 * Math.sin((i * 2 + m) * 1.8 + sign) + 0.056 * Math.cos((i * 2 + m) * 0.63 + sign * 2);
          const off = sign * (vergeBase + fringe + ((k + vergeRng.next()) / 24) ** 1.35 * 4.9);
          const along = vergeRng.next() * 2;
          const qx = px + sideX * off + dirX * along;
          const qz = pz + sideZ * off + dirZ * along;
          if (distToPath(qx, qz) <= 0.25 || terrain.isInsideWater(qx, qz, 0.8) || maskVal(qx, qz) === 1) continue;
          const key = keyOf(Math.floor(qx / fineEdge), Math.floor(qz / fineEdge));
          let list = shoulders.get(key);
          if (!list) {
            list = [];
            shoulders.set(key, list);
          }
          list.push(new T.Vector3(qx, height(qx, qz) - 0.04, qz));
        }
      }
    }
  }

  let cfg = meadowConfigForQuality(quality);
  // Cached raw instance arrays per 12 m fine LOD0 tile (keyed by fineKey)
  const fineCache = new Map<number, number[][]>();
  // Rendered LOD0 grass meshes grouped by parent 36 m coarse cell (<= 4 cells × 3 species = <= 12 draw calls!)
  const nearGrassCells = new Map<number, { subMask: number; meshes: T.InstancedMesh[] }>();
  // Merged LOD0 sparse meshes (shapes 5..9: 3 seed heads + poppy + lupine = at most 5 draw calls total!)
  const sparseMeshes: (T.InstancedMesh | null)[] = [null, null, null, null, null];
  let lastFineSig = '';
  // Rendered 36 m coarse LOD1 & LOD2 tiles (1 draw call each!)
  const coarseTiles = new Map<number, { level: number; subMask: number; mesh: T.InstancedMesh | null }>();
  const pools: T.InstancedMesh[][] = shapes.map(() => []);

  const colors = new T.Color();
  const transform = new T.Object3D();
  let lastPos = new T.Vector3(Infinity, Infinity, Infinity);

  function recycleMesh(mesh: T.InstancedMesh | null) {
    if (!mesh) return;
    mesh.visible = false;
    const idx = shapes.indexOf(mesh.geometry);
    if (idx >= 0) pools[idx].push(mesh);
  }

  function acquireMesh(shapeId: number, count: number): T.InstancedMesh {
    let mesh = pools[shapeId].pop();
    if (mesh && mesh.instanceMatrix.count < count) {
      group.remove(mesh);
      mesh.dispose();
      mesh = undefined;
    }
    if (!mesh) {
      const capacity = 2 ** Math.ceil(Math.log2(Math.max(16, count)));
      mesh = new T.InstancedMesh(shapes[shapeId], grass, capacity);
      group.add(mesh);
    }
    return mesh;
  }

  function uploadBatch(
    shapeId: number,
    data: number[],
    castShadow: boolean,
    fadeLod2: boolean,
    p: T.Vector3,
    maxDist: number
  ): T.InstancedMesh | null {
    if (!data.length) return null;
    const count = data.length / 7;
    const mesh = acquireMesh(shapeId, count);
    mesh.visible = true;
    mesh.receiveShadow = true;
    mesh.castShadow = castShadow;
    for (let i = 0, k = 0; i < count; i++, k += 7) {
      transform.position.fromArray(data, k);
      transform.rotation.y = data[k + 3];
      let yScale = data[k + 5];
      if (fadeLod2) {
        const dist = Math.hypot(data[k] - p.x, data[k + 2] - p.z);
        const fade = 1 - T.MathUtils.smoothstep(dist, maxDist * 0.78, maxDist);
        yScale *= 0.15 + 0.85 * fade;
      }
      transform.scale.set(data[k + 4], yScale, data[k + 4]);
      transform.updateMatrix();
      mesh.setMatrixAt(i, transform.matrix);
      const dryness = data[k + 6];
      if (dryness < 0) {
        colors.setScalar(1);
      } else {
        colors.copy(leaf(dryness));
        if (isRedwoodUnderstory) {
          // Deep shaded redwood forest-emerald sedge/sorrel tint (suppresses sunny golden-oat wash)
          const shade = isRedwoodCanyon ? 0.64 : 0.78;
          colors.setRGB(colors.r * shade * 0.86, colors.g * shade * 1.06, colors.b * shade * 0.96);
        }
      }
      mesh.setColorAt(i, colors);
    }
    mesh.count = count;
    mesh.computeBoundingSphere();
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
    return mesh;
  }

  function releaseAllTiles() {
    fineCache.clear();
    for (const cell of nearGrassCells.values()) {
      for (const mesh of cell.meshes) recycleMesh(mesh);
    }
    nearGrassCells.clear();
    for (let i = 0; i < sparseMeshes.length; i++) {
      if (sparseMeshes[i]) {
        recycleMesh(sparseMeshes[i]);
        sparseMeshes[i] = null;
      }
    }
    lastFineSig = '';
    for (const tile of coarseTiles.values()) {
      recycleMesh(tile.mesh);
    }
    coarseTiles.clear();
  }

  // Deterministic population of one 12 m fine sub-cell into target batch arrays.
  function populateFineSubCell(tx: number, tz: number, level: number, batches: number[][]) {
    const key = keyOf(tx, tz);
    const n = cfg.rows[level];
    const rng = new SeededRandom(key + 12429);
    const detail = new SeededRandom(key + 822);

    const plant = (x: number, z: number, scale: number) => {
      if (Math.abs(x) >= half || Math.abs(z) >= half) return;
      const mv = maskVal(x, z);
      if (mv === 1) return;
      const isOakThin = mv === 2;
      if (isOakThin && rng.next() < 0.72) return;
      if (distToPath(x, z) <= 0.25 || terrain.isInsideWater(x, z, 0.8)) return;
      const wave = Math.sin(x * 0.31 + z * 0.1) * Math.cos(z * 0.46 - x * 0.12);
      // On redwood canyon trails (redwood > 40), suppress ~85% of meadow grass so the dark moist
      // redwood needle-duff forest floor & Sword Ferns dominate instead of a sunny green lawn!
      if (isRedwoodUnderstory) {
        const suppressChance = isRedwoodCanyon ? 0.87 : 0.76;
        if (rng.next() < suppressChance || wave < -0.15) return;
      }

      const y = height(x, z);
      // North-facing slopes (rising southward) retain more moisture.
      const moisture =
        wave +
        0.51 * Math.sin(z * 0.76 + x * 0.47) +
        (level === 0 ? T.MathUtils.clamp(height(x, z + 1) - y, -0.45, 0.45) : 0);
      const sp = moisture > 0.64 ? 2 : moisture > 0.04 ? 1 : 0;
      const angle = rng.range(0, Math.PI * 2);
      const baseH = rng.range(0.66, 1.03) + wave * 0.12;
      const h = (isRedwoodUnderstory ? baseH * (isRedwoodCanyon ? 0.42 : 0.56) : baseH) * (isOakThin ? 0.68 : 1);

      // Multi-scale domain-warped organic micro-patch field (pow(bloom, 2)) for clustered California poppies
      const macroPatch =
        0.5 +
        0.5 *
          (Math.sin(x * 0.17 + z * 0.11 + Math.cos(z * 0.09) * 1.8) *
            Math.cos(z * 0.19 - x * 0.13 + Math.sin(x * 0.08) * 1.6));
      const microRaw =
        0.5 +
        0.25 *
          (Math.sin(x * 1.18 + z * 0.74 + macroPatch * 2.1) +
            Math.cos(z * 1.41 - x * 0.89 - macroPatch * 1.7));
      const bloomIntensity = Math.pow(Math.max(0, microRaw * (0.45 + 0.75 * macroPatch)), 2);
      const flowering = !isRedwoodUnderstory && !isOakThin && bloomIntensity > 0.60;

      const dry = isRedwoodUnderstory
        ? T.MathUtils.clamp(0.14 + rng.next() * 0.14 - 0.03 * moisture, 0.12, 0.28)
        : T.MathUtils.clamp(
            rng.next() ** 2 * 0.58 + 0.18 - 0.11 * moisture + seasonDryBias + (isOakThin ? 0.14 : 0),
            0.04,
            0.98
          );

      batches[level === 0 ? sp : level + 2].push(
        x,
        y - 0.024,
        z,
        angle,
        scale,
        h * (flowering ? 0.65 : 1),
        dry
      );

      if (level !== 0) return;

      if (flowering && flowerChance > 0) {
        const triggerProb = flowerChance * (0.42 + 1.55 * (bloomIntensity - 0.60));
        if (detail.next() < triggerProb) {
          const flowerBatch = moisture > 0.34 ? 9 : 8;
          // Spawn a tight organic micro-patch of 2..4 neighboring poppy/lupine clumps (each carries 4 blooms!)
          const clusterCount = 1 + detail.int(1, 3);
          for (let c = 0; c < clusterCount; c++) {
            const cDist = c === 0 ? 0 : detail.range(0.18, 0.58);
            const cAng = detail.range(0, Math.PI * 2);
            const fx = x + Math.cos(cAng) * cDist;
            const fz = z + Math.sin(cAng) * cDist;
            if (Math.abs(fx) >= half || Math.abs(fz) >= half) continue;
            if (c > 0 && (distToPath(fx, fz) <= 0.25 || terrain.isInsideWater(fx, fz, 0.8) || maskVal(fx, fz) !== 0)) {
              continue;
            }
            const fy = c === 0 ? y : height(fx, fz);
            batches[flowerBatch].push(
              fx,
              fy - 0.005,
              fz,
              detail.range(0, Math.PI * 2),
              detail.range(0.84, 1.16),
              detail.range(0.80, 1.24),
              -1
            );
          }
        }
      } else if (!isRedwoodUnderstory && !isOakThin && !flowering && detail.next() < 0.16) {
        batches[5 + sp].push(x, y - 0.01, z, angle, 1, h, -1);
      }
    };

    const verge = shoulders.get(key) ?? [];
    const stride = [1, 2, 5][level];
    for (let i = 0; i < verge.length; i += stride) {
      plant(verge[i].x, verge[i].z, 0.79 + level * 0.4);
    }
    for (let i = 0; i < n * n; i++) {
      const x = (tx + ((i % n) + rng.next()) / n) * fineEdge;
      const z = (tz + (Math.floor(i / n) + rng.next()) / n) * fineEdge;
      if (Math.abs(x) >= half || Math.abs(z) >= half) continue;
      plant(x, z, rng.range(0.86, 1.44) + level * 0.52);
    }
  }

  function update(p: T.Vector3) {
    lastPos.copy(p);
    const maxDist = cfg.maxDist;
    const nearRadius = Math.min(24, maxDist * 0.55);
    const midRadius = Math.min(56, maxDist * 0.85);

    // 1. Identify fine 12 m tiles inside near LOD0 radius (d < 24 m, ~12 tiles)
    const fineSpan = Math.ceil(nearRadius / fineEdge) + 1;
    const fcx = Math.floor(p.x / fineEdge);
    const fcz = Math.floor(p.z / fineEdge);
    const wantedFine = new Map<number, [number, number]>();
    const nearCellMasks = new Map<number, { cx: number; cz: number; subMask: number }>();

    for (let fx = fcx - fineSpan; fx <= fcx + fineSpan; fx++) {
      for (let fz = fcz - fineSpan; fz <= fcz + fineSpan; fz++) {
        const d = Math.hypot((fx + 0.5) * fineEdge - p.x, (fz + 0.5) * fineEdge - p.z);
        if (d < nearRadius && d < maxDist) {
          wantedFine.set(keyOf(fx, fz), [fx, fz]);
          const parentCX = Math.floor(fx / subDiv);
          const parentCZ = Math.floor(fz / subDiv);
          const ox = fx - parentCX * subDiv;
          const oz = fz - parentCZ * subDiv;
          const bit = 1 << (oz * subDiv + ox);
          const cKey = keyOf(parentCX, parentCZ);
          const entry = nearCellMasks.get(cKey);
          if (entry) entry.subMask |= bit;
          else nearCellMasks.set(cKey, { cx: parentCX, cz: parentCZ, subMask: bit });
        }
      }
    }

    // Evict stale 12 m fine cache entries & populate new LOD0 fine tiles
    for (const key of fineCache.keys()) {
      if (!wantedFine.has(key)) fineCache.delete(key);
    }
    for (const [key, [fx, fz]] of wantedFine) {
      if (fineCache.has(key)) continue;
      const batches = shapes.map(() => [] as number[]);
      populateFineSubCell(fx, fz, 0, batches);
      fineCache.set(key, batches);
    }

    // 2. Update parent-cell-grouped LOD0 grass meshes (<= 4 coarse cells × 3 species = <= 12 draw calls!)
    for (const [cKey, cell] of nearGrassCells) {
      const wanted = nearCellMasks.get(cKey);
      if (!wanted || wanted.subMask !== cell.subMask) {
        for (const m of cell.meshes) recycleMesh(m);
        nearGrassCells.delete(cKey);
      }
    }
    for (const [cKey, { cx, cz, subMask }] of nearCellMasks) {
      if (nearGrassCells.has(cKey)) continue;
      const combined: [number[], number[], number[]] = [[], [], []];
      for (let oz = 0; oz < subDiv; oz++) {
        for (let ox = 0; ox < subDiv; ox++) {
          if ((subMask & (1 << (oz * subDiv + ox))) === 0) continue;
          const cached = fineCache.get(keyOf(cx * subDiv + ox, cz * subDiv + oz));
          if (!cached) continue;
          for (let sp = 0; sp < 3; sp++) {
            const src = cached[sp];
            for (let i = 0; i < src.length; i++) combined[sp].push(src[i]);
          }
        }
      }
      const meshes: T.InstancedMesh[] = [];
      for (let sp = 0; sp < 3; sp++) {
        const mesh = uploadBatch(sp, combined[sp], cfg.castNear, false, p, maxDist);
        if (mesh) meshes.push(mesh);
      }
      nearGrassCells.set(cKey, { subMask, meshes });
    }

    // 3. Merge all sparse LOD0 shapes (seedHeads 5..7 + wildflowers 8..9) into <= 5 single InstancedMeshes
    const fineSig = [...wantedFine.keys()].sort((a, b) => a - b).join(',');
    if (fineSig !== lastFineSig) {
      lastFineSig = fineSig;
      const sparseCombined: number[][] = [[], [], [], [], []];
      for (const fKey of wantedFine.keys()) {
        const cached = fineCache.get(fKey);
        if (!cached) continue;
        for (let s = 0; s < 5; s++) {
          const src = cached[5 + s];
          for (let i = 0; i < src.length; i++) sparseCombined[s].push(src[i]);
        }
      }
      for (let s = 0; s < 5; s++) {
        recycleMesh(sparseMeshes[s]);
        sparseMeshes[s] = uploadBatch(5 + s, sparseCombined[s], false, false, p, maxDist);
      }
    }

    // 4. Coarse 36 m tile grid for mid LOD1 (24..56 m) and far LOD2 (56..maxDist)
    const coarseSpan = Math.ceil((maxDist + coarseEdge) / coarseEdge);
    const ccx = Math.floor(p.x / coarseEdge);
    const ccz = Math.floor(p.z / coarseEdge);
    const wantedCoarse = new Map<number, { cx: number; cz: number; level: number; subMask: number }>();

    for (let cx = ccx - coarseSpan; cx <= ccx + coarseSpan; cx++) {
      for (let cz = ccz - coarseSpan; cz <= ccz + coarseSpan; cz++) {
        let subMask = 0;
        for (let oz = 0; oz < subDiv; oz++) {
          const fz = cz * subDiv + oz;
          for (let ox = 0; ox < subDiv; ox++) {
            const fx = cx * subDiv + ox;
            const fKey = keyOf(fx, fz);
            if (wantedFine.has(fKey)) continue;
            const dSub = Math.hypot((fx + 0.5) * fineEdge - p.x, (fz + 0.5) * fineEdge - p.z);
            if (dSub < maxDist) {
              subMask |= 1 << (oz * subDiv + ox);
            }
          }
        }
        if (subMask === 0) continue;
        const dCoarse = Math.hypot((cx + 0.5) * coarseEdge - p.x, (cz + 0.5) * coarseEdge - p.z);
        const level = dCoarse < midRadius || (subMask !== 0x1ff && dCoarse < midRadius + 18) ? 1 : 2;
        wantedCoarse.set(keyOf(cx, cz), { cx, cz, level, subMask });
      }
    }

    for (const [cKey, tile] of coarseTiles) {
      const wanted = wantedCoarse.get(cKey);
      if (!wanted || wanted.level !== tile.level || wanted.subMask !== tile.subMask) {
        recycleMesh(tile.mesh);
        coarseTiles.delete(cKey);
      }
    }

    for (const [cKey, { cx, cz, level, subMask }] of wantedCoarse) {
      if (coarseTiles.has(cKey)) continue;
      const shapeId = level + 2; // 3 for LOD1, 4 for LOD2
      const batches = shapes.map(() => [] as number[]);
      for (let oz = 0; oz < subDiv; oz++) {
        const fz = cz * subDiv + oz;
        for (let ox = 0; ox < subDiv; ox++) {
          if ((subMask & (1 << (oz * subDiv + ox))) === 0) continue;
          populateFineSubCell(cx * subDiv + ox, fz, level, batches);
        }
      }
      const mesh = uploadBatch(shapeId, batches[shapeId], false, level === 2, p, maxDist);
      coarseTiles.set(cKey, { level, subMask, mesh });
    }
  }

  function setQuality(q: GraphicsQuality) {
    cfg = meadowConfigForQuality(q);
    releaseAllTiles();
    if (Number.isFinite(lastPos.x)) {
      update(lastPos);
    }
  }

  function dispose() {
    releaseAllTiles();
    for (const pool of pools) {
      for (const mesh of pool) {
        group.remove(mesh);
        mesh.dispose();
      }
      pool.length = 0;
    }
    for (const geo of shapes) geo.dispose();
    container.remove(group);
  }

  return { group, update, setQuality, dispose };
}
