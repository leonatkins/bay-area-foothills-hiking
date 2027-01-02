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
  const flowerChance = 0.08 + season.wildflowerBloom * 0.34;

  const edge = 12;
  const keyOf = (x: number, z: number) => x * 1024 + z;

  // Generate dense verge shoulder points right outside the trail edge so path transitions organically.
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
          const fringe = 0.108 * Math.sin((i * 2 + m) * 1.8 + sign) + 0.056 * Math.cos((i * 2 + m) * 0.63 + sign * 2);
          const off = sign * (vergeBase + fringe + ((k + vergeRng.next()) / 24) ** 1.35 * 4.9);
          const along = vergeRng.next() * 2;
          const qx = px + sideX * off + dirX * along;
          const qz = pz + sideZ * off + dirZ * along;
          if (distToPath(qx, qz) <= 0.25 || terrain.isInsideWater(qx, qz, 0.8)) continue;
          const key = keyOf(Math.floor(qx / edge), Math.floor(qz / edge));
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
  const tiles = new Map<number, { level: number; meshes: T.InstancedMesh[] }>();
  const pools: T.InstancedMesh[][] = shapes.map(() => []);
  const colors = new T.Color();
  const transform = new T.Object3D();
  let lastPos = new T.Vector3(Infinity, Infinity, Infinity);

  function releaseAllTiles() {
    for (const tile of tiles.values()) {
      for (const mesh of tile.meshes) {
        mesh.visible = false;
        pools[shapes.indexOf(mesh.geometry)].push(mesh);
      }
    }
    tiles.clear();
  }

  function update(p: T.Vector3) {
    lastPos.copy(p);
    const maxDist = cfg.maxDist;
    const rows = cfg.rows;
    const span = Math.ceil(maxDist / edge);
    const cx = Math.floor(p.x / edge);
    const cz = Math.floor(p.z / edge);
    const wanted = new Map<number, [number, number, number]>();
    for (let x = cx - span; x <= cx + span; x++) {
      for (let z = cz - span; z <= cz + span; z++) {
        const d = Math.hypot((x + 0.5) * edge - p.x, (z + 0.5) * edge - p.z);
        if (d < maxDist) wanted.set(keyOf(x, z), [x, z, d < 20 ? 0 : d < 42 ? 1 : 2]);
      }
    }
    for (const [key, tile] of tiles) {
      if (wanted.get(key)?.[2] !== tile.level) {
        tiles.delete(key);
        for (const mesh of tile.meshes) {
          mesh.visible = false;
          pools[shapes.indexOf(mesh.geometry)].push(mesh);
        }
      }
    }
    for (const [key, [tx, tz, level]] of wanted) {
      if (tiles.has(key)) continue;
      const n = rows[level];
      const batches = shapes.map(() => [] as number[]);
      const rng = new SeededRandom(key + 12429);
      const detail = new SeededRandom(key + 822);
      const plant = (x: number, z: number, scale: number) => {
        if (Math.abs(x) >= half || Math.abs(z) >= half) return;
        if (distToPath(x, z) <= 0.25 || terrain.isInsideWater(x, z, 0.8)) return;
        const wave = Math.sin(x * 0.31 + z * 0.1) * Math.cos(z * 0.46 - x * 0.12);
        const y = height(x, z);
        // North-facing slopes (rising southward) retain more moisture.
        const moisture =
          wave + 0.51 * Math.sin(z * 0.76 + x * 0.47) + (level === 0 ? T.MathUtils.clamp(height(x, z + 1) - y, -0.45, 0.45) : 0);
        const sp = moisture > 0.64 ? 2 : moisture > 0.04 ? 1 : 0;
        const angle = rng.range(0, Math.PI * 2);
        const h = rng.range(0.66, 1.03) + wave * 0.12;
        const bloom = Math.sin(x * 1.39 + z * 0.8) + Math.cos(z * 1.93 - x * 0.62);
        const flowering = bloom > 0.53;
        const dry = T.MathUtils.clamp(rng.next() ** 2 * 0.58 + 0.18 - 0.11 * moisture + seasonDryBias, 0.04, 0.98);
        batches[level === 0 ? sp : level + 2].push(x, y - 0.024, z, angle, scale, h * (flowering ? 0.63 : 1), dry);
        if (level !== 0) return;
        if (flowering && detail.next() < flowerChance) {
          batches[moisture > 0.21 ? 9 : 8].push(x, y - 0.005, z, angle, detail.range(0.84, 1.14), detail.range(0.79, 1.23), -1);
        } else if (!flowering && detail.next() < 0.16) {
          batches[5 + sp].push(x, y - 0.01, z, angle, 1, h, -1);
        }
      };

      const verge = shoulders.get(key) ?? [];
      const stride = [1, 2, 5][level];
      for (let i = 0; i < verge.length; i += stride) {
        plant(verge[i].x, verge[i].z, 0.79 + level * 0.4);
      }
      for (let i = 0; i < n * n; i++) {
        const x = (tx + ((i % n) + rng.next()) / n) * edge;
        const z = (tz + (Math.floor(i / n) + rng.next()) / n) * edge;
        if (Math.abs(x) >= half || Math.abs(z) >= half) continue;
        if (mask) {
          const mu = Math.floor(x + half);
          const mv = Math.floor(z + half);
          if (mu >= 0 && mu < size && mv >= 0 && mv < size && mask[mv * size + mu]) continue;
        }
        plant(x, z, rng.range(0.86, 1.44) + level * 0.52);
      }

      const meshes: T.InstancedMesh[] = [];
      batches.forEach((data, id) => {
        if (!data.length) return;
        const count = data.length / 7;
        let mesh = pools[id].pop();
        if (mesh && mesh.instanceMatrix.count < count) {
          group.remove(mesh);
          mesh.dispose();
          mesh = undefined;
        }
        if (!mesh) {
          const capacity = 2 ** Math.ceil(Math.log2(count));
          mesh = new T.InstancedMesh(shapes[id], grass, capacity);
          group.add(mesh);
        }
        mesh.visible = mesh.receiveShadow = true;
        mesh.castShadow = cfg.castNear && level === 0;
        for (let i = 0, k = 0; i < count; i++, k += 7) {
          transform.position.fromArray(data, k);
          transform.rotation.y = data[k + 3];
          let yScale = data[k + 5];
          if (level === 2) {
            const dist = Math.hypot(data[k] - p.x, data[k + 2] - p.z);
            const fade = 1 - T.MathUtils.smoothstep(dist, maxDist * 0.78, maxDist);
            yScale *= 0.15 + 0.85 * fade;
          }
          transform.scale.set(data[k + 4], yScale, data[k + 4]);
          transform.updateMatrix();
          mesh.setMatrixAt(i, transform.matrix);
          const dryness = data[k + 6];
          mesh.setColorAt(i, dryness < 0 ? colors.setScalar(1) : leaf(dryness));
        }
        mesh.count = count;
        mesh.computeBoundingSphere();
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor!.needsUpdate = true;
        meshes.push(mesh);
      });
      tiles.set(key, { level, meshes });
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
