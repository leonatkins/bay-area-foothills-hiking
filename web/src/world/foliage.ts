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

/**
 * Coast Redwood (Sequoia sempervirens):
 * - Tall tapered 14-rib fluted & buttressed trunk (28.5 m base height, flared r=1.35 m base -> 0.18 m top)
 * - 76 multi-angled, drooping arched 3D pinnate bough cards climbing the upper 72% + pointed interlocking spire crown
 */
function createRedwoodBotanicalParts(): {
  trunk: THREE.BufferGeometry;
  fronds: THREE.BufferGeometry;
} {
  const height = 30.5;
  const underground = 1.25;
  const radialSegs = 42; // 14 flutes × 3 segments per flute for crisp fluted silhouettes
  const heightSegs = 20;

  const trunkRadiusAt = (y: number): number => {
    const t = THREE.MathUtils.clamp(y / height, 0, 1);
    const body = THREE.MathUtils.lerp(0.94, 0.18, Math.pow(t, 0.82));
    const buttress = 0.44 * Math.exp(-t * 7.2);
    const extraRoot = y < 0 ? (-y / underground) * 0.24 : 0;
    return body + buttress + extraRoot;
  };

  const trunkOffsetAt = (y: number): [number, number] => {
    const t = THREE.MathUtils.clamp(y / height, 0, 1);
    return [
      Math.sin(t * Math.PI * 0.92) * 0.17 + Math.sin(t * Math.PI * 2.1) * 0.04,
      Math.cos(t * Math.PI * 1.08) * 0.12 - 0.12,
    ];
  };

  // Build custom indexed 14-rib fluted/buttressed redwood trunk
  const vertCount = (heightSegs + 1) * (radialSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let iy = 0; iy <= heightSegs; iy++) {
    const vFrac = iy / heightSegs;
    const y = -underground + vFrac * (height + underground);
    const t = THREE.MathUtils.clamp(y / height, 0, 1);
    const baseR = trunkRadiusAt(y);
    const [ox, oz] = trunkOffsetAt(y);
    const rootMask = Math.exp(-Math.max(0, t) * 5.8);
    const fluteDepth = 0.068 + 0.072 * rootMask;

    for (let ix = 0; ix <= radialSegs; ix++) {
      const uFrac = ix / radialSegs;
      const theta = uFrac * Math.PI * 2;
      // 14 longitudinal fluted ribs with subtle organic twist & irregular buttress channels
      const flute14 = Math.sin(theta * 14 + t * 0.55) * (0.72 + 0.28 * Math.cos(theta * 5 + 0.9));
      const buttress7 = Math.cos(theta * 7 - 0.35 + t * 0.25) * 0.15 * rootMask;
      const ripple = Math.sin(theta * 21 - t * 3.4) * 0.018;
      const r = baseR * (1 + fluteDepth * flute14 + buttress7 + ripple);

      const idx = iy * (radialSegs + 1) + ix;
      positions[idx * 3] = ox + Math.cos(theta) * r;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = oz + Math.sin(theta) * r;
      uvs[idx * 2] = uFrac * 2.6;
      uvs[idx * 2 + 1] = (y / height) * 7.6;
    }
  }

  const stride = radialSegs + 1;
  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const trunk = new THREE.BufferGeometry();
  trunk.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  trunk.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  trunk.setIndex(indices);
  trunk.computeVertexNormals();

  // Helper: build a single arched, drooping 3D bough card with V-trough cross-camber
  const buildArchedBoughCard = (
    width: number,
    length: number,
    droop: number,
    tipLift: number,
    pitch: number,
    roll: number,
    yaw: number,
    yBase: number,
    anchorR: number
  ): THREE.BufferGeometry => {
    const segU = 2;
    const segV = 4;
    const card = new THREE.PlaneGeometry(1, 1, segU, segV);
    const pos = card.attributes.position as THREE.BufferAttribute;
    const uv = card.attributes.uv as THREE.BufferAttribute;

    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const cosR = Math.cos(roll);
    const sinR = Math.sin(roll);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const [ox, oz] = trunkOffsetAt(yBase);

    for (let i = 0; i < pos.count; i++) {
      // PlaneGeometry starts in XY with x in [-0.5, 0.5], y in [-0.5, 0.5]
      const uNorm = pos.getX(i) * 2; // -1 .. +1 across width
      const f = pos.getY(i) + 0.5; // 0 (trunk collar) .. 1 (outer bough tip)
      // Inset UVs cleanly (0.04..0.96) to prevent any stray border bleeding
      uv.setXY(i, 0.04 + (uNorm * 0.5 + 0.5) * 0.92, 0.04 + f * 0.92);

      // Taper collar slightly while letting feathery frond spread wide across mid/outer bough
      const spreadEnv = 0.72 + 0.28 * Math.sin(f * Math.PI * 0.85);
      let lx = uNorm * width * 0.5 * spreadEnv;
      // Local forward reach along +Z with graceful Coast Redwood droop & soft upturned tip
      let lz = anchorR + f * length;
      let ly =
        -Math.sin(f * Math.PI * 0.88) * droop +
        Math.pow(f, 2.5) * tipLift -
        Math.abs(uNorm) * width * 0.14;

      // Apply organic roll around length axis (+Z)
      const rx = lx * cosR - ly * sinR;
      const ry = lx * sinR + ly * cosR;
      lx = rx;
      ly = ry;

      // Apply pitch around side axis (+X) pivoting near trunk collar
      const dz = lz - anchorR;
      const py = ly * cosP + dz * sinP;
      const pz = -ly * sinP + dz * cosP + anchorR;
      ly = py;
      lz = pz;

      // Apply golden-angle yaw around trunk axis (+Y)
      const wx = ox + lx * cosY + lz * sinY;
      const wz = oz - lx * sinY + lz * cosY;
      pos.setXYZ(i, wx, yBase + ly, wz);
    }
    card.computeVertexNormals();
    return card;
  };

  const fronds: THREE.BufferGeometry[] = [];
  const rng = new SeededRandom(9191);

  // 1. Wide drooping cathedral boughs: 76 layered full-bodied sprays from y = 3.5 m up to 27.2 m!
  const mainBoughs = 76;
  for (let i = 0; i < mainBoughs; i++) {
    const frac = i / (mainBoughs - 1);
    const tierWave = Math.sin(frac * Math.PI * 14) * 0.30;
    const y = 3.5 + frac * 23.7 + tierWave + rng.range(-0.30, 0.30);
    const trunkR = trunkRadiusAt(y);
    // Broad sweeping lower/mid canyon boughs tapering into interlocking upper cathedral crown
    const crownProfile = Math.pow(1 - frac * 0.68, 0.78);
    const len = (2.6 + 4.95 * crownProfile) * rng.range(0.84, 1.18);
    const wid = len * rng.range(0.88, 1.18);
    const droop = (0.38 + 1.38 * (1 - frac)) * rng.range(0.76, 1.24);
    const tipLift = (0.30 + 0.45 * (1 - frac * 0.5)) * rng.range(0.8, 1.24);
    const pitch = THREE.MathUtils.lerp(-0.20, 0.34, frac) + rng.range(-0.14, 0.14);
    const roll = (i % 3 === 0 ? rng.range(0.38, 0.66) : rng.range(0.10, 0.32)) * (i % 2 === 0 ? 1 : -1);
    const yaw = i * 2.399963 + rng.range(-0.24, 0.24);

    fronds.push(buildArchedBoughCard(wid, len, droop, tipLift, pitch, roll, yaw, y, trunkR * 0.46));
  }

  // 2. Interlocking feathery spire crown (16 ascending sprays + 4 apex plumes, y = 26.2..31.8 m)
  const spireCount = 16;
  for (let i = 0; i < spireCount; i++) {
    const frac = i / (spireCount - 1);
    const y = 26.2 + frac * 4.6 + rng.range(-0.15, 0.15);
    const trunkR = trunkRadiusAt(y);
    const len = THREE.MathUtils.lerp(3.15, 1.15, frac) * rng.range(0.86, 1.16);
    const wid = len * rng.range(0.86, 1.12);
    const droop = (1 - frac) * 0.24;
    const tipLift = 0.22;
    const pitch = THREE.MathUtils.lerp(0.28, 0.94, frac) + rng.range(-0.1, 0.1);
    const roll = rng.range(-0.38, 0.38);
    const yaw = (mainBoughs + i) * 2.399963 + rng.range(-0.22, 0.22);

    fronds.push(buildArchedBoughCard(wid, len, droop, tipLift, pitch, roll, yaw, y, trunkR * 0.34));
  }

  // 4 crossed upright apex spire plumes crowning the very top of the redwood (~31.8 m)
  for (let k = 0; k < 4; k++) {
    const yaw = (k / 4) * Math.PI * 2 + 0.35;
    fronds.push(buildArchedBoughCard(1.18, 1.65, 0.06, 0.10, 1.24, k % 2 === 0 ? 0.24 : -0.24, yaw, 30.2, 0.05));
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

/** Western Sword Fern (Polystichum munitum) delicate rosette of 9 gracefully arching pinnate fronds */
function createSwordFernRosette(): THREE.BufferGeometry {
  const fronds: THREE.BufferGeometry[] = [];
  const insetUvs = (p: THREE.PlaneGeometry) => {
    const uv = p.attributes.uv as THREE.BufferAttribute;
    for (let v = 0; v < uv.count; v++) {
      uv.setXY(v, 0.03 + uv.getX(v) * 0.94, 0.03 + uv.getY(v) * 0.94);
    }
  };
  const outerCount = 5;
  for (let i = 0; i < outerCount; i++) {
    const a = (i / outerCount) * Math.PI * 2 + 0.18;
    const p = new THREE.PlaneGeometry(0.56, 1.18, 1, 4);
    insetUvs(p);
    const pos = p.attributes.position as THREE.BufferAttribute;
    for (let v = 0; v < pos.count; v++) {
      const py = pos.getY(v) + 0.59;
      const f = py / 1.18;
      // Graceful low sweeping outward arch
      pos.setZ(v, Math.sin(f * Math.PI * 0.80) * 0.72);
      pos.setY(v, Math.sin(f * Math.PI * 0.62) * 0.58);
    }
    p.computeVertexNormals();
    p.rotateY(a);
    fronds.push(p);
  }
  const innerCount = 4;
  for (let i = 0; i < innerCount; i++) {
    const a = (i / innerCount) * Math.PI * 2 + 0.62;
    const p = new THREE.PlaneGeometry(0.46, 0.98, 1, 4);
    insetUvs(p);
    const pos = p.attributes.position as THREE.BufferAttribute;
    for (let v = 0; v < pos.count; v++) {
      const py = pos.getY(v) + 0.49;
      const f = py / 0.98;
      pos.setZ(v, Math.sin(f * Math.PI * 0.66) * 0.44);
      pos.setY(v, Math.sin(f * Math.PI * 0.54) * 0.76);
    }
    p.computeVertexNormals();
    p.rotateY(a);
    fronds.push(p);
  }
  return mergeGeometries(fronds);
}

/**
 * Angular fractured Franciscan sandstone / chert rock outcrop:
 * - 7 oblique planar fracture facets + sharp angular ridge folds (zero round beehive domes!)
 * - Broad grounded base extending well below y=0 for slope embedding
 * - Box-projected UVs (zero spherical pole pinching or horizontal banding!) & crease-aware normals
 */
function createBoulderGeometry(): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(1.16, 3);
  const posAttr = base.attributes.position as THREE.BufferAttribute;

  // 7 oblique cleavage planes that slice sharp angular Franciscan rock facets
  const planes: [THREE.Vector3, number][] = [
    [new THREE.Vector3(0.42, 0.86, 0.28).normalize(), 0.76],
    [new THREE.Vector3(-0.74, 0.48, 0.47).normalize(), 0.86],
    [new THREE.Vector3(0.81, 0.34, -0.48).normalize(), 0.84],
    [new THREE.Vector3(-0.28, 0.54, -0.79).normalize(), 0.78],
    [new THREE.Vector3(0.32, 0.22, 0.92).normalize(), 0.82],
    [new THREE.Vector3(-0.84, -0.05, -0.54).normalize(), 0.92],
    [new THREE.Vector3(0.68, -0.18, 0.71).normalize(), 0.94],
  ];

  const p = new THREE.Vector3();
  for (let i = 0; i < posAttr.count; i++) {
    p.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));

    // Asymmetric outcrop proportions + broad flared grounded base
    const baseFlare = p.y < 0 ? 1 + -p.y * 0.34 : 1;
    p.set(p.x * 1.42 * baseFlare, p.y * 0.92, p.z * 1.08 * baseFlare);

    // Off-axis sharp ridge folds (strictly non-horizontal!)
    const ridgeA = Math.abs(Math.sin(p.x * 2.15 + p.z * 1.45 - p.y * 1.25));
    const ridgeB = Math.abs(Math.cos(p.z * 2.45 - p.x * 1.65 + p.y * 1.55));
    const crag = 0.88 + 0.14 * (1 - ridgeA) + 0.1 * (1 - ridgeB);
    p.multiplyScalar(crag);

    // Clip/flatten against the 7 angled fracture facets
    for (let k = 0; k < planes.length; k++) {
      const [n, d] = planes[k];
      const proj = p.dot(n);
      if (proj > d) {
        p.addScaledVector(n, -(proj - d) * 0.88);
      }
    }

    // Flatten underside softly while extending grounded skirt down to y ~ -0.45
    if (p.y < -0.52) p.y = -0.52 + (p.y + 0.52) * 0.2;
    p.y += 0.22;
    posAttr.setXYZ(i, p.x, p.y, p.z);
  }

  // Convert to non-indexed for crisp box-projected UVs and crease-aware angular facet shading
  const geo = base.index ? base.toNonIndexed() : base;
  if (geo !== base) base.dispose();
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const count = pos.count;
  const uvs = new Float32Array(count * 2);
  const faceNormals: THREE.Vector3[] = [];
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();

  // Accumulate smooth vertex normals by quantized position key for crease-angle blending
  const smoothAccum = new Map<string, THREE.Vector3>();
  const keyOf = (x: number, y: number, z: number) =>
    `${Math.round(x * 200)},${Math.round(y * 200)},${Math.round(z * 200)}`;

  for (let i = 0; i < count; i += 3) {
    vA.fromBufferAttribute(pos, i);
    vB.fromBufferAttribute(pos, i + 1);
    vC.fromBufferAttribute(pos, i + 2);
    e1.subVectors(vB, vA);
    e2.subVectors(vC, vA);
    const fn = new THREE.Vector3().crossVectors(e1, e2).normalize();
    faceNormals.push(fn);

    // Box-project UVs per triangle based on dominant face normal axis
    const ax = Math.abs(fn.x);
    const ay = Math.abs(fn.y);
    const az = Math.abs(fn.z);
    for (let k = 0; k < 3; k++) {
      const vi = i + k;
      const vx = pos.getX(vi);
      const vy = pos.getY(vi);
      const vz = pos.getZ(vi);
      if (ax >= ay && ax >= az) {
        uvs[vi * 2] = vz * 0.45 + 0.5;
        uvs[vi * 2 + 1] = vy * 0.45 + 0.5;
      } else if (ay >= ax && ay >= az) {
        uvs[vi * 2] = vx * 0.45 + 0.5;
        uvs[vi * 2 + 1] = vz * 0.45 + 0.5;
      } else {
        uvs[vi * 2] = vx * 0.45 + 0.5;
        uvs[vi * 2 + 1] = vy * 0.45 + 0.5;
      }
      const key = keyOf(vx, vy, vz);
      let acc = smoothAccum.get(key);
      if (!acc) {
        acc = new THREE.Vector3();
        smoothAccum.set(key, acc);
      }
      acc.add(fn);
    }
  }

  // Blend face normal toward smooth normal only across gentle facets (preserve crisp fracture ridges!)
  // AND bake dark grounded dirt/scree ambient-occlusion shading into the rock base skirt!
  const normals = new Float32Array(count * 3);
  const vColors = new Float32Array(count * 3);
  const tmpN = new THREE.Vector3();
  for (let i = 0; i < count; i += 3) {
    const fn = faceNormals[i / 3];
    for (let k = 0; k < 3; k++) {
      const vi = i + k;
      const vx = pos.getX(vi);
      const vy = pos.getY(vi);
      const vz = pos.getZ(vi);
      const key = keyOf(vx, vy, vz);
      const sn = tmpN.copy(smoothAccum.get(key)!).normalize();
      // Keep crisp ridge edges where dihedral angle is sharp; bevel smoothly on gentle faces
      const dot = fn.dot(sn);
      if (dot > 0.84) {
        tmpN.copy(fn).lerp(sn, 0.55).normalize();
      } else {
        tmpN.copy(fn).lerp(sn, 0.14).normalize();
      }
      normals[vi * 3] = tmpN.x;
      normals[vi * 3 + 1] = tmpN.y;
      normals[vi * 3 + 2] = tmpN.z;

      // Grounded dirt/scree base AO (dark earthy shadow near ground skirt -> crisp weathered rock ridges)
      const hFrac = THREE.MathUtils.clamp((vy + 0.18) / 0.92, 0, 1);
      const baseAo = 0.42 + 0.58 * Math.pow(hFrac, 0.72);
      const ridgeCrease = dot < 0.84 ? 0.90 : 1.02;
      const earthTint = 1 - Math.min(1, hFrac * 1.8);
      vColors[vi * 3] = baseAo * ridgeCrease * (1.0 + 0.08 * earthTint);
      vColors[vi * 3 + 1] = baseAo * ridgeCrease * (1.0 - 0.04 * earthTint);
      vColors[vi * 3 + 2] = baseAo * ridgeCrease * (1.0 - 0.14 * earthTint);
    }
  }

  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(vColors, 3));
  geo.computeBoundingSphere();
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
    normalScale: new THREE.Vector2(1.75, 1.75),
    roughnessMap: redwoodBarkPBR.roughnessMap,
    roughness: 0.95,
  });

  const stonePBR = materialLibrary.getStone();
  const boulderMat = new THREE.MeshStandardMaterial({
    map: stonePBR.map,
    normalMap: stonePBR.normalMap,
    normalScale: new THREE.Vector2(1.65, 1.65),
    roughnessMap: stonePBR.roughnessMap,
    roughness: 0.92,
    vertexColors: true,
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
    alphaTest: 0.36,
    side: THREE.DoubleSide,
    roughness: 0.80,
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
    alphaTest: 0.36,
    side: THREE.DoubleSide,
    roughness: 0.74,
  });
  applyWindShader(fernMat, 0.055);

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
      clumpChance?: number;
      clumpRadiusMin?: number;
      clumpRadiusMax?: number;
      trunkTintFn?: () => THREE.Color;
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

    const placeOne = (x: number, z: number, scaleMult = 1): boolean => {
      if (Math.abs(x) > halfWorld || Math.abs(z) > halfWorld) return false;
      if (terrain.isInsideWater(x, z, opts.trailClearance * 0.5)) return false;
      if (isNearLandmark(x, z, opts.landmarkPad)) return false;
      if (terrain.queryTrail(x, z).dist < trailHalfW + opts.trailClearance) return false;
      if (terrain.getNormal(x, z).y < opts.maxSlope) return false;

      const y = terrain.getHeight(x, z) - opts.sinkY;
      const s = rng.range(opts.scaleMin, opts.scaleMax) * scaleMult;
      const sy = s * rng.range(0.92, 1.14);

      dummy.position.set(x, y, z);
      dummy.rotation.set(rng.range(-0.045, 0.045), rng.range(0, Math.PI * 2), rng.range(-0.045, 0.045));
      dummy.scale.set(s, sy, s);
      dummy.updateMatrix();

      trunkMesh.setMatrixAt(placed, dummy.matrix);
      leafMesh.setMatrixAt(placed, dummy.matrix);
      if (opts.trunkTintFn) trunkMesh.setColorAt(placed, opts.trunkTintFn());
      leafMesh.setColorAt(placed, opts.tintFn());
      if (colliders && opts.colliderRadius) {
        colliders.addCircle(x, z, opts.colliderRadius * s);
      }
      placed++;
      return true;
    };

    let placed = 0;
    let attempts = 0;
    while (placed < count && attempts < count * 14) {
      attempts++;
      const x = rng.range(-halfWorld, halfWorld);
      const z = rng.range(-halfWorld, halfWorld);
      if (groveNoise.fbm(x * 0.016, z * 0.016, 2) < opts.groveThreshold) continue;
      if (!placeOne(x, z, 1)) continue;

      // Optional Coast Redwood fairy-ring / canyon grove clumping (overlapping cathedral groves!)
      if (opts.clumpChance && placed < count && rng.next() < opts.clumpChance) {
        const siblings = rng.int(1, 2);
        const rMin = opts.clumpRadiusMin ?? 3.4;
        const rMax = opts.clumpRadiusMax ?? 6.8;
        for (let k = 0; k < siblings && placed < count; k++) {
          const a = rng.range(0, Math.PI * 2);
          const r = rng.range(rMin, rMax);
          placeOne(x + Math.cos(a) * r, z + Math.sin(a) * r, rng.range(0.84, 1.06));
        }
      }
    }

    trunkMesh.count = placed;
    leafMesh.count = placed;
    trunkMesh.instanceMatrix.needsUpdate = true;
    leafMesh.instanceMatrix.needsUpdate = true;
    if (trunkMesh.instanceColor) trunkMesh.instanceColor.needsUpdate = true;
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
      asymmetricScale?: boolean;
      tiltMax?: number;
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

    const tilt = opts.tiltMax ?? 0.06;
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

      const s = rng.range(opts.scaleMin, opts.scaleMax);
      const sx = opts.asymmetricScale ? s * rng.range(0.82, 1.24) : s;
      const sy = s * rng.range(opts.asymmetricScale ? 0.72 : 0.85, opts.asymmetricScale ? 1.16 : 1.18);
      const sz = opts.asymmetricScale ? s * rng.range(0.82, 1.24) : s;
      const y = terrain.getHeight(x, z) - (opts.sinkY ?? 0.08) * (opts.asymmetricScale ? Math.max(0.85, s * 0.65) : 1);

      dummy.position.set(x, y, z);
      dummy.rotation.set(rng.range(-tilt, tilt), rng.range(0, Math.PI * 2), rng.range(-tilt, tilt));
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(placed, dummy.matrix);
      mesh.setColorAt(placed, opts.colorFn());
      if (colliders && opts.colliderRadius) {
        colliders.addCircle(x, z, opts.colliderRadius * Math.max(sx, sz));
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
  const isRedwoodCanyon = trail.biome.id === 'redwood-canyon' || cfg.redwood > 180;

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

  // 3. Coast Redwoods (dense soaring fluted cathedral groves with interlocking boughs & fairy-ring clusters!)
  const redwood = createRedwoodBotanicalParts();
  const redwoodCount = isRedwoodCanyon
    ? Math.round(cfg.redwood * 3.5)
    : cfg.redwood > 0
    ? Math.round(cfg.redwood * 1.4)
    : 0;
  const redwoodSites: [number, number][] = [];
  if (redwoodCount > 0) {
    geometries.push(redwood.trunk, redwood.fronds);
    const rwTrunkMesh = new THREE.InstancedMesh(redwood.trunk, redwoodTrunkMat, redwoodCount);
    const rwFrondMesh = new THREE.InstancedMesh(redwood.fronds, redwoodFrondMat, redwoodCount);
    rwTrunkMesh.castShadow = true;
    rwTrunkMesh.receiveShadow = true;
    rwFrondMesh.castShadow = true;
    rwFrondMesh.receiveShadow = true;

    const rwTrailClear = isRedwoodCanyon ? 1.95 : 2.9;
    const rwMaxSlope = isRedwoodCanyon ? 0.52 : 0.66;
    let rwPlaced = 0;
    const placeRedwood = (x: number, z: number, scaleMult = 1): boolean => {
      if (rwPlaced >= redwoodCount) return false;
      if (Math.abs(x) > halfWorld || Math.abs(z) > halfWorld) return false;
      if (terrain.isInsideWater(x, z, rwTrailClear * 0.5)) return false;
      if (isNearLandmark(x, z, 2.8)) return false;
      if (terrain.queryTrail(x, z).dist < trailHalfW + rwTrailClear) return false;
      if (terrain.getNormal(x, z).y < rwMaxSlope) return false;

      const s = rng.range(0.90, 1.18) * scaleMult;
      const sy = s * rng.range(0.92, 1.14);
      const y = terrain.getHeight(x, z) - 0.55;
      dummy.position.set(x, y, z);
      dummy.rotation.set(rng.range(-0.04, 0.04), rng.range(0, Math.PI * 2), rng.range(-0.04, 0.04));
      dummy.scale.set(s, sy, s);
      dummy.updateMatrix();
      rwTrunkMesh.setMatrixAt(rwPlaced, dummy.matrix);
      rwFrondMesh.setMatrixAt(rwPlaced, dummy.matrix);
      rwTrunkMesh.setColorAt(
        rwPlaced,
        color.setRGB(rng.range(0.84, 1.08), rng.range(0.82, 1.05), rng.range(0.8, 1.04))
      );
      rwFrondMesh.setColorAt(
        rwPlaced,
        color.setRGB(rng.range(0.74, 1.04), rng.range(0.80, 1.08), rng.range(0.74, 1.02))
      );
      if (colliders) colliders.addCircle(x, z, 0.92 * s);
      redwoodSites.push([x, z]);
      rwPlaced++;
      return true;
    };

    // First, frame Purisima's canyon trail corridor with soaring interlocking cathedral redwoods
    if (isRedwoodCanyon && terrain.samples.length > 4) {
      const step = Math.max(1, Math.floor(terrain.samples.length / 95));
      const corridorCap = Math.min(redwoodCount, Math.round(redwoodCount * 0.28));
      for (let i = 1; i < terrain.samples.length && rwPlaced < corridorCap; i += step) {
        const smp = terrain.samples[i];
        const sideX = smp.tz;
        const sideZ = -smp.tx;
        for (const side of [-1, 1]) {
          if (rwPlaced >= corridorCap) break;
          const off = rng.range(4.2, 22.0) * side;
          const rx = smp.x + sideX * off + rng.range(-2.5, 2.5);
          const rz = smp.z + sideZ * off + rng.range(-2.5, 2.5);
          if (!placeRedwood(rx, rz, 1.0)) continue;
          // Fairy-ring cathedral cluster siblings around corridor giants
          const sibs = rng.int(1, 2);
          for (let k = 0; k < sibs && rwPlaced < corridorCap; k++) {
            const a = rng.range(0, Math.PI * 2);
            const d = rng.range(3.2, 6.2);
            placeRedwood(rx + Math.cos(a) * d, rz + Math.sin(a) * d, rng.range(0.84, 1.06));
          }
        }
      }
    }

    // Fill the surrounding canyon slopes with dense fairy-ring redwood groves
    let rwAttempts = 0;
    const groveThresh = isRedwoodCanyon ? -0.68 : 0.04;
    const clumpProb = isRedwoodCanyon ? 0.72 : 0.35;
    while (rwPlaced < redwoodCount && rwAttempts < redwoodCount * 14) {
      rwAttempts++;
      const x = rng.range(-halfWorld, halfWorld);
      const z = rng.range(-halfWorld, halfWorld);
      if (groveNoise.fbm(x * 0.016, z * 0.016, 2) < groveThresh) continue;
      if (!placeRedwood(x, z, 1.0)) continue;
      if (rng.next() < clumpProb) {
        const sibs = rng.int(1, isRedwoodCanyon ? 3 : 2);
        for (let k = 0; k < sibs && rwPlaced < redwoodCount; k++) {
          const a = rng.range(0, Math.PI * 2);
          const d = rng.range(3.2, 6.5);
          placeRedwood(x + Math.cos(a) * d, z + Math.sin(a) * d, rng.range(0.82, 1.08));
        }
      }
    }

    rwTrunkMesh.count = rwPlaced;
    rwFrondMesh.count = rwPlaced;
    rwTrunkMesh.instanceMatrix.needsUpdate = true;
    rwFrondMesh.instanceMatrix.needsUpdate = true;
    if (rwTrunkMesh.instanceColor) rwTrunkMesh.instanceColor.needsUpdate = true;
    if (rwFrondMesh.instanceColor) rwFrondMesh.instanceColor.needsUpdate = true;
    meshes.push(rwTrunkMesh, rwFrondMesh);
    group.add(rwTrunkMesh, rwFrondMesh);
  } else {
    redwood.trunk.dispose();
    redwood.fronds.dispose();
  }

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

  // 5. Western Sword Ferns (lush waist-high clusters lining Purisima trail shoulders & redwood trunk bases!)
  const cfgSwordFern = (cfg as { swordFern?: number }).swordFern;
  const fernCount =
    cfgSwordFern !== undefined
      ? cfgSwordFern
      : isRedwoodCanyon
      ? 2600
      : cfg.redwood > 0
      ? 520
      : 90;
  if (fernCount > 0) {
    const fernGeo = createSwordFernRosette();
    geometries.push(fernGeo);
    const fernMesh = new THREE.InstancedMesh(fernGeo, fernMat, fernCount);
    fernMesh.castShadow = false;
    fernMesh.receiveShadow = true;

    const fScaleMin = isRedwoodCanyon ? 1.0 : cfg.redwood > 0 ? 0.85 : 0.7;
    const fScaleMax = isRedwoodCanyon ? 1.7 : cfg.redwood > 0 ? 1.42 : 1.25;
    const fClear = isRedwoodCanyon ? 0.35 : 0.9;
    let fPlaced = 0;

    const placeFern = (x: number, z: number, sMult = 1): boolean => {
      if (fPlaced >= fernCount) return false;
      if (Math.abs(x) > halfWorld || Math.abs(z) > halfWorld) return false;
      if (terrain.isInsideWater(x, z, 0.5)) return false;
      if (isNearLandmark(x, z, 0.6)) return false;
      if (terrain.queryTrail(x, z).dist < trailHalfW + fClear) return false;

      const s = rng.range(fScaleMin, fScaleMax) * sMult;
      const sy = s * rng.range(0.86, 1.16);
      const y = terrain.getHeight(x, z) - 0.06;
      dummy.position.set(x, y, z);
      dummy.rotation.set(rng.range(-0.08, 0.08), rng.range(0, Math.PI * 2), rng.range(-0.08, 0.08));
      dummy.scale.set(s, sy, s);
      dummy.updateMatrix();
      fernMesh.setMatrixAt(fPlaced, dummy.matrix);
      fernMesh.setColorAt(
        fPlaced,
        color.setRGB(rng.range(0.70, 1.02), rng.range(0.80, 1.08), rng.range(0.68, 0.96))
      );
      fPlaced++;
      return true;
    };

    // Dense waist-high Sword Fern borders hugging Purisima's trail shoulders
    if (isRedwoodCanyon && terrain.samples.length > 4) {
      const shoulderCap = Math.round(fernCount * 0.36);
      for (let i = 0; i < terrain.samples.length && fPlaced < shoulderCap; i++) {
        const smp = terrain.samples[i];
        const sideX = smp.tz;
        const sideZ = -smp.tx;
        for (const side of [-1, 1]) {
          for (let k = 0; k < 2 && fPlaced < shoulderCap; k++) {
            const off = (trailHalfW + rng.range(0.45, 5.8)) * side;
            const fx = smp.x + sideX * off + rng.range(-1.4, 1.4);
            const fz = smp.z + sideZ * off + rng.range(-1.4, 1.4);
            placeFern(fx, fz, rng.range(0.92, 1.12));
          }
        }
      }
      // Cluster Sword Ferns around redwood trunk bases!
      const baseCap = Math.round(fernCount * 0.68);
      for (let i = 0; i < redwoodSites.length && fPlaced < baseCap; i++) {
        const [rx, rz] = redwoodSites[i];
        const ringN = rng.int(2, 4);
        for (let k = 0; k < ringN && fPlaced < baseCap; k++) {
          const a = rng.range(0, Math.PI * 2);
          const d = rng.range(1.45, 3.6);
          placeFern(rx + Math.cos(a) * d, rz + Math.sin(a) * d, rng.range(0.85, 1.15));
        }
      }
    }

    // Fill remainder across moist shaded forest floor & creeks
    let fAttempts = 0;
    const fThresh = isRedwoodCanyon ? -0.68 : 0.02;
    while (fPlaced < fernCount && fAttempts < fernCount * 12) {
      fAttempts++;
      const x = rng.range(-halfWorld, halfWorld);
      const z = rng.range(-halfWorld, halfWorld);
      if (groveNoise.fbm(x * 0.016, z * 0.016, 2) < fThresh) continue;
      placeFern(x, z, 1.0);
    }

    fernMesh.count = fPlaced;
    fernMesh.instanceMatrix.needsUpdate = true;
    if (fernMesh.instanceColor) fernMesh.instanceColor.needsUpdate = true;
    meshes.push(fernMesh);
    scalableMeshes.push({ mesh: fernMesh, fullCount: fPlaced });
    group.add(fernMesh);
  }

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

    const poppyCount = isRedwoodCanyon ? 0 : Math.round(cfg.wildflowers * 0.6);
    const lupineCount = isRedwoodCanyon ? 0 : cfg.wildflowers - poppyCount;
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

  // 8. Stratified angular Franciscan sandstone / chert rock outcrops (deeply embedded w/ grounded scree AO!)
  const isRockyPeak = trail.id === 'mission-peak' || trail.biome.id === 'steep-peak' || cfg.boulders >= 140;
  const corridorRockBudget = isRockyPeak ? 120 : 0;
  const totalBoulders = cfg.boulders + corridorRockBudget;
  if (totalBoulders > 0) {
    const boulderGeo = createBoulderGeometry();
    geometries.push(boulderGeo);
    const boulderMesh = new THREE.InstancedMesh(boulderGeo, boulderMat, totalBoulders);
    boulderMesh.castShadow = true;
    boulderMesh.receiveShadow = true;

    let placed = 0;
    const placeRock = (x: number, z: number, sMin: number, sMax: number, minTrailDist: number): boolean => {
      if (placed >= totalBoulders) return false;
      if (Math.abs(x) > halfWorld || Math.abs(z) > halfWorld) return false;
      if (terrain.isInsideWater(x, z, 1.2)) return false;
      if (isNearLandmark(x, z, 1.5)) return false;
      if (terrain.queryTrail(x, z).dist < trailHalfW + minTrailDist) return false;

      const s = rng.range(sMin, sMax);
      const sx = s * rng.range(0.84, 1.32);
      const sy = s * rng.range(0.68, 1.14);
      const sz = s * rng.range(0.84, 1.28);
      // Embed outcrops deeply so lower dirt/scree AO collar anchors solidly into steep hillside slopes
      const y = terrain.getHeight(x, z) - 0.46 * Math.max(0.9, s * 0.68);

      dummy.position.set(x, y, z);
      dummy.rotation.set(rng.range(-0.18, 0.18), rng.range(0, Math.PI * 2), rng.range(-0.18, 0.18));
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      boulderMesh.setMatrixAt(placed, dummy.matrix);
      // Varied warm iron-stained Franciscan chert vs weathered dark slate-sandstone (never flat pale grey!)
      const warmChert = rng.next() < 0.45;
      boulderMesh.setColorAt(
        placed,
        color
          .setRGB(
            rng.range(warmChert ? 0.82 : 0.72, warmChert ? 0.98 : 0.90),
            rng.range(warmChert ? 0.74 : 0.72, warmChert ? 0.90 : 0.88),
            rng.range(warmChert ? 0.64 : 0.68, warmChert ? 0.80 : 0.86)
          )
          .lerp(rockBase, 0.18)
      );
      if (colliders) {
        colliders.addCircle(x, z, 1.05 * Math.max(sx, sz));
      }
      placed++;
      return true;
    };

    // Prominent multi-rock Franciscan sandstone/chert outcrops flanking the trail corridor & foreground slopes
    if (corridorRockBudget > 0 && terrain.samples.length > 4) {
      const sampleStep = Math.max(2, Math.floor(terrain.samples.length / 42));
      for (let i = 1; i < terrain.samples.length && placed < corridorRockBudget; i += sampleStep) {
        const smp = terrain.samples[i];
        const sideX = smp.tz;
        const sideZ = -smp.tx;
        const side = i % 2 === 0 ? 1 : -1;
        const offset = rng.range(4.5, 22.5) * side;
        const cx = smp.x + sideX * offset + rng.range(-3.0, 3.0);
        const cz = smp.z + sideZ * offset + rng.range(-3.0, 3.0);
        if (!placeRock(cx, cz, 1.35, 2.75, 2.3)) continue;

        // 2..3 interlocking fractured companion boulders forming a rugged geological outcrop cluster
        const companions = rng.int(1, 3);
        for (let k = 0; k < companions && placed < corridorRockBudget; k++) {
          const a = rng.range(0, Math.PI * 2);
          const d = rng.range(1.4, 3.6);
          placeRock(cx + Math.cos(a) * d, cz + Math.sin(a) * d, 0.85, 1.85, 2.1);
        }
      }
    }

    // Hillside scattered boulders across the broader terrain
    let attempts = 0;
    while (placed < totalBoulders && attempts < totalBoulders * 12) {
      attempts++;
      const x = rng.range(-halfWorld, halfWorld);
      const z = rng.range(-halfWorld, halfWorld);
      placeRock(x, z, isRockyPeak ? 0.9 : 0.75, isRockyPeak ? 2.55 : 2.15, 2.0);
    }

    boulderMesh.count = placed;
    boulderMesh.instanceMatrix.needsUpdate = true;
    if (boulderMesh.instanceColor) boulderMesh.instanceColor.needsUpdate = true;
    meshes.push(boulderMesh);
    group.add(boulderMesh);
  }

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
