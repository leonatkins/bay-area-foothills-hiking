import { leaf } from './goldenHour';
import * as T from 'three';
import { GraphicsQuality } from '../types';
import { SeededRandom } from '../utils/prng';
import { SharedDishBundleData } from './sharedAssets';
import { RealHeightmapTerrain } from './realTerrain';
import { TrailTerrain } from './terrain';
import { CollisionWorld } from './colliders';
import { oakSpray, woodyGeometry, plantMaterial } from './plantGeometry';
import { featherShadow } from './vision';

type PlantSite = { x: number; y: number; z: number; scale: number; yaw: number; tone: number; variant: number };

interface GroveHandle {
  update(p: T.Vector3): void;
  setQuality(q: GraphicsQuality): void;
  dispose(): void;
}

function shrubFarForQuality(q: GraphicsQuality): number {
  switch (q) {
    case 'battery':
      return 220;
    case 'low':
      return 340;
    case 'medium':
      return 480;
    case 'high':
      return 580;
    case 'ultra':
      return 640;
    case 'photorealistic':
      return 740;
  }
}

function oakFarForQuality(q: GraphicsQuality): number {
  switch (q) {
    case 'battery':
      return 650;
    case 'low':
      return 820;
    case 'medium':
    case 'high':
    case 'ultra':
      return 1050;
    case 'photorealistic':
      return 1250;
  }
}

// Each cell holds fixed world positions. Select a mesh by range, keeping the
// same orientation and dimensions at every level and when turning around.
function grove(
  container: T.Group,
  sites: PlantSite[],
  oak: boolean,
  initialQuality: GraphicsQuality,
  sources?: T.Vector3[]
): GroveHandle {
  const cells = new Map<number, PlantSite[]>();
  const edge = oak ? 128 : 64;
  for (const plant of sites) {
    const key = Math.floor(plant.x / edge) * 1024 + Math.floor(plant.z / edge);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push(plant);
  }
  const variants = oak ? 7 : 4;
  const sockets = Array.from({ length: variants }, () => [] as T.Vector3[]);
  const up = new T.Vector3(0, 1, 0);
  const transform = new T.Object3D();
  const color = new T.Color();
  const ranges = oak ? [43, 158, 385, 1050] : [22, 86, 640];
  let far = oak ? oakFarForQuality(initialQuality) : shrubFarForQuality(initialQuality);
  let allowShrubShadow = initialQuality !== 'battery' && initialQuality !== 'low';
  let allowCloseSprays = initialQuality !== 'battery';

  // Batch separately by azimuth so Three can cull swaths behind the viewer while keeping draw calls lean:
  // 3 sectors for near/mid levels (0, 1), 1 merged sector for far/close levels (>= 2).
  const sectorsForLevel = (level: number) => (level >= 2 ? 1 : 3);
  const shapes = ranges.map((_, level) =>
    Array.from({ length: variants }, (_, i) => woodyGeometry(oak, level, i, level === 0 ? sockets[i] : undefined))
  );
  // At walking distance swap the entire closed crown for open shoots.
  const shoots = oak ? [oakSpray(false), oakSpray(true)] : [];
  if (oak) shapes.push(Array.from({ length: variants }, (_, i) => woodyGeometry(true, -1, i)));

  const groupRoot = new T.Group();
  groupRoot.name = oak ? 'ProceduralOaks' : 'ProceduralShrubs';
  container.add(groupRoot);

  const levelOffsets: number[] = [];
  let totalGroupOffset = 0;
  const groups = shapes.flatMap((row, level) => {
    levelOffsets[level] = totalGroupOffset;
    const sec = sectorsForLevel(level);
    totalGroupOffset += row.length * sec;
    return row.flatMap((geometry) =>
      Array.from({ length: sec }, () => ({
        geometry,
        level,
        spray: null as T.InstancedMesh | null,
        list: [] as PlantSite[],
        mesh: null as T.InstancedMesh | null,
      }))
    );
  });

  function update(p: T.Vector3) {
    if (sources) sources.length = 0;
    for (const g of groups) g.list.length = 0;
    for (const cell of cells.values()) {
      if (Math.hypot(cell[0].x - p.x, cell[0].z - p.z) > far + edge * 1.42) continue;
      for (const site of cell) {
        const dx = site.x - p.x;
        const dz = site.z - p.z;
        const d = dx * dx + dz * dz;
        if (d > far * far) continue;
        // Approximate angular size. Always retain exact twigs inside 38 m wind emitter radius.
        const scale = oak ? Math.max(0.94, site.scale) : Math.max(0.58, site.scale);
        const range = d / (scale * scale);
        const level =
          oak && allowCloseSprays && range < 16 ** 2
            ? 4
            : range < ranges[0] ** 2
            ? 0
            : range < ranges[1] ** 2
            ? 1
            : oak && range > ranges[2] ** 2
            ? 3
            : 2;
        const sec = sectorsForLevel(level);
        const sector = sec === 1 ? 0 : Math.floor(((Math.atan2(dz, dx) + Math.PI) * sec) / (Math.PI * 2)) % sec;
        const variant = site.variant;
        if (sources && d < 38 ** 2) {
          const offset = new T.Vector3(site.x, site.y, site.z);
          for (const bud of sockets[variant]) {
            sources.push(bud.clone().multiplyScalar(site.scale).applyAxisAngle(up, site.yaw).add(offset));
          }
        }
        groups[levelOffsets[level] + variant * sec + sector].list.push(site);
      }
    }
    for (const group of groups) {
      const count = group.list.length;
      if (!count) {
        if (group.mesh) group.mesh.visible = false;
        if (group.spray) group.spray.visible = false;
        continue;
      }
      if (!group.mesh || group.mesh.instanceMatrix.count < count) {
        if (group.mesh) {
          groupRoot.remove(group.mesh);
          group.mesh.dispose();
        }
        const capacity = 2 ** Math.ceil(Math.log2(Math.max(16, count)));
        group.mesh = new T.InstancedMesh(group.geometry, plantMaterial, capacity);
        group.mesh.castShadow = oak ? group.level < 2 || group.level === 4 : allowShrubShadow && group.level === 0;
        group.mesh.receiveShadow = true;
        groupRoot.add(group.mesh);
      } else {
        group.mesh.castShadow = oak ? group.level < 2 || group.level === 4 : allowShrubShadow && group.level === 0;
      }
      const mesh = group.mesh;
      mesh.count = count;
      mesh.visible = true;
      for (let i = 0; i < count; i++) {
        const site = group.list[i];
        transform.position.set(site.x, site.y, site.z);
        transform.rotation.y = site.yaw;
        transform.scale.setScalar(site.scale);
        transform.updateMatrix();
        mesh.setMatrixAt(i, transform.matrix);
        mesh.setColorAt(i, color.setScalar(site.tone));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();

      if (group.level !== 4) {
        if (group.spray) group.spray.visible = false;
        continue;
      }
      const variant = group.list[0].variant;
      const blue = variant >= 4;
      const buds = sockets[variant];
      const total = count * buds.length;
      if (!group.spray || group.spray.instanceMatrix.count < total) {
        if (group.spray) {
          groupRoot.remove(group.spray);
          group.spray.dispose();
        }
        group.spray = new T.InstancedMesh(shoots[Number(blue)], plantMaterial, total);
        group.spray.castShadow = group.spray.receiveShadow = true;
        groupRoot.add(group.spray);
      }
      const spray = group.spray;
      spray.visible = true;
      spray.count = total;
      let k = 0;
      for (const site of group.list) {
        const rng = new SeededRandom(variant + 293);
        const offset = new T.Vector3(site.x, site.y, site.z);
        for (const bud of buds) {
          transform.position.copy(bud).multiplyScalar(site.scale).applyAxisAngle(up, site.yaw).add(offset);
          transform.rotation.set(rng.range(-0.75, 0.75), site.yaw + rng.next() * 6.28, rng.range(-0.7, 0.7));
          transform.scale.setScalar(rng.range(0.91, 1.12));
          transform.updateMatrix();
          spray.setMatrixAt(k, transform.matrix);
          const tint = leaf(rng.range(0.025, 0.25));
          if (blue) tint.lerp(color.setScalar(tint.g), 0.27);
          spray.setColorAt(k++, tint.multiplyScalar(site.tone * (blue ? 1 : 0.86)));
        }
      }
      transform.rotation.set(0, 0, 0);
      spray.instanceMatrix.needsUpdate = true;
      spray.instanceColor!.needsUpdate = true;
      spray.computeBoundingSphere();
    }
  }

  function setQuality(q: GraphicsQuality) {
    far = oak ? oakFarForQuality(q) : shrubFarForQuality(q);
    allowShrubShadow = q !== 'battery' && q !== 'low';
    allowCloseSprays = q !== 'battery';
  }

  function dispose() {
    for (const g of groups) {
      if (g.mesh) {
        groupRoot.remove(g.mesh);
        g.mesh.dispose();
        g.mesh = null;
      }
      if (g.spray) {
        groupRoot.remove(g.spray);
        g.spray.dispose();
        g.spray = null;
      }
    }
    for (const row of shapes) {
      for (const geo of row) geo.dispose();
    }
    for (const geo of shoots) geo.dispose();
    container.remove(groupRoot);
    // Do NOT dispose singleton plantMaterial so Trail reload works cleanly.
  }

  return { update, setQuality, dispose };
}

export function hillsideBrush(
  container: T.Group,
  bundle: SharedDishBundleData,
  terrain: RealHeightmapTerrain,
  quality: GraphicsQuality,
  colliders?: CollisionWorld
) {
  featherShadow(plantMaterial);

  const rng = new SeededRandom(483);
  const size = Math.round(bundle.manifest.worldSizeM);
  const half = size / 2;
  const mask = new Uint8Array(size * size);
  const height = (x: number, z: number) => terrain.meshHeight(x, z);

  // Build 1 m road exclusion mask directly from real Trail samples (loop centerline ±4 m).
  const samples = terrain.samples;
  for (let i = 0; i < samples.length; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % samples.length];
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.ceil(segLen));
    for (let s = 0; s <= steps; s++) {
      const f = s / steps;
      const wx = a.x + (b.x - a.x) * f;
      const wz = a.z + (b.z - a.z) * f;
      const u = Math.floor(wx + half);
      const v = Math.floor(wz + half);
      const x0 = Math.max(0, u - 4);
      const x1 = Math.min(size, u + 5);
      for (let j = Math.max(0, v - 4); j <= Math.min(size - 1, v + 4); j++) {
        if (x0 < x1) mask.fill(1, j * size + x0, j * size + x1);
      }
    }
  }

  // Locate Dish compound center from manifest so brush never grows inside the radio telescope fence.
  const dishInst = bundle.instances.find((inst) => bundle.manifest.assetTypes[inst.typeId] === 'landmark_stanford_dish');
  const dishX = dishInst ? dishInst.east : 10;
  const dishZ = dishInst ? -dishInst.north : 140;

  const shrubs: PlantSite[] = [];
  const trees: PlantSite[] = [];

  function plant(x: number, z: number, scale: number, force = false) {
    if (Math.abs(x) >= half - 6 || Math.abs(z) >= half - 6) return;
    const u = Math.floor(x + half);
    const v = Math.floor(z + half);
    if (mask[v * size + u] || Math.hypot(x - dishX, z - dishZ) < 29) return;
    if (terrain.distanceToPaving(x, z) < 2.2) return;
    if (!force && Math.sin(x * 0.017 + z * 0.011) * Math.cos(z * 0.019 - x * 0.013) <= 0.32) return;
    const y = height(x, z);
    const yaw = rng.range(0, Math.PI * 2);
    const variant = Math.floor(Math.abs(x * 17 + z * 13)) % 4;
    shrubs.push({ x, y: y - 0.075, z, scale, yaw, tone: rng.range(0.62, 0.96), variant });
  }

  function patch(x: number, z: number, force = false) {
    if (!force && Math.sin(x * 0.017 + z * 0.011) * Math.cos(z * 0.019 - x * 0.013) <= 0.32) return;
    const n = rng.int(4, 13);
    const spread = rng.range(3, 14);
    for (let i = 0; i < n; i++) {
      const angle = rng.range(0, Math.PI * 2);
      const r = rng.next() * spread;
      plant(x + r * Math.cos(angle), z + r * Math.sin(angle), rng.range(0.38, 1.04), force);
    }
  }

  for (const inst of bundle.instances) {
    const typeName = bundle.manifest.assetTypes[inst.typeId];
    const oak = /^oak_(live|blue)_(\d+)$/.exec(typeName);
    if (oak) {
      const x = inst.east;
      const z = -inst.north;
      const variant = oak[1] === 'live' ? Number(oak[2]) % 4 : 4 + (Number(oak[2]) % 3);
      const tone = 0.78 + 0.14 * Math.sin(x * 0.13 + z * 0.31);
      trees.push({ x, y: height(x, z), z, scale: inst.scale, yaw: -inst.yawRad, tone, variant });
    }
    if (/^(coyote_brush|shrub_)/.test(typeName)) {
      patch(inst.east, -inst.north, true);
    }
  }

  // Clear grass/poppies under oak root flares (1=bare leaf litter, 2=organic drip-line thinning) and bake 1024x1024 litter map.
  const canopyN = 1024;
  const canopyBytes = new Uint8Array(canopyN * canopyN * 4);
  const cellM = size / canopyN;
  for (const t of trees) {
    const clearR = Math.max(2.6, t.scale * 2.8);
    const thinR = Math.max(clearR + 1.5, t.scale * 4.6);
    const u0 = Math.max(0, Math.floor(t.x + half - thinR));
    const u1 = Math.min(size - 1, Math.ceil(t.x + half + thinR));
    const v0 = Math.max(0, Math.floor(t.z + half - thinR));
    const v1 = Math.min(size - 1, Math.ceil(t.z + half + thinR));
    const clearR2 = clearR * clearR;
    const thinR2 = thinR * thinR;
    for (let vv = v0; vv <= v1; vv++) {
      const dz = vv - (t.z + half);
      for (let uu = u0; uu <= u1; uu++) {
        const dx = uu - (t.x + half);
        const d2 = dx * dx + dz * dz;
        const idx = vv * size + uu;
        if (d2 <= clearR2) mask[idx] = 1;
        else if (d2 <= thinR2 && mask[idx] === 0) mask[idx] = 2;
      }
    }
    const litR = Math.max(4.4, t.scale * 5.2);
    const cu = (t.x + half) / cellM;
    const cv = (t.z + half) / cellM;
    const cr = litR / cellM;
    const x0 = Math.max(0, Math.floor(cu - cr));
    const x1 = Math.min(canopyN - 1, Math.ceil(cu + cr));
    const y0 = Math.max(0, Math.floor(cv - cr));
    const y1 = Math.min(canopyN - 1, Math.ceil(cv + cr));
    for (let iy = y0; iy <= y1; iy++) {
      const wy = (iy + 0.5) * cellM - half;
      for (let ix = x0; ix <= x1; ix++) {
        const wx = (ix + 0.5) * cellM - half;
        const d = Math.hypot(wx - t.x, wy - t.z) / litR;
        if (d >= 1) continue;
        // Full-strength dark leaf litter across inner 55% of canopy ring, feathering softly to drip-line
        const falloff = d < 0.52 ? 1.0 : 1.0 - ((d - 0.52) / 0.48) ** 2;
        const w = Math.round(Math.max(0, Math.min(1, falloff)) * 255);
        const o = (iy * canopyN + ix) * 4;
        if (w > canopyBytes[o]) {
          canopyBytes[o] = w;
          canopyBytes[o + 1] = w;
          canopyBytes[o + 2] = w;
          canopyBytes[o + 3] = 255;
        }
      }
    }
  }
  const oakCanopyTex = new T.DataTexture(canopyBytes, canopyN, canopyN, T.RGBAFormat);
  oakCanopyTex.minFilter = T.LinearFilter;
  oakCanopyTex.magFilter = T.LinearFilter;
  oakCanopyTex.wrapS = T.ClampToEdgeWrapping;
  oakCanopyTex.wrapT = T.ClampToEdgeWrapping;
  oakCanopyTex.needsUpdate = true;

  for (let i = 0; i < 1400; i++) patch(rng.range(-half, half), rng.range(-half, half));

  // Add bands of brush following both shoulders, then scatter smaller plants in natural thickets.
  for (let i = 0; i < samples.length; i += 2) {
    const s = samples[i];
    const sideX = s.tz;
    const sideZ = -s.tx;
    for (const side of [-1, 1]) {
      const distance = side * rng.range(6, 58);
      patch(s.x + sideX * distance, s.z + sideZ * distance, true);
    }
  }
  for (let i = 0; i < 3200; i++) {
    plant(rng.range(-half, half), rng.range(-half, half), rng.range(0.47, 1.14));
  }

  if (colliders) {
    for (const s of shrubs) {
      if (s.scale >= 0.88 && terrain.distanceToPaving(s.x, s.z) > 3.2) {
        colliders.addCircle(s.x, s.z, 0.42 * s.scale);
      }
    }
  }

  const sources: T.Vector3[] = [];
  const treeGrove = grove(container, trees, true, quality, sources);
  const shrubGrove = grove(container, shrubs, false, quality);

  return {
    mask,
    oakCanopyTex,
    sources,
    oakSites: trees,
    shrubSites: shrubs,
    trees: treeGrove.update,
    shrubs: shrubGrove.update,
    setQuality(q: GraphicsQuality) {
      treeGrove.setQuality(q);
      shrubGrove.setQuality(q);
    },
    dispose() {
      oakCanopyTex.dispose();
      treeGrove.dispose();
      shrubGrove.dispose();
    },
  };
}

/**
 * Generates the exact same flagship 4-LOD procedural Coast Live Oaks, Blue Oaks,
 * and Coyote Brush thickets for every non-Dish Bay Area Trail, with solid trunk & shrub collisions.
 */
export function buildTrailProceduralBrush(
  container: T.Group,
  terrain: TrailTerrain,
  colliders: CollisionWorld,
  quality: GraphicsQuality
) {
  featherShadow(plantMaterial);
  const trail = terrain.trail;
  const cfg = trail.biome.foliage;
  const rng = new SeededRandom(trail.seed ^ 0x2f6e2b);
  const half = terrain.worldHalfSize - 10;
  const trailHalfW = trail.biome.trailWidth * 0.5;
  const trees: PlantSite[] = [];
  const shrubs: PlantSite[] = [];

  const nearLandmark = (x: number, z: number, pad: number) => {
    for (const lm of terrain.landmarks) {
      const r = (lm.def.kind === 'dish' ? 24 : lm.def.kind === 'barn' ? 14 : 9.5) + pad;
      if (Math.hypot(x - lm.propPos.x, z - lm.propPos.z) < r) return true;
      if (Math.hypot(x - lm.teleportPos.x, z - lm.teleportPos.z) < 5.5 + pad) return true;
    }
    return false;
  };
  const slopeAt = (x: number, z: number) => {
    const e = 1.4;
    const gx = (terrain.getHeight(x + e, z) - terrain.getHeight(x - e, z)) / (2 * e);
    const gz = (terrain.getHeight(x, z + e) - terrain.getHeight(x, z - e)) / (2 * e);
    return Math.hypot(gx, gz);
  };

  const placeOaks = (count: number, blue: boolean) => {
    let placed = 0;
    for (let i = 0; i < count * 12 && placed < count; i++) {
      const x = rng.range(-half, half);
      const z = rng.range(-half, half);
      if (terrain.isInsideWater(x, z, 2.2) || nearLandmark(x, z, 2.5)) continue;
      if (terrain.queryTrail(x, z).dist < trailHalfW + 3.4) continue;
      if (slopeAt(x, z) > 0.78) continue;
      const g = Math.sin(x * 0.021 + z * 0.015) * Math.cos(z * 0.018 - x * 0.012);
      if (g < -0.15) continue;
      const scale = rng.range(blue ? 0.85 : 0.9, blue ? 1.38 : 1.48);
      const variant = blue ? 4 + rng.int(0, 2) : rng.int(0, 3);
      trees.push({ x, y: terrain.getHeight(x, z), z, scale, yaw: rng.range(0, Math.PI * 2), tone: rng.range(0.76, 1.02), variant });
      colliders.addCircle(x, z, 0.58 * scale);
      placed++;
    }
  };
  placeOaks(cfg.coastLiveOak, false);
  placeOaks(cfg.blueOak, true);

  let sPlaced = 0;
  for (let i = 0; i < cfg.chaparral * 10 && sPlaced < cfg.chaparral; i++) {
    const x = rng.range(-half, half);
    const z = rng.range(-half, half);
    if (terrain.isInsideWater(x, z, 1.5) || nearLandmark(x, z, 1.2)) continue;
    const dist = terrain.queryTrail(x, z).dist;
    if (dist < trailHalfW + 2.1) continue;
    if (slopeAt(x, z) > 0.88) continue;
    const scale = rng.range(0.55, 1.18);
    shrubs.push({
      x,
      y: terrain.getHeight(x, z) - 0.07,
      z,
      scale,
      yaw: rng.range(0, Math.PI * 2),
      tone: rng.range(0.64, 0.98),
      variant: rng.int(0, 3),
    });
    if (scale >= 0.88 && dist > trailHalfW + 3.2) {
      colliders.addCircle(x, z, 0.42 * scale);
    }
    sPlaced++;
  }

  const sources: T.Vector3[] = [];
  const treeGrove = grove(container, trees, true, quality, sources);
  const shrubGrove = grove(container, shrubs, false, quality);

  return {
    sources,
    trees: treeGrove.update,
    shrubs: shrubGrove.update,
    setQuality(q: GraphicsQuality) {
      treeGrove.setQuality(q);
      shrubGrove.setQuality(q);
    },
    dispose() {
      treeGrove.dispose();
      shrubGrove.dispose();
    },
  };
}
