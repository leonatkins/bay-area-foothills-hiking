import * as THREE from 'three';
import { GraphicsQuality } from '../types';
import { TrailTerrain } from './terrain';
import { CollisionWorld } from './colliders';
import { Noise2D, SeededRandom } from '../utils/prng';
import { materialLibrary } from './materialLibrary';
import { featherShadow } from './vision';

function mergeGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = geos.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g.clone();
    if (!ni.attributes.normal) ni.computeVertexNormals();
    if (!ni.attributes.uv) {
      const count = ni.attributes.position.count;
      ni.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    return ni;
  });

  let totalVerts = 0;
  for (const g of nonIndexed) totalVerts += g.attributes.position.count;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let offset = 0;
  for (const g of nonIndexed) {
    const pos = g.attributes.position as THREE.BufferAttribute;
    const norm = g.attributes.normal as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    const count = pos.count;

    for (let i = 0; i < count; i++) {
      const idx = (offset + i) * 3;
      const uvIdx = (offset + i) * 2;
      positions[idx] = pos.getX(i);
      positions[idx + 1] = pos.getY(i);
      positions[idx + 2] = pos.getZ(i);

      normals[idx] = norm.getX(i);
      normals[idx + 1] = norm.getY(i);
      normals[idx + 2] = norm.getZ(i);

      uvs[uvIdx] = uv.getX(i);
      uvs[uvIdx + 1] = uv.getY(i);
    }
    offset += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return merged;
}

/**
 * Creates a spherical crown made of intersecting botanical leaf-cluster cards
 * so light genuinely filters through individual serrated Coast Live Oak leaves!
 */
function createOakBotanicalParts(tallBlueOak = false): {
  trunk: THREE.BufferGeometry;
  leaves: THREE.BufferGeometry;
} {
  const trunks: THREE.BufferGeometry[] = [];
  const trunkH = tallBlueOak ? 3.5 : 2.7;

  // Root flare + gnarled main trunk + 4 spreading primary boughs
  const main = new THREE.CylinderGeometry(tallBlueOak ? 0.24 : 0.3, tallBlueOak ? 0.48 : 0.62, trunkH, 9);
  main.translate(0, trunkH * 0.5, 0);
  trunks.push(main);

  const boughs: [number, number, number, number, number, number][] = [
    [-0.75, trunkH + 0.6, 0.25, 0.22, 0.56, 0.2],
    [0.72, trunkH + 0.55, -0.25, 0.22, -0.52, -0.15],
    [0.15, trunkH + 0.7, 0.72, 0.18, 0.12, 0.55],
    [-0.2, trunkH + 0.65, -0.7, 0.18, -0.15, -0.52],
  ];
  for (const [bx, by, bz, r, rz, rx] of boughs) {
    const limb = new THREE.CylinderGeometry(r * 0.45, r, 2.5, 7);
    limb.rotateZ(rz);
    limb.rotateX(rx);
    limb.translate(bx, by, bz);
    trunks.push(limb);
  }

  // Layered botanical leaf cards clustered around all boughs (18 intersecting foliage sprays!)
  const cards: THREE.BufferGeometry[] = [];
  const baseY = tallBlueOak ? 4.9 : 4.2;
  const clusterCenters: [number, number, number, number][] = [
    [0, baseY + 0.8, 0, 3.1],
    [-1.7, baseY + 0.1, 0.6, 2.7],
    [1.65, baseY + 0.2, -0.55, 2.7],
    [0.3, baseY, 1.55, 2.5],
    [-0.45, baseY + 0.05, -1.5, 2.6],
    [1.1, baseY + 0.9, 0.8, 2.3],
    [-1.15, baseY + 0.85, -0.75, 2.35],
    [0.0, baseY - 0.5, 0.0, 2.6],
  ];

  for (let cIdx = 0; cIdx < clusterCenters.length; cIdx++) {
    const [cx, cy, cz, size] = clusterCenters[cIdx];
    // 3 crossed leaf-cluster planes per crown lobe for full 360-degree volumetric depth
    for (let k = 0; k < 3; k++) {
      const plane = new THREE.PlaneGeometry(size, size);
      plane.rotateX((k === 2 ? 0.68 : 0.22) * (k % 2 === 0 ? 1 : -1));
      plane.rotateY((k / 3) * Math.PI + cIdx * 0.7);
      plane.translate(cx, cy, cz);
      cards.push(plane);
    }
  }

  return { trunk: mergeGeometries(trunks), leaves: mergeGeometries(cards) };
}

/** Coast Redwood: furrowed reddish trunk + organic asymmetric drooping needle-spray boughs */
function createRedwoodBotanicalParts(): {
  trunk: THREE.BufferGeometry;
  fronds: THREE.BufferGeometry;
} {
  const trunk = new THREE.CylinderGeometry(0.18, 0.84, 16.0, 11);
  trunk.translate(0, 8.0, 0);

  const fronds: THREE.BufferGeometry[] = [];
  const rng = new SeededRandom(9191);
  // 28 organic staggered boughs climbing the upper 2/3 of the redwood trunk (no symmetric star rings!)
  for (let i = 0; i < 34; i++) {
    const frac = i / 33;
    const y = 3.6 + frac * 12.2 + rng.range(-0.35, 0.35);
    const radius = (1 - frac * 0.7) * rng.range(2.9, 4.4);
    const a = i * 2.39996 + rng.range(-0.35, 0.35); // Golden-angle phyllotaxis spiral!
    const card = new THREE.PlaneGeometry(radius * 1.15, radius * 1.38);
    card.translate(0, radius * 0.52, 0);
    card.rotateX(rng.range(0.95, 1.48));
    card.rotateZ(rng.range(-0.22, 0.22));
    card.rotateY(a);
    card.translate(0, y, 0);
    fronds.push(card);
  }

  return { trunk, fronds: mergeGeometries(fronds) };
}

/** Multi-card botanical plant clump (used for Chaparral, Grass Blades, Sword Ferns, Poppies, Lupines) */
function createCrossedPlantGeometry(w: number, h: number, cardCount = 3, arch = 0): THREE.BufferGeometry {
  const planes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < cardCount; i++) {
    const p = new THREE.PlaneGeometry(w, h, 1, 2);
    if (arch !== 0) {
      const pos = p.attributes.position as THREE.BufferAttribute;
      for (let v = 0; v < pos.count; v++) {
        const py = pos.getY(v) + h * 0.5;
        const frac = py / h;
        pos.setZ(v, frac * frac * arch);
      }
      p.computeVertexNormals();
    }
    p.translate(0, h * 0.5, 0);
    p.rotateY((i / cardCount) * Math.PI);
    planes.push(p);
  }
  return mergeGeometries(planes);
}

/** Sword Fern rosette of 6 arching pinnate fronds */
function createSwordFernRosette(): THREE.BufferGeometry {
  const fronds: THREE.BufferGeometry[] = [];
  const count = 6;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + 0.2;
    const p = new THREE.PlaneGeometry(0.72, 1.35, 1, 4);
    const pos = p.attributes.position as THREE.BufferAttribute;
    for (let v = 0; v < pos.count; v++) {
      const py = pos.getY(v) + 0.675;
      const f = py / 1.35;
      // Graceful outward arch
      pos.setZ(v, Math.sin(f * Math.PI * 0.72) * 0.62);
      pos.setY(v, Math.sin(f * Math.PI * 0.55) * 0.88);
    }
    p.computeVertexNormals();
    p.rotateY(a);
    fronds.push(p);
  }
  return mergeGeometries(fronds);
}

function createBoulderGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const lump = 1 + 0.14 * Math.sin(x * 3.1 + y * 2.4) * Math.cos(z * 2.9);
    pos.setXYZ(i, x * 1.25 * lump, y * 0.74 * lump + 0.36, z * 1.08 * lump);
  }
  geo.computeVertexNormals();
  return geo;
}

export interface FoliageSystem {
  group: THREE.Group;
  update(elapsedSeconds: number, windMph: number): void;
  setQuality(quality: GraphicsQuality): void;
  dispose(): void;
}

export function buildProceduralFoliage(
  terrain: TrailTerrain,
  quality: GraphicsQuality,
  colliders?: CollisionWorld,
  opts?: { skipOaksAndGrass?: boolean }
): FoliageSystem {
  const skipOaksAndGrass = Boolean(opts?.skipOaksAndGrass);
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
  const scalableMeshes: { mesh: THREE.InstancedMesh; fullCount: number }[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const isNearLandmark = (x: number, z: number, pad: number): boolean => {
    for (const lm of terrain.landmarks) {
      const clearR = lm.def.kind === 'dish' ? 24 : lm.def.kind === 'barn' ? 14 : 9.5;
      const dx1 = x - lm.propPos.x;
      const dz1 = z - lm.propPos.z;
      if (dx1 * dx1 + dz1 * dz1 < (clearR + pad) * (clearR + pad)) return true;
      const dx2 = x - lm.teleportPos.x;
      const dz2 = z - lm.teleportPos.z;
      if (dx2 * dx2 + dz2 * dz2 < (5.5 + pad) * (5.5 + pad)) return true;
    }
    return false;
  };

  // Shared wind uniforms for gentle organic sway on grass, ferns, shrubs, and flowers!
  const windUniforms = { uTime: { value: 0 }, uWind: { value: 1.0 } };

  const applyWindShader = (mat: THREE.MeshStandardMaterial, amplitude: number) => {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = windUniforms.uTime;
      shader.uniforms.uWind = windUniforms.uWind;
      shader.vertexShader = `uniform float uTime;\nuniform float uWind;\n` + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        float sway = sin(uTime * (1.75 + uWind * 0.35) + instanceMatrix[3][0] * 0.24 + instanceMatrix[3][2] * 0.21) * (${amplitude.toFixed(3)} * uWind);
        transformed.x += sway * max(0.0, transformed.y);
        `
      );
    };
  };

  // PBR Trunk & Boulder materials
  const oakBarkPBR = materialLibrary.getOakBark();
  const oakTrunkMat = new THREE.MeshStandardMaterial({
    map: oakBarkPBR.map,
    normalMap: oakBarkPBR.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: oakBarkPBR.roughnessMap,
    roughness: 0.92,
  });

  const redwoodBarkPBR = materialLibrary.getRedwoodBark();
  const redwoodTrunkMat = new THREE.MeshStandardMaterial({
    map: redwoodBarkPBR.map,
    normalMap: redwoodBarkPBR.normalMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughnessMap: redwoodBarkPBR.roughnessMap,
    roughness: 0.94,
  });

  const stonePBR = materialLibrary.getStone();
  const boulderMat = new THREE.MeshStandardMaterial({
    map: stonePBR.map,
    normalMap: stonePBR.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: stonePBR.roughnessMap,
    roughness: 0.92,
  });

  // Alpha-tested botanical leaf, needle, fern, grass, and flower materials!
  const oakLeafMat = new THREE.MeshStandardMaterial({
    map: materialLibrary.getOakLeafCluster(),
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.78,
    metalness: 0.0,
  });

  const redwoodFrondMat = new THREE.MeshStandardMaterial({
    map: materialLibrary.getRedwoodFrond(),
    alphaTest: 0.4,
    side: THREE.DoubleSide,
    roughness: 0.82,
  });

  const chaparralMat = new THREE.MeshStandardMaterial({
    map: materialLibrary.getChaparralSprig(),
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.86,
  });
  applyWindShader(chaparralMat, 0.04);

  const fernMat = new THREE.MeshStandardMaterial({
    map: materialLibrary.getSwordFern(),
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.76,
  });
  applyWindShader(fernMat, 0.06);

  const grassMat = new THREE.MeshStandardMaterial({
    map: materialLibrary.getGrassBlades(),
    alphaTest: 0.38,
    side: THREE.DoubleSide,
    roughness: 0.88,
  });
  applyWindShader(grassMat, 0.11);

  const poppyMat = new THREE.MeshStandardMaterial({
    map: materialLibrary.getWildflowerPoppy(),
    alphaTest: 0.4,
    side: THREE.DoubleSide,
    roughness: 0.78,
  });
  applyWindShader(poppyMat, 0.09);

  const lupineMat = new THREE.MeshStandardMaterial({
    map: materialLibrary.getWildflowerLupine(),
    alphaTest: 0.4,
    side: THREE.DoubleSide,
    roughness: 0.78,
  });
  applyWindShader(lupineMat, 0.08);

  materials.push(
    oakTrunkMat,
    redwoodTrunkMat,
    boulderMat,
    oakLeafMat,
    redwoodFrondMat,
    chaparralMat,
    fernMat,
    grassMat,
    poppyMat,
    lupineMat
  );

  const scatterTree = (
    count: number,
    trunkGeo: THREE.BufferGeometry,
    leafGeo: THREE.BufferGeometry,
    trunkMat: THREE.Material,
    leafMat: THREE.Material,
    opts: {
      trailClearance: number;
      landmarkPad: number;
      scaleMin: number;
      scaleMax: number;
      groveThreshold: number;
      maxSlope: number;
      sinkY: number;
      colliderRadius?: number;
      tintFn: () => THREE.Color;
    }
  ) => {
    if (count <= 0) {
      trunkGeo.dispose();
      leafGeo.dispose();
      return;
    }
    geometries.push(trunkGeo, leafGeo);
    const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    const leafMesh = new THREE.InstancedMesh(leafGeo, leafMat, count);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    leafMesh.castShadow = true;
    leafMesh.receiveShadow = true;

    let placed = 0;
    let attempts = 0;
    while (placed < count && attempts < count * 12) {
      attempts++;
      const x = rng.range(-halfWorld, halfWorld);
      const z = rng.range(-halfWorld, halfWorld);
      if (groveNoise.fbm(x * 0.016, z * 0.016, 2) < opts.groveThreshold) continue;
      if (terrain.isInsideWater(x, z, opts.trailClearance * 0.5)) continue;
      if (isNearLandmark(x, z, opts.landmarkPad)) continue;
      if (terrain.queryTrail(x, z).dist < trailHalfW + opts.trailClearance) continue;
      if (terrain.getNormal(x, z).y < opts.maxSlope) continue;

      const y = terrain.getHeight(x, z) - opts.sinkY;
      const s = rng.range(opts.scaleMin, opts.scaleMax);
      const sy = s * rng.range(0.88, 1.18);

      dummy.position.set(x, y, z);
      dummy.rotation.set(rng.range(-0.06, 0.06), rng.range(0, Math.PI * 2), rng.range(-0.06, 0.06));
      dummy.scale.set(s, sy, s);
      dummy.updateMatrix();

      trunkMesh.setMatrixAt(placed, dummy.matrix);
      leafMesh.setMatrixAt(placed, dummy.matrix);
      leafMesh.setColorAt(placed, opts.tintFn());
      if (colliders && opts.colliderRadius) {
        colliders.addCircle(x, z, opts.colliderRadius * s);
      }
      placed++;
    }

    trunkMesh.count = placed;
    leafMesh.count = placed;
    trunkMesh.instanceMatrix.needsUpdate = true;
    leafMesh.instanceMatrix.needsUpdate = true;
    if (leafMesh.instanceColor) leafMesh.instanceColor.needsUpdate = true;
    meshes.push(trunkMesh, leafMesh);
    group.add(trunkMesh, leafMesh);
  };

  const scatterPlant = (
    count: number,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    opts: {
      trailClearance: number;
      landmarkPad: number;
      scaleMin: number;
      scaleMax: number;
      groveThreshold?: number;
      castShadow?: boolean;
      scalable?: boolean;
      colliderRadius?: number;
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
    while (placed < count && attempts < count * 12) {
      attempts++;
      const x = rng.range(-halfWorld, halfWorld);
      const z = rng.range(-halfWorld, halfWorld);
      if (
        opts.groveThreshold !== undefined &&
        groveNoise.fbm(x * 0.016, z * 0.016, 2) < opts.groveThreshold
      ) {
        continue;
      }
      if (terrain.isInsideWater(x, z, opts.trailClearance * 0.5)) continue;
      if (isNearLandmark(x, z, opts.landmarkPad)) continue;
      if (terrain.queryTrail(x, z).dist < trailHalfW + opts.trailClearance) continue;

      const y = terrain.getHeight(x, z) - (opts.sinkY ?? 0.08);
      const s = rng.range(opts.scaleMin, opts.scaleMax);
      const sy = s * rng.range(0.85, 1.18);

      dummy.position.set(x, y, z);
      dummy.rotation.set(rng.range(-0.06, 0.06), rng.range(0, Math.PI * 2), rng.range(-0.06, 0.06));
      dummy.scale.set(s, sy, s);
      dummy.updateMatrix();
      mesh.setMatrixAt(placed, dummy.matrix);
      mesh.setColorAt(placed, opts.colorFn());
      if (colliders && opts.colliderRadius) {
        colliders.addCircle(x, z, opts.colliderRadius * s);
      }
      placed++;
    }

    mesh.count = placed;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    meshes.push(mesh);
    if (opts.scalable) scalableMeshes.push({ mesh, fullCount: placed });
    group.add(mesh);
  };

  const grassA = new THREE.Color(cfg.grassColorA);
  const grassB = new THREE.Color(cfg.grassColorB);
  const rockBase = new THREE.Color(trail.biome.rockColor);

  // 1. Coast Live Oaks (skipped when flagship 4-LOD buildTrailProceduralBrush is active)
  if (!skipOaksAndGrass) {
    const liveOak = createOakBotanicalParts(false);
    scatterTree(cfg.coastLiveOak, liveOak.trunk, liveOak.leaves, oakTrunkMat, oakLeafMat, {
      trailClearance: 3.4,
      landmarkPad: 2.5,
      scaleMin: 0.9,
      scaleMax: 1.55,
      groveThreshold: -0.08,
      maxSlope: 0.78,
      sinkY: 0.25,
      colliderRadius: 0.52,
      tintFn: () => color.setRGB(rng.range(0.84, 1.08), rng.range(0.88, 1.08), rng.range(0.82, 1.02)),
    });

    // 2. Blue Oaks (silver-sage tinted oak leaf clusters)
    const blueOak = createOakBotanicalParts(true);
    scatterTree(cfg.blueOak, blueOak.trunk, blueOak.leaves, oakTrunkMat, oakLeafMat, {
      trailClearance: 3.2,
      landmarkPad: 2.2,
      scaleMin: 0.85,
      scaleMax: 1.45,
      groveThreshold: -0.18,
      maxSlope: 0.8,
      sinkY: 0.22,
      colliderRadius: 0.44,
      tintFn: () => color.setRGB(rng.range(0.92, 1.12), rng.range(0.98, 1.14), rng.range(0.94, 1.08)),
    });
  }

  featherShadow(redwoodTrunkMat);
  featherShadow(redwoodFrondMat);
  featherShadow(fernMat);
  featherShadow(boulderMat);

  // 3. Coast Redwoods (feathery alpha-tested needle-spray boughs!)
  const redwood = createRedwoodBotanicalParts();
  scatterTree(cfg.redwood, redwood.trunk, redwood.fronds, redwoodTrunkMat, redwoodFrondMat, {
    trailClearance: 3.3,
    landmarkPad: 3.0,
    scaleMin: 0.95,
    scaleMax: 1.75,
    groveThreshold: trail.biome.id === 'redwood-canyon' ? -0.45 : 0.08,
    maxSlope: 0.72,
    sinkY: 0.35,
    colliderRadius: 0.76,
    tintFn: () => color.setRGB(rng.range(0.86, 1.06), rng.range(0.9, 1.08), rng.range(0.86, 1.04)),
  });

  // 4. Chaparral / Coyote Brush leafy shrubs (legacy fallback only)
  if (!skipOaksAndGrass) {
    scatterPlant(cfg.chaparral, createCrossedPlantGeometry(1.75, 1.45, 3), chaparralMat, {
      trailClearance: 1.4,
      landmarkPad: 1.0,
      scaleMin: 0.7,
      scaleMax: 1.45,
      groveThreshold: -0.22,
      sinkY: 0.1,
      colorFn: () => color.setRGB(rng.range(0.86, 1.1), rng.range(0.88, 1.1), rng.range(0.84, 1.04)),
    });
  }

  // 5. Western Sword Ferns (lush in redwood canyons & oak creeks!)
  const fernCount = trail.biome.id === 'redwood-canyon' ? 520 : cfg.redwood > 0 ? 160 : 70;
  scatterPlant(fernCount, createSwordFernRosette(), fernMat, {
    trailClearance: 1.0,
    landmarkPad: 0.8,
    scaleMin: 0.75,
    scaleMax: 1.4,
    groveThreshold: trail.biome.id === 'redwood-canyon' ? -0.4 : 0.05,
    scalable: true,
    sinkY: 0.08,
    colorFn: () => color.setRGB(rng.range(0.88, 1.1), rng.range(0.92, 1.12), rng.range(0.85, 1.02)),
  });

  // 6-7. Legacy card grass & wildflowers (skipped when flagship addMeadow is active!)
  if (!skipOaksAndGrass) {
    scatterPlant(cfg.grass, createCrossedPlantGeometry(1.25, 0.92, 3), grassMat, {
      trailClearance: 0.45,
      landmarkPad: 0.2,
      scaleMin: 0.72,
      scaleMax: 1.45,
      scalable: true,
      sinkY: 0.06,
      colorFn: () =>
        color.copy(grassA).lerp(grassB, rng.next()).offsetHSL(0, 0, rng.range(-0.05, 0.06)),
    });

    const poppyCount = Math.round(cfg.wildflowers * 0.6);
    const lupineCount = cfg.wildflowers - poppyCount;
    scatterPlant(poppyCount, createCrossedPlantGeometry(0.82, 0.62, 2), poppyMat, {
      trailClearance: 0.55,
      landmarkPad: 0.2,
      scaleMin: 0.82,
      scaleMax: 1.35,
      scalable: true,
      sinkY: 0.04,
      colorFn: () => color.setRGB(rng.range(0.92, 1.08), rng.range(0.92, 1.06), rng.range(0.92, 1.05)),
    });
    scatterPlant(lupineCount, createCrossedPlantGeometry(0.76, 0.78, 2), lupineMat, {
      trailClearance: 0.65,
      landmarkPad: 0.2,
      scaleMin: 0.85,
      scaleMax: 1.4,
      scalable: true,
      sinkY: 0.04,
      colorFn: () => color.setRGB(rng.range(0.9, 1.08), rng.range(0.9, 1.06), rng.range(0.92, 1.08)),
    });
  }

  // 8. Faceted weathered foothill boulders (solid physical collision!)
  scatterPlant(cfg.boulders, createBoulderGeometry(), boulderMat, {
    trailClearance: 2.0,
    landmarkPad: 1.5,
    scaleMin: 0.7,
    scaleMax: 2.3,
    castShadow: true,
    colliderRadius: 1.05,
    sinkY: 0.32,
    colorFn: () => color.copy(rockBase).offsetHSL(0, 0, rng.range(-0.06, 0.08)),
  });

  const applyQuality = (q: GraphicsQuality) => {
    const mult =
      q === 'photorealistic' || q === 'ultra'
        ? 1.0
        : q === 'high'
        ? 0.9
        : q === 'medium'
        ? 0.68
        : q === 'low'
        ? 0.48
        : 0.28;
    for (const entry of scalableMeshes) {
      entry.mesh.count = Math.max(1, Math.floor(entry.fullCount * mult));
    }
  };
  applyQuality(quality);

  return {
    group,
    update(elapsedSeconds: number, windMph: number) {
      windUniforms.uTime.value = elapsedSeconds;
      windUniforms.uWind.value = THREE.MathUtils.clamp(windMph / 8, 0.45, 3.0);
    },
    setQuality: applyQuality,
    dispose() {
      for (const m of meshes) m.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
