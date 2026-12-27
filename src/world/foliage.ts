import * as THREE from 'three';
import { TrailTerrain } from './terrain';
import { Noise2D, SeededRandom } from '../utils/prng';

/**
 * Merges an array of non-indexed or indexed BufferGeometries (with position, normal, color)
 * into a single BufferGeometry for fast InstancedMesh rendering.
 */
function mergeGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = geos.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g.clone();
    if (!ni.attributes.normal) ni.computeVertexNormals();
    return ni;
  });

  let totalVerts = 0;
  for (const g of nonIndexed) totalVerts += g.attributes.position.count;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);

  let offset = 0;
  for (const g of nonIndexed) {
    const pos = g.attributes.position as THREE.BufferAttribute;
    const norm = g.attributes.normal as THREE.BufferAttribute;
    const col = g.attributes.color as THREE.BufferAttribute | undefined;
    const count = pos.count;

    for (let i = 0; i < count; i++) {
      const idx = (offset + i) * 3;
      positions[idx] = pos.getX(i);
      positions[idx + 1] = pos.getY(i);
      positions[idx + 2] = pos.getZ(i);

      normals[idx] = norm.getX(i);
      normals[idx + 1] = norm.getY(i);
      normals[idx + 2] = norm.getZ(i);

      if (col) {
        colors[idx] = col.getX(i);
        colors[idx + 1] = col.getY(i);
        colors[idx + 2] = col.getZ(i);
      } else {
        colors[idx] = 1;
        colors[idx + 1] = 1;
        colors[idx + 2] = 1;
      }
    }
    offset += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return merged;
}

function paintGeometry(geo: THREE.BufferGeometry, colorHex: number): THREE.BufferGeometry {
  const col = new THREE.Color(colorHex);
  const count = geo.attributes.position.count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = col.r;
    arr[i * 3 + 1] = col.g;
    arr[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/** Procedural low-poly California Coast Live Oak (gnarled trunk + multi-lobed spreading crown) */
function createCoastLiveOakGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Main trunk
  const trunk = new THREE.CylinderGeometry(0.28, 0.52, 2.7, 6);
  trunk.translate(0, 1.35, 0);
  paintGeometry(trunk, 0x5c4330);
  parts.push(trunk);

  // Two angled boughs
  const bough1 = new THREE.CylinderGeometry(0.14, 0.25, 2.2, 5);
  bough1.rotateZ(0.45);
  bough1.translate(-0.65, 2.8, 0.2);
  paintGeometry(bough1, 0x5a412e);
  parts.push(bough1);

  const bough2 = new THREE.CylinderGeometry(0.14, 0.24, 2.0, 5);
  bough2.rotateZ(-0.42);
  bough2.rotateY(0.8);
  bough2.translate(0.6, 2.7, -0.25);
  paintGeometry(bough2, 0x5a412e);
  parts.push(bough2);

  // Spreading multi-lobed evergreen canopy (white-tinted so instanceColor tints cleanly!)
  const lobes: [number, number, number, number, number, number][] = [
    [0, 4.4, 0, 2.5, 1.7, 0xd8e2cf],
    [-1.65, 3.8, 0.65, 1.85, 1.35, 0xc4d4b8],
    [1.6, 3.9, -0.55, 1.9, 1.4, 0xcad9bf],
    [0.25, 3.7, 1.45, 1.65, 1.2, 0xbfd0b2],
    [-0.45, 3.8, -1.45, 1.7, 1.25, 0xd0ddc6],
  ];

  for (const [x, y, z, rx, ry, tint] of lobes) {
    const puff = new THREE.DodecahedronGeometry(1, 1);
    puff.scale(rx, ry, rx * 0.94);
    puff.translate(x, y, z);
    paintGeometry(puff, tint);
    parts.push(puff);
  }

  return mergeGeometries(parts);
}

/** Procedural California Blue Oak (taller, airier olive-sage canopy) */
function createBlueOakGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const trunk = new THREE.CylinderGeometry(0.22, 0.42, 3.4, 6);
  trunk.translate(0, 1.7, 0);
  paintGeometry(trunk, 0x736355);
  parts.push(trunk);

  const puffs: [number, number, number, number, number, number][] = [
    [0, 5.2, 0, 2.1, 1.65, 0xdbe5d2],
    [-1.25, 4.4, 0.4, 1.5, 1.25, 0xc7d6bc],
    [1.25, 4.5, -0.35, 1.55, 1.25, 0xcfdcc5],
    [0.1, 4.3, -1.15, 1.4, 1.15, 0xc2d1b7],
  ];
  for (const [x, y, z, rx, ry, tint] of puffs) {
    const puff = new THREE.IcosahedronGeometry(1, 0);
    puff.scale(rx, ry, rx);
    puff.translate(x, y, z);
    paintGeometry(puff, tint);
    parts.push(puff);
  }

  return mergeGeometries(parts);
}

/** Procedural Coast Redwood / Douglas Fir (tall reddish trunk + tiered conical boughs) */
function createRedwoodGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const trunk = new THREE.CylinderGeometry(0.22, 0.72, 11.5, 7);
  trunk.translate(0, 5.75, 0);
  paintGeometry(trunk, 0x6b3a29);
  parts.push(trunk);

  const tiers: [number, number, number, number][] = [
    [4.4, 3.1, 3.6, 0x2a4f2d],
    [6.6, 2.7, 3.4, 0x305a33],
    [8.7, 2.3, 3.2, 0x366539],
    [10.7, 1.85, 3.0, 0x3c703f],
    [12.5, 1.35, 2.7, 0x457c47],
    [14.0, 0.85, 2.3, 0x4d864e],
  ];

  for (const [y, r, h, col] of tiers) {
    const cone = new THREE.ConeGeometry(r, h, 7);
    cone.translate(0, y, 0);
    paintGeometry(cone, col);
    parts.push(cone);
  }

  return mergeGeometries(parts);
}

/** Procedural Chaparral / Coyote Brush shrub */
function createChaparralGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const tufts: [number, number, number, number, number, number][] = [
    [0, 0.65, 0, 1.05, 0.75, 0x5c7243],
    [0.65, 0.5, 0.35, 0.72, 0.55, 0x6b804e],
    [-0.6, 0.52, -0.3, 0.78, 0.58, 0x52673c],
    [-0.2, 0.48, 0.55, 0.65, 0.5, 0x647849],
  ];
  for (const [x, y, z, rx, ry, col] of tufts) {
    const g = new THREE.DodecahedronGeometry(1, 0);
    g.scale(rx, ry, rx * 0.92);
    g.translate(x, y, z);
    paintGeometry(g, col);
    parts.push(g);
  }
  return mergeGeometries(parts);
}

/** Procedural Golden California Grass Cluster (simple crossed blades, fast to instance) */
function createGrassTuftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const bladeCount = 5;
  for (let i = 0; i < bladeCount; i++) {
    const angle = (i / bladeCount) * Math.PI * 2 + 0.25;
    const h = 0.55 + (i % 3) * 0.16;
    const blade = new THREE.ConeGeometry(0.085, h, 3);
    blade.translate(0, h * 0.5, 0);
    blade.rotateZ(0.18 + (i % 2) * 0.12);
    blade.rotateY(angle);
    blade.translate(Math.cos(angle) * 0.16, 0, Math.sin(angle) * 0.16);
    paintGeometry(blade, 0xffffff);
    parts.push(blade);
  }
  return mergeGeometries(parts);
}

/** Procedural Wildflower Cluster (California Poppies & Lupines) */
function createWildflowerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const stems: [number, number, number][] = [
    [0, 0.34, 0],
    [0.2, 0.28, 0.14],
    [-0.18, 0.3, -0.12],
    [0.06, 0.26, -0.2],
  ];
  for (const [x, h, z] of stems) {
    const stem = new THREE.CylinderGeometry(0.02, 0.025, h, 4);
    stem.translate(x, h * 0.5, z);
    paintGeometry(stem, 0x4c7838);
    parts.push(stem);

    const bloom = new THREE.OctahedronGeometry(0.11, 0);
    bloom.scale(1.1, 0.75, 1.1);
    bloom.translate(x, h + 0.04, z);
    paintGeometry(bloom, 0xffffff);
    parts.push(bloom);
  }
  return mergeGeometries(parts);
}

/** Procedural faceted foothill boulder */
function createBoulderGeometry(): THREE.BufferGeometry {
  const geo = new THREE.DodecahedronGeometry(1, 0);
  geo.scale(1.25, 0.78, 1.05);
  geo.translate(0, 0.42, 0);
  paintGeometry(geo, 0xffffff);
  return geo;
}

export interface FoliageSystem {
  group: THREE.Group;
  update(elapsedSeconds: number): void;
  dispose(): void;
}

export function buildProceduralFoliage(terrain: TrailTerrain): FoliageSystem {
  const group = new THREE.Group();
  group.name = 'FoliageGroup';

  const trail = terrain.trail;
  const cfg = trail.biome.foliage;
  const rng = new SeededRandom(trail.seed + 7777);
  const groveNoise = new Noise2D(trail.seed + 3333);

  const halfWorld = terrain.worldHalfSize - 10;
  const trailHalfW = trail.biome.trailWidth * 0.5;
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  const meshes: THREE.InstancedMesh[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const isNearLandmark = (x: number, z: number, pad: number): boolean => {
    for (const lm of terrain.landmarks) {
      const clearR = lm.def.kind === 'dish' ? 24 : lm.def.kind === 'barn' ? 14 : 9;
      const dx1 = x - lm.propPos.x;
      const dz1 = z - lm.propPos.z;
      if (dx1 * dx1 + dz1 * dz1 < (clearR + pad) * (clearR + pad)) return true;
      const dx2 = x - lm.teleportPos.x;
      const dz2 = z - lm.teleportPos.z;
      if (dx2 * dx2 + dz2 * dz2 < (5.5 + pad) * (5.5 + pad)) return true;
    }
    return false;
  };

  // Shared standard material for flat-shaded stylized low-poly foliage
  const foliageMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.0,
    flatShading: true,
  });
  materials.push(foliageMat);

  // Subtle wind-swaying grass material via onBeforeCompile or clean uniform
  const grassUniforms = { uTime: { value: 0 } };
  const grassMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.95,
    metalness: 0.0,
    flatShading: true,
  });
  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = grassUniforms.uTime;
    shader.vertexShader = `uniform float uTime;\n` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      float sway = sin(uTime * 1.9 + instanceMatrix[3][0] * 0.25 + instanceMatrix[3][2] * 0.22) * 0.11;
      transformed.x += sway * max(0.0, transformed.y);
      `
    );
  };
  materials.push(grassMat);

  const scatter = (
    count: number,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    opts: {
      trailClearance: number;
      landmarkPad: number;
      scaleMin: number;
      scaleMax: number;
      groveThreshold?: number;
      maxSlope?: number;
      castShadow?: boolean;
      colorFn: () => THREE.Color;
      sinkY?: number;
    }
  ) => {
    if (count <= 0) {
      geo.dispose();
      return;
    }
    geometries.push(geo);
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.castShadow = Boolean(opts.castShadow);
    mesh.receiveShadow = true;

    let placed = 0;
    let attempts = 0;
    const maxAttempts = count * 12;

    while (placed < count && attempts < maxAttempts) {
      attempts++;
      const x = rng.range(-halfWorld, halfWorld);
      const z = rng.range(-halfWorld, halfWorld);

      if (opts.groveThreshold !== undefined) {
        const g = groveNoise.fbm(x * 0.016, z * 0.016, 2);
        if (g < opts.groveThreshold) continue;
      }

      if (terrain.isInsideWater(x, z, opts.trailClearance * 0.5)) continue;
      if (isNearLandmark(x, z, opts.landmarkPad)) continue;

      const q = terrain.queryTrail(x, z);
      if (q.dist < trailHalfW + opts.trailClearance) continue;

      if (opts.maxSlope !== undefined) {
        const n = terrain.getNormal(x, z);
        if (n.y < opts.maxSlope) continue;
      }

      const y = terrain.getHeight(x, z) - (opts.sinkY ?? 0.15);
      const s = rng.range(opts.scaleMin, opts.scaleMax);
      const sy = s * rng.range(0.86, 1.18);

      dummy.position.set(x, y, z);
      dummy.rotation.set(
        rng.range(-0.07, 0.07),
        rng.range(0, Math.PI * 2),
        rng.range(-0.07, 0.07)
      );
      dummy.scale.set(s, sy, s);
      dummy.updateMatrix();
      mesh.setMatrixAt(placed, dummy.matrix);
      mesh.setColorAt(placed, opts.colorFn());
      placed++;
    }

    mesh.count = placed;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    meshes.push(mesh);
    group.add(mesh);
  };

  const oakA = new THREE.Color(cfg.oakLeafColorA);
  const oakB = new THREE.Color(cfg.oakLeafColorB);
  const grassA = new THREE.Color(cfg.grassColorA);
  const grassB = new THREE.Color(cfg.grassColorB);
  const rockBase = new THREE.Color(trail.biome.rockColor);
  const flowerPalette = [
    new THREE.Color(0xf28518), // California Poppy orange
    new THREE.Color(0xf7a41d), // Golden Poppy
    new THREE.Color(0x6e5ad6), // California Lupine purple
    new THREE.Color(0xe8cd35), // Goldfields yellow
    new THREE.Color(0xe86fa2), // Checkerbloom pink
  ];

  // 1. Coast Live Oaks
  scatter(cfg.coastLiveOak, createCoastLiveOakGeometry(), foliageMat, {
    trailClearance: 3.4,
    landmarkPad: 2.5,
    scaleMin: 0.85,
    scaleMax: 1.55,
    groveThreshold: -0.08,
    maxSlope: 0.78,
    castShadow: true,
    sinkY: 0.25,
    colorFn: () => color.copy(oakA).lerp(oakB, rng.next()).offsetHSL(0, 0, rng.range(-0.04, 0.05)),
  });

  // 2. Blue Oaks / Valley Oaks
  scatter(cfg.blueOak, createBlueOakGeometry(), foliageMat, {
    trailClearance: 3.2,
    landmarkPad: 2.2,
    scaleMin: 0.85,
    scaleMax: 1.45,
    groveThreshold: -0.18,
    maxSlope: 0.8,
    castShadow: true,
    sinkY: 0.22,
    colorFn: () =>
      color.copy(oakB).lerp(new THREE.Color(0x6d8458), 0.35).offsetHSL(0, 0, rng.range(-0.05, 0.05)),
  });

  // 3. Coast Redwoods
  scatter(cfg.redwood, createRedwoodGeometry(), foliageMat, {
    trailClearance: 3.3,
    landmarkPad: 3.0,
    scaleMin: 0.9,
    scaleMax: 1.75,
    groveThreshold: trail.biome.id === 'redwood-canyon' ? -0.45 : 0.08,
    maxSlope: 0.72,
    castShadow: true,
    sinkY: 0.35,
    colorFn: () => color.setRGB(rng.range(0.88, 1.05), rng.range(0.9, 1.06), rng.range(0.88, 1.03)),
  });

  // 4. Chaparral & Coyote Brush
  scatter(cfg.chaparral, createChaparralGeometry(), foliageMat, {
    trailClearance: 1.5,
    landmarkPad: 1.0,
    scaleMin: 0.65,
    scaleMax: 1.45,
    groveThreshold: -0.25,
    castShadow: false,
    sinkY: 0.14,
    colorFn: () => color.setRGB(rng.range(0.84, 1.08), rng.range(0.86, 1.1), rng.range(0.82, 1.04)),
  });

  // 5. California Golden Grass Tufts
  scatter(cfg.grass, createGrassTuftGeometry(), grassMat, {
    trailClearance: 0.45,
    landmarkPad: 0.2,
    scaleMin: 0.75,
    scaleMax: 1.55,
    castShadow: false,
    sinkY: 0.06,
    colorFn: () => color.copy(grassA).lerp(grassB, rng.next()).offsetHSL(0, 0, rng.range(-0.05, 0.05)),
  });

  // 6. Wildflowers (Poppies & Lupines)
  scatter(cfg.wildflowers, createWildflowerGeometry(), grassMat, {
    trailClearance: 0.55,
    landmarkPad: 0.2,
    scaleMin: 0.85,
    scaleMax: 1.45,
    castShadow: false,
    sinkY: 0.04,
    colorFn: () => color.copy(rng.pick(flowerPalette)),
  });

  // 7. Boulders / Franciscan & Serpentine Outcrops
  scatter(cfg.boulders, createBoulderGeometry(), foliageMat, {
    trailClearance: 2.0,
    landmarkPad: 1.5,
    scaleMin: 0.7,
    scaleMax: 2.4,
    castShadow: true,
    sinkY: 0.3,
    colorFn: () => color.copy(rockBase).offsetHSL(0, 0, rng.range(-0.07, 0.08)),
  });

  return {
    group,
    update(elapsedSeconds: number) {
      grassUniforms.uTime.value = elapsedSeconds;
    },
    dispose() {
      for (const m of meshes) m.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
