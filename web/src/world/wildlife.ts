import * as THREE from 'three';
import { WildlifeSpecies } from '../types';
import { TrailTerrain } from './terrain';
import { SeededRandom } from '../utils/prng';

export interface SpottedWildlifeTarget {
  species: WildlifeSpecies;
  displayName: string;
  position: THREE.Vector3;
  distanceMeters: number;
}

const SPECIES_LABELS: Record<WildlifeSpecies, string> = {
  'red-tailed-hawk': 'Red-Tailed Hawk',
  'mule-deer': 'California Mule Deer',
  'wild-turkey': 'Wild Turkey',
  'monarch-butterfly': 'Monarch Butterfly',
};

const GROUND_THROTTLE_DIST_SQ = 140 * 140;

type RealTerrainLike = TrailTerrain & {
  distanceToPaving?: (x: number, z: number) => number;
};

interface HawkAgent {
  group: THREE.Group;
  wingL: THREE.Group;
  wingR: THREE.Group;
  centerX: number;
  centerZ: number;
  radius: number;
  altitude: number;
  speed: number;
  angle: number;
  flapPhase: number;
}

interface ArticulatedLeg {
  hip: THREE.Group;
  knee: THREE.Group;
}

interface DeerAgent {
  group: THREE.Group;
  neckPivot: THREE.Group;
  earL: THREE.Group;
  earR: THREE.Group;
  legs: ArticulatedLeg[];
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  homeX: number;
  homeZ: number;
  walkPhase: number;
  grazePhase: number;
  fleeTimer: number;
}

interface TurkeyAgent {
  group: THREE.Group;
  headPivot: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  homeX: number;
  homeZ: number;
  phase: number;
}

interface ButterflyAgent {
  group: THREE.Group;
  wingL: THREE.Mesh;
  wingR: THREE.Mesh;
  homeX: number;
  homeY: number;
  homeZ: number;
  phase: number;
  radius: number;
}

interface CattleAgent {
  group: THREE.Group;
  neckPivot: THREE.Group;
  earL: THREE.Group;
  earR: THREE.Group;
  tailPivot: THREE.Group;
  legs: ArticulatedLeg[];
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  homeX: number;
  homeZ: number;
  walkPhase: number;
  grazePhase: number;
  behaviorTimer: number;
  isWalking: boolean;
  targetYaw: number;
  earTwitchTimer: number;
  tailPhase: number;
}

function canUseCanvas(): boolean {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

function cloneMirroredX(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const dst = src.clone();
  const pos = dst.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, -pos.getX(i));
  }
  const index = dst.getIndex();
  if (index) {
    const arr = index.array as Uint16Array | Uint32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    index.needsUpdate = true;
  } else {
    const uv = dst.attributes.uv as THREE.BufferAttribute | undefined;
    const col = dst.attributes.color as THREE.BufferAttribute | undefined;
    for (let i = 0; i < pos.count; i += 3) {
      const x1 = pos.getX(i + 1), y1 = pos.getY(i + 1), z1 = pos.getZ(i + 1);
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      pos.setXYZ(i + 2, x1, y1, z1);
      if (uv) {
        const u1 = uv.getX(i + 1), v1 = uv.getY(i + 1);
        uv.setXY(i + 1, uv.getX(i + 2), uv.getY(i + 2));
        uv.setXY(i + 2, u1, v1);
      }
      if (col) {
        const r1 = col.getX(i + 1), g1 = col.getY(i + 1), b1 = col.getZ(i + 1);
        col.setXYZ(i + 1, col.getX(i + 2), col.getY(i + 2), col.getZ(i + 2));
        col.setXYZ(i + 2, r1, g1, b1);
      }
    }
    if (uv) uv.needsUpdate = true;
    if (col) col.needsUpdate = true;
  }
  pos.needsUpdate = true;
  dst.computeVertexNormals();
  return dst;
}

/** Builds a cambered swept soaring hawk right wing with baked dorsal/ventral plumage & dark patagial bars. */
function buildHawkRightWingGeometry(): THREE.BufferGeometry {
  const stations = [
    { x: 0.0, zLead: 0.22, zTrail: -0.25, yArch: 0.0, camber: 0.032, thick: 0.052 },
    { x: 0.26, zLead: 0.25, zTrail: -0.26, yArch: 0.015, camber: 0.038, thick: 0.048 },
    { x: 0.56, zLead: 0.28, zTrail: -0.26, yArch: 0.03, camber: 0.044, thick: 0.042 },
    { x: 0.86, zLead: 0.24, zTrail: -0.24, yArch: 0.04, camber: 0.036, thick: 0.032 },
    { x: 1.14, zLead: 0.17, zTrail: -0.20, yArch: 0.052, camber: 0.025, thick: 0.021 },
    { x: 1.34, zLead: 0.10, zTrail: -0.15, yArch: 0.064, camber: 0.015, thick: 0.013 },
    { x: 1.46, zLead: 0.04, zTrail: -0.10, yArch: 0.078, camber: 0.008, thick: 0.008 },
  ];
  const K = 8;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const cDorsal = new THREE.Color(0x4e3524);
  const cDorsalTip = new THREE.Color(0x332217);
  const cVentralBuff = new THREE.Color(0xd2c2a8);
  const cPatagial = new THREE.Color(0x23170f);
  const cFlightDark = new THREE.Color(0x4c3728);
  const cTipDark = new THREE.Color(0x281c14);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const s = i / (stations.length - 1);
    const chord = st.zLead - st.zTrail;
    for (let k = 0; k < K; k++) {
      const phi = (k / K) * Math.PI * 2;
      const u = 0.5 - 0.5 * Math.cos(phi); // 0 trailing edge -> 1 leading edge
      const sinP = Math.sin(phi); // + dorsal top, - ventral bottom
      const z = st.zTrail + u * chord;
      const arch = Math.sin(u * Math.PI) * st.camber;
      const y = st.yArch + arch + sinP * st.thick * (0.45 + 0.55 * Math.sin(u * Math.PI));
      positions.push(st.x, y, z);

      if (sinP >= 0) {
        tmpColor.copy(cDorsal).lerp(cDorsalTip, Math.max(0, (s - 0.55) / 0.45));
      } else if (s >= 0.06 && s <= 0.62 && u >= 0.64) {
        // Iconic dark Red-Tailed Hawk patagial mark on inner leading underside
        tmpColor.copy(cPatagial);
      } else if (s > 0.72) {
        tmpColor.copy(cFlightDark).lerp(cTipDark, (s - 0.72) / 0.28);
      } else if (u < 0.36) {
        tmpColor.copy(cFlightDark).lerp(cVentralBuff, u / 0.36);
      } else {
        tmpColor.copy(cVentralBuff);
      }
      colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }
  }

  for (let i = 0; i < stations.length - 1; i++) {
    for (let k = 0; k < K; k++) {
      const kNext = (k + 1) % K;
      const a = i * K + k;
      const b = (i + 1) * K + k;
      const c = i * K + kNext;
      const d = (i + 1) * K + kNext;
      // Verified outward CCW winding for +X span and trailing->top->leading chord loop
      indices.push(a, c, b, b, c, d);
    }
  }

  // Root & tip end caps
  const rootCenterIdx = positions.length / 3;
  positions.push(0.0, 0.015, -0.01);
  colors.push(cDorsal.r, cDorsal.g, cDorsal.b);
  for (let k = 0; k < K; k++) {
    indices.push(rootCenterIdx, k, (k + 1) % K);
  }

  const tipStart = (stations.length - 1) * K;
  const tipCenterIdx = positions.length / 3;
  positions.push(1.48, 0.082, -0.03);
  colors.push(cTipDark.r, cTipDark.g, cTipDark.b);
  for (let k = 0; k < K; k++) {
    indices.push(tipCenterIdx, tipStart + ((k + 1) % K), tipStart + k);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Builds a fanned chestnut Red-Tailed Hawk tail geometry. */
function buildHawkTailGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.085, 0);
  shape.quadraticCurveTo(-0.22, 0.24, -0.34, 0.44);
  shape.quadraticCurveTo(0, 0.62, 0.34, 0.44);
  shape.quadraticCurveTo(0.22, 0.24, 0.085, 0);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.022,
    bevelEnabled: false,
    curveSegments: 10,
  });
  // Lay flat extending toward -Z (rear of bird)
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0.011, 0);
  geo.computeVertexNormals();
  return geo;
}

/** Builds a slender fusiform body geometry along +Z (forward) / -Z (tail). */
function buildHawkBodyGeometry(): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(0.012, -0.44),
    new THREE.Vector2(0.075, -0.34),
    new THREE.Vector2(0.125, -0.18),
    new THREE.Vector2(0.155, -0.02),
    new THREE.Vector2(0.162, 0.14),
    new THREE.Vector2(0.142, 0.28),
    new THREE.Vector2(0.102, 0.40),
    new THREE.Vector2(0.055, 0.47),
  ];
  const geo = new THREE.LatheGeometry(pts, 12);
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/** Flips triangle winding and recomputes outward normals for concave inner shells. */
function cloneFlippedWinding(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const dst = src.clone();
  const index = dst.getIndex();
  if (index) {
    const arr = index.array as Uint16Array | Uint32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    index.needsUpdate = true;
  }
  dst.computeVertexNormals();
  return dst;
}

/** Builds a curved tapered mule deer ear scoop (outer convex shell). */
function buildCuppedEarGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.068, 8, 8, 0, Math.PI, 0, Math.PI);
  geo.scale(0.88, 1.85, 0.56);
  // Rotate so concave opening faces forward (+Z) and convex back faces (-Z).
  geo.rotateY(Math.PI);
  geo.computeVertexNormals();
  return geo;
}

/** Builds a single tapered rounded tailfeather blade with normalized UVs for the scalloped Wild Turkey fan. */
function buildTurkeyFeatherGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.028, 0);
  shape.quadraticCurveTo(-0.068, 0.26, -0.078, 0.44);
  shape.quadraticCurveTo(0, 0.52, 0.078, 0.44);
  shape.quadraticCurveTo(0.068, 0.26, 0.028, 0);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.012,
    bevelEnabled: false,
    curveSegments: 6,
  });
  geo.translate(0, 0, -0.006);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, THREE.MathUtils.clamp((pos.getX(i) + 0.078) / 0.156, 0, 1), THREE.MathUtils.clamp(pos.getY(i) / 0.48, 0, 1));
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/** Builds an S-curved turkey neck TubeGeometry. */
function buildTurkeyNeckGeometry(): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.0, 0.0),
    new THREE.Vector3(0, 0.08, 0.11),
    new THREE.Vector3(0, 0.20, 0.02),
    new THREE.Vector3(0, 0.30, 0.08),
  ]);
  return new THREE.TubeGeometry(curve, 12, 0.044, 8, false);
}

/** Builds horizontal wing plane with explicit +Y normal and +Z forewing orientation (v=1). */
function buildHorizontalWingPlane(width: number, depth: number, offsetX: number, flipU: boolean): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, depth, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const rawU = uv.getX(i);
    const rawV = uv.getY(i);
    // PlaneGeometry rotated -PI/2 maps top (+Y, v=1) to -Z; invert V so canvas top (forewing) points +Z.
    uv.setXY(i, flipU ? 1 - rawU : rawU, 1 - rawV);
  }
  uv.needsUpdate = true;
  geo.translate(offsetX, 0, 0);
  return geo;
}

/** Paints a crisp barred radial turkey feather CanvasTexture (with dark subterminal & cream outer band). */
function createTurkeyFeatherTexture(): THREE.CanvasTexture | null {
  if (!canUseCanvas()) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#5c4331';
  ctx.fillRect(0, 0, 128, 256);

  // Subtle dark barring along shaft
  for (let y = 20; y < 235; y += 16) {
    ctx.fillStyle = y % 32 === 0 ? 'rgba(32, 22, 16, 0.45)' : 'rgba(130, 96, 66, 0.25)';
    ctx.fillRect(0, y, 128, 8);
  }

  // Dark subterminal band near feather tip (top edge, v close to 1)
  ctx.fillStyle = '#221812';
  ctx.fillRect(0, 26, 128, 28);

  // Cream-buff terminal band
  ctx.fillStyle = '#e5d1b2';
  ctx.fillRect(0, 0, 128, 26);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Paints a Monarch butterfly right wing (body hinge on left x=0, forewing top). */
function createMonarchWingTexture(): THREE.CanvasTexture | null {
  if (!canUseCanvas()) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 256, 256);

  const drawWingOutline = () => {
    ctx.beginPath();
    // Hinge near left midline
    ctx.moveTo(4, 118);
    // Swept forewing leading edge
    ctx.bezierCurveTo(60, 42, 168, 12, 240, 26);
    // Rounded forewing outer tip
    ctx.bezierCurveTo(252, 54, 232, 108, 198, 132);
    // Notch between forewing & hindwing
    ctx.bezierCurveTo(176, 146, 152, 146, 128, 142);
    // Rounded scalloped hindwing outer margin
    ctx.bezierCurveTo(164, 164, 170, 212, 136, 236);
    ctx.bezierCurveTo(96, 252, 42, 244, 16, 210);
    ctx.bezierCurveTo(4, 182, 4, 148, 4, 118);
    ctx.closePath();
  };

  // Thick black border silhouette
  drawWingOutline();
  ctx.fillStyle = '#14110f';
  ctx.fill();

  // Inner vibrant Monarch orange fill clipped inside black border
  ctx.save();
  drawWingOutline();
  ctx.clip();

  const grad = ctx.createRadialGradient(24, 128, 12, 110, 120, 210);
  grad.addColorStop(0.0, '#f5981e');
  grad.addColorStop(0.62, '#ec7b14');
  grad.addColorStop(1.0, '#c8500b');

  ctx.fillStyle = grad;
  // Forewing orange cell area
  ctx.beginPath();
  ctx.moveTo(12, 120);
  ctx.bezierCurveTo(64, 52, 152, 34, 206, 52);
  ctx.bezierCurveTo(212, 82, 190, 112, 160, 124);
  ctx.bezierCurveTo(120, 134, 52, 132, 12, 120);
  ctx.closePath();
  ctx.fill();

  // Hindwing orange cell area
  ctx.beginPath();
  ctx.moveTo(14, 132);
  ctx.bezierCurveTo(72, 136, 122, 148, 140, 178);
  ctx.bezierCurveTo(148, 208, 116, 226, 78, 222);
  ctx.bezierCurveTo(38, 216, 16, 184, 14, 132);
  ctx.closePath();
  ctx.fill();

  // Bold black radiating wing veins
  ctx.strokeStyle = '#14110f';
  ctx.lineCap = 'round';
  const drawVein = (w: number, x0: number, y0: number, cx: number, cy: number, x1: number, y1: number) => {
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();
  };
  // Forewing veins
  drawVein(6.5, 4, 116, 86, 86, 232, 34);
  drawVein(5.5, 62, 92, 140, 68, 236, 58);
  drawVein(5.0, 96, 86, 164, 86, 224, 88);
  drawVein(5.0, 108, 100, 152, 108, 206, 114);
  drawVein(4.5, 4, 122, 90, 124, 186, 132);
  drawVein(5.0, 56, 98, 92, 98, 110, 118);
  // Hindwing veins
  drawVein(5.5, 4, 134, 78, 144, 156, 168);
  drawVein(5.0, 48, 144, 108, 176, 156, 204);
  drawVein(5.0, 38, 154, 88, 198, 122, 234);
  drawVein(4.5, 22, 160, 58, 206, 78, 240);
  drawVein(4.5, 16, 166, 36, 200, 38, 232);

  // White & warm-peach apical spots in upper black forewing tip
  const apicalSpots: [number, number, number, string][] = [
    [186, 40, 5.5, '#f6b34b'],
    [206, 48, 5.2, '#f6b34b'],
    [172, 30, 4.8, '#fff7e8'],
    [194, 28, 4.4, '#fff7e8'],
    [214, 34, 4.2, '#fff7e8'],
    [226, 46, 4.0, '#fff7e8'],
  ];
  for (const [sx, sy, r, fill] of apicalSpots) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Double row of crisp white marginal spots along black outer borders
  const borderSpots: [number, number, number][] = [
    [234, 62, 3.6], [228, 76, 3.6], [218, 92, 3.6], [206, 106, 3.5], [192, 120, 3.5],
    [222, 58, 2.7], [216, 72, 2.7], [206, 86, 2.7], [194, 100, 2.7], [180, 114, 2.7],
    [154, 178, 3.4], [154, 196, 3.5], [148, 214, 3.5], [134, 228, 3.4],
    [114, 236, 3.4], [92, 238, 3.2], [70, 236, 3.2], [48, 228, 3.0], [30, 214, 2.8],
    [142, 184, 2.5], [142, 200, 2.5], [136, 216, 2.5], [122, 226, 2.5],
    [102, 230, 2.4], [80, 230, 2.4], [58, 224, 2.3],
  ];
  ctx.fillStyle = '#fff9f0';
  for (const [sx, sy, r] of borderSpots) {
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class WildlifeSystem {
  public readonly group = new THREE.Group();
  private readonly terrain: TrailTerrain;
  private readonly hawks: HawkAgent[] = [];
  private readonly deer: DeerAgent[] = [];
  private readonly turkeys: TurkeyAgent[] = [];
  private readonly butterflies: ButterflyAgent[] = [];
  private readonly cattle: CattleAgent[] = [];

  private readonly sharedGeos: THREE.BufferGeometry[] = [];
  private readonly sharedMats: THREE.Material[] = [];
  private readonly sharedTexs: THREE.Texture[] = [];

  // Hoisted scratch vectors so findSpottedInView() allocates zero per-frame temporaries.
  private readonly tmpCamPos = new THREE.Vector3();
  private readonly tmpCamDir = new THREE.Vector3();
  private readonly tmpToTarget = new THREE.Vector3();

  private readonly spawnBound: number;
  private readonly moveBound: number;
  private readonly dishCompoundPos: { x: number; z: number } | null;

  private hawkCallTimer = 18;
  private hawkCryIndex = 0;
  private frameIndex = 0;

  constructor(terrain: TrailTerrain) {
    this.terrain = terrain;
    this.group.name = 'WildlifeGroup';

    this.spawnBound = Math.max(195, terrain.worldHalfSize - 40);
    this.moveBound = Math.max(205, terrain.worldHalfSize - 30);

    const dishLm = terrain.landmarks.find((lm) => lm.def.kind === 'dish');
    this.dishCompoundPos = dishLm ? { x: dishLm.propPos.x, z: dishLm.propPos.z } : null;

    const cfg = terrain.trail.wildlife;
    const rng = new SeededRandom(terrain.trail.seed ^ 0x717171);

    // CRITICAL INVARIANT: Hawks must be spawned first so group.children[0] is a red-tailed-hawk group.
    this.spawnHawks(cfg.hawks, rng);
    this.spawnDeer(cfg.deer, rng);
    this.spawnTurkeys(cfg.turkeys, rng);
    this.spawnButterflies(cfg.butterflies, rng);
    if (terrain.trail.id === 'dish-trail') {
      this.spawnDishCattle(12, rng);
    }
  }

  private regGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.sharedGeos.push(geo);
    return geo;
  }

  private regMat<T extends THREE.Material>(mat: T): T {
    this.sharedMats.push(mat);
    return mat;
  }

  private regTex<T extends THREE.Texture>(tex: T): T {
    this.sharedTexs.push(tex);
    return tex;
  }

  private distToPaving(x: number, z: number): number {
    // RealHeightmapTerrain.distanceToPaving() uses trailDistance.ts (DISTANCE_RANGE_M = 8),
    // which saturates at ~5.6m from the paved edge. queryTrail() gives exact unclamped meters.
    const maybeReal = this.terrain as RealTerrainLike;
    if (typeof maybeReal.distanceToPaving === 'function') {
      const sdfDist = maybeReal.distanceToPaving(x, z);
      if (sdfDist >= 0 && sdfDist < 5.0) return sdfDist;
    }
    return this.terrain.queryTrail(x, z).dist - this.terrain.trail.biome.trailWidth * 0.5;
  }

  private isClearOfDish(x: number, z: number, minDist = 36): boolean {
    if (!this.dishCompoundPos) return true;
    return Math.hypot(x - this.dishCompoundPos.x, z - this.dishCompoundPos.z) > minDist;
  }

  private getSlopeAt(x: number, z: number): number {
    const eps = 1.5;
    const gx = (this.terrain.getHeight(x + eps, z) - this.terrain.getHeight(x - eps, z)) / (eps * 2);
    const gz = (this.terrain.getHeight(x, z + eps) - this.terrain.getHeight(x, z - eps)) / (eps * 2);
    return Math.hypot(gx, gz);
  }

  private getForwardPitch(x: number, z: number, yaw: number, halfSpan: number): number {
    const fx = Math.sin(yaw) * halfSpan;
    const fz = Math.cos(yaw) * halfSpan;
    const hBack = this.terrain.getHeight(x - fx, z - fz);
    const hFwd = this.terrain.getHeight(x + fx, z + fz);
    // In YXZ order, negative X rotation lifts local +Z nose upward on uphill climbs.
    return -THREE.MathUtils.clamp(Math.atan2(hFwd - hBack, halfSpan * 2), -0.45, 0.45);
  }

  private spawnHawks(count: number, rng: SeededRandom): void {
    if (count <= 0) return;

    const backMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x4e3524, roughness: 0.86 }));
    const breastMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0xd8ccb6, roughness: 0.88 }));
    const bellyBandMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x5c3e2a, roughness: 0.88 }));
    const wingMat = this.regMat(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.0 })
    );
    const tailMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0xa6422a, roughness: 0.84 }));
    const subtermMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x321c13, roughness: 0.88 }));
    const beakMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x262321, roughness: 0.46 }));
    const primaryMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x2e2118, roughness: 0.86 }));

    const bodyGeo = this.regGeo(buildHawkBodyGeometry());
    const breastGeo = this.regGeo(new THREE.SphereGeometry(0.145, 10, 8));
    breastGeo.scale(0.88, 0.72, 2.05);
    const bandGeo = this.regGeo(new THREE.SphereGeometry(0.15, 10, 6));
    bandGeo.scale(0.92, 0.46, 0.65);
    const headGeo = this.regGeo(new THREE.SphereGeometry(0.105, 10, 8));
    headGeo.scale(0.9, 0.88, 1.18);
    const beakBaseGeo = this.regGeo(new THREE.ConeGeometry(0.036, 0.11, 6));
    beakBaseGeo.rotateX(Math.PI / 2 + 0.25);
    const beakHookGeo = this.regGeo(new THREE.ConeGeometry(0.019, 0.065, 5));
    beakHookGeo.rotateX(Math.PI * 0.82);

    const tailGeo = this.regGeo(buildHawkTailGeometry());
    const subtermGeo = this.regGeo(new THREE.BoxGeometry(0.54, 0.032, 0.045));

    const wingRGeo = this.regGeo(buildHawkRightWingGeometry());
    const wingLGeo = this.regGeo(cloneMirroredX(wingRGeo));
    const patagialBarRGeo = this.regGeo(new THREE.BoxGeometry(0.68, 0.022, 0.065));
    patagialBarRGeo.translate(0.42, 0.015, 0.22);
    const patagialBarLGeo = this.regGeo(cloneMirroredX(patagialBarRGeo));

    // Splayed slotted wingtip primary feathers
    const primaryGeo = this.regGeo(new THREE.BoxGeometry(0.32, 0.014, 0.048));
    primaryGeo.translate(0.15, 0, 0);

    const buildWing = (side: -1 | 1): THREE.Group => {
      const pivot = new THREE.Group();
      const wingMesh = new THREE.Mesh(side === 1 ? wingRGeo : wingLGeo, wingMat);
      pivot.add(wingMesh);

      const patagial = new THREE.Mesh(side === 1 ? patagialBarRGeo : patagialBarLGeo, primaryMat);
      pivot.add(patagial);

      // Forward-most primary sweeps slightly forward (-0.36) through trailing feather (+0.42);
      // positive local Z tilt lifts both left and right tips upward (before left's Ry(PI) flip).
      const spreads = [-0.36, -0.2, -0.04, 0.12, 0.28, 0.42];
      for (let p = 0; p < spreads.length; p++) {
        const feather = new THREE.Mesh(primaryGeo, primaryMat);
        feather.position.set(side * (1.36 + (p === 1 || p === 2 ? 0.04 : 0)), 0.072 + p * 0.004, 0.03 - p * 0.022);
        feather.rotation.z = 0.14 + (5 - p) * 0.035;
        feather.rotation.y = side === -1 ? Math.PI - spreads[p] : spreads[p];
        pivot.add(feather);
      }
      return pivot;
    };

    for (let i = 0; i < count; i++) {
      const g = new THREE.Group();
      g.name = `RedTailedHawk_${i}`;
      g.rotation.order = 'YXZ';

      g.add(new THREE.Mesh(bodyGeo, backMat));

      const breast = new THREE.Mesh(breastGeo, breastMat);
      breast.position.set(0, -0.055, 0.06);
      g.add(breast);

      const band = new THREE.Mesh(bandGeo, bellyBandMat);
      band.position.set(0, -0.088, -0.08);
      g.add(band);

      const head = new THREE.Mesh(headGeo, backMat);
      head.position.set(0, 0.045, 0.46);
      g.add(head);

      const beakBase = new THREE.Mesh(beakBaseGeo, beakMat);
      beakBase.position.set(0, 0.03, 0.59);
      g.add(beakBase);

      const beakHook = new THREE.Mesh(beakHookGeo, beakMat);
      beakHook.position.set(0, -0.008, 0.635);
      g.add(beakHook);

      const tail = new THREE.Mesh(tailGeo, tailMat);
      tail.position.set(0, 0.01, -0.34);
      tail.rotation.x = 0.04;
      const subterm = new THREE.Mesh(subtermGeo, subtermMat);
      subterm.position.set(0, 0.011, -0.48);
      tail.add(subterm);
      g.add(tail);

      const wingL = buildWing(-1);
      wingL.position.set(-0.1, 0.05, 0.04);
      g.add(wingL);

      const wingR = buildWing(1);
      wingR.position.set(0.1, 0.05, 0.04);
      g.add(wingR);

      g.scale.setScalar(1.32);
      this.group.add(g);

      const cx = rng.range(-95, 95);
      const cz = rng.range(-95, 95);
      const baseH = this.terrain.getHeight(cx, cz);
      this.hawks.push({
        group: g,
        wingL,
        wingR,
        centerX: cx,
        centerZ: cz,
        radius: rng.range(38, 78),
        altitude: baseH + rng.range(36, 58),
        speed: rng.range(0.16, 0.26) * (i % 2 === 0 ? 1 : -1),
        angle: rng.range(0, Math.PI * 2),
        flapPhase: rng.range(0, 10),
      });
    }
  }

  private spawnDeer(count: number, rng: SeededRandom): void {
    if (count <= 0) return;

    const coatMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x8c6d51, roughness: 0.9 }));
    const darkMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x564131, roughness: 0.9 }));
    const rumpMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0xd8ccb8, roughness: 0.92 }));
    const snoutMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x26201c, roughness: 0.56 }));
    const hoofMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x221e1c, roughness: 0.52 }));
    const antlerMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0xd6cab5, roughness: 0.78 }));

    const torsoGeo = this.regGeo(new THREE.CapsuleGeometry(0.24, 0.72, 6, 12));
    torsoGeo.scale(0.92, 1.0, 1.06);
    torsoGeo.rotateX(Math.PI / 2);

    const chestGeo = this.regGeo(new THREE.SphereGeometry(0.265, 10, 8));
    chestGeo.scale(0.92, 1.06, 1.02);

    const haunchGeo = this.regGeo(new THREE.SphereGeometry(0.255, 10, 8));
    haunchGeo.scale(0.95, 1.04, 1.04);

    const bellyGeo = this.regGeo(new THREE.CapsuleGeometry(0.17, 0.62, 5, 8));
    bellyGeo.scale(0.9, 0.62, 1.0);
    bellyGeo.rotateX(Math.PI / 2);

    const rumpGeo = this.regGeo(new THREE.SphereGeometry(0.22, 9, 8));
    rumpGeo.scale(0.94, 0.96, 0.62);

    const tailGeo = this.regGeo(new THREE.CylinderGeometry(0.032, 0.025, 0.22, 6));
    const tailTipGeo = this.regGeo(new THREE.SphereGeometry(0.028, 6, 6));

    // Articulated 2-segment front & hind leg geometries (reach 0.92m / 0.94m down to y=0 hooves)
    const fUpperGeo = this.regGeo(new THREE.CylinderGeometry(0.068, 0.042, 0.45, 7));
    fUpperGeo.translate(0, -0.22, 0);
    const fLowerGeo = this.regGeo(new THREE.CylinderGeometry(0.038, 0.028, 0.44, 7));
    fLowerGeo.translate(0, -0.21, 0);

    const hUpperGeo = this.regGeo(new THREE.CylinderGeometry(0.092, 0.045, 0.47, 7));
    hUpperGeo.translate(0, -0.225, 0);
    const hLowerGeo = this.regGeo(new THREE.CylinderGeometry(0.04, 0.028, 0.45, 7));
    hLowerGeo.translate(0, -0.215, 0);

    const hoofGeo = this.regGeo(new THREE.CylinderGeometry(0.03, 0.044, 0.075, 7));
    hoofGeo.translate(0, -0.037, 0.008);

    const neckGeo = this.regGeo(new THREE.CylinderGeometry(0.095, 0.17, 0.58, 9));
    neckGeo.scale(0.84, 1.0, 1.08);
    const throatGeo = this.regGeo(new THREE.CylinderGeometry(0.055, 0.095, 0.48, 7));

    const headGeo = this.regGeo(new THREE.SphereGeometry(0.125, 10, 8));
    headGeo.scale(0.85, 0.86, 1.24);
    const muzzleGeo = this.regGeo(new THREE.CylinderGeometry(0.052, 0.088, 0.24, 8));
    muzzleGeo.rotateX(Math.PI / 2 + 0.18);
    const snoutGeo = this.regGeo(new THREE.SphereGeometry(0.046, 8, 6));
    snoutGeo.scale(1.1, 0.82, 0.78);
    const eyeGeo = this.regGeo(new THREE.SphereGeometry(0.019, 6, 6));

    const earOuterGeo = this.regGeo(buildCuppedEarGeometry());
    const earInnerGeo = this.regGeo(cloneFlippedWinding(earOuterGeo));
    earInnerGeo.scale(0.84, 0.88, 0.78);

    const antBeamGeo = this.regGeo(new THREE.CylinderGeometry(0.015, 0.024, 0.28, 6));
    antBeamGeo.translate(0, 0.14, 0);
    const antBranchGeo = this.regGeo(new THREE.CylinderGeometry(0.011, 0.016, 0.22, 6));
    antBranchGeo.translate(0, 0.11, 0);
    const antTineGeo = this.regGeo(new THREE.CylinderGeometry(0.007, 0.012, 0.15, 5));
    antTineGeo.translate(0, 0.075, 0);

    for (let i = 0; i < count; i++) {
      const sample = rng.pick(this.terrain.samples);
      const angle = rng.range(0, Math.PI * 2);
      const dist = rng.range(12, 34);
      const x = THREE.MathUtils.clamp(sample.x + Math.cos(angle) * dist, -this.spawnBound, this.spawnBound);
      const z = THREE.MathUtils.clamp(sample.z + Math.sin(angle) * dist, -this.spawnBound, this.spawnBound);
      if (this.terrain.isInsideWater(x, z, 3)) continue;

      const g = new THREE.Group();
      g.rotation.order = 'YXZ';

      const torso = new THREE.Mesh(torsoGeo, coatMat);
      torso.position.set(0, 1.0, -0.04);
      torso.castShadow = true;
      g.add(torso);

      const chest = new THREE.Mesh(chestGeo, coatMat);
      chest.position.set(0, 1.01, 0.34);
      chest.castShadow = true;
      g.add(chest);

      const haunch = new THREE.Mesh(haunchGeo, coatMat);
      haunch.position.set(0, 1.0, -0.4);
      haunch.castShadow = true;
      g.add(haunch);

      const belly = new THREE.Mesh(bellyGeo, rumpMat);
      belly.position.set(0, 0.85, -0.02);
      g.add(belly);

      const rump = new THREE.Mesh(rumpGeo, rumpMat);
      rump.position.set(0, 0.99, -0.6);
      g.add(rump);

      const tail = new THREE.Mesh(tailGeo, rumpMat);
      tail.position.set(0, 0.87, -0.66);
      tail.rotation.x = 0.25;
      g.add(tail);

      const tailTip = new THREE.Mesh(tailTipGeo, snoutMat);
      tailTip.position.set(0, 0.77, -0.69);
      g.add(tailTip);

      const legs: ArticulatedLeg[] = [];
      const legSpecs: { x: number; y: number; z: number; isHind: boolean }[] = [
        { x: -0.165, y: 0.92, z: 0.38, isHind: false },
        { x: 0.165, y: 0.92, z: 0.38, isHind: false },
        { x: -0.175, y: 0.94, z: -0.4, isHind: true },
        { x: 0.175, y: 0.94, z: -0.4, isHind: true },
      ];
      for (const spec of legSpecs) {
        const hip = new THREE.Group();
        hip.position.set(spec.x, spec.y, spec.z);
        const upper = new THREE.Mesh(spec.isHind ? hUpperGeo : fUpperGeo, coatMat);
        upper.castShadow = true;
        if (spec.isHind) upper.rotation.x = 0.16;
        hip.add(upper);

        const knee = new THREE.Group();
        knee.position.set(0, spec.isHind ? -0.435 : -0.43, spec.isHind ? -0.068 : 0);
        const lower = new THREE.Mesh(spec.isHind ? hLowerGeo : fLowerGeo, darkMat);
        lower.castShadow = true;
        if (spec.isHind) lower.rotation.x = -0.12;
        knee.add(lower);

        const hoof = new THREE.Mesh(hoofGeo, hoofMat);
        hoof.position.set(0, spec.isHind ? -0.425 : -0.42, spec.isHind ? 0.048 : 0);
        knee.add(hoof);

        hip.add(knee);
        g.add(hip);
        legs.push({ hip, knee });
      }

      const neckPivot = new THREE.Group();
      neckPivot.position.set(0, 1.09, 0.44);
      g.add(neckPivot);

      const neck = new THREE.Mesh(neckGeo, coatMat);
      neck.position.set(0, 0.23, 0.15);
      neck.rotation.x = 0.48;
      neck.castShadow = true;
      neckPivot.add(neck);

      const throat = new THREE.Mesh(throatGeo, rumpMat);
      throat.position.set(0, 0.21, 0.23);
      throat.rotation.x = 0.48;
      neckPivot.add(throat);

      const head = new THREE.Mesh(headGeo, coatMat);
      head.position.set(0, 0.49, 0.29);
      head.castShadow = true;
      neckPivot.add(head);

      const muzzle = new THREE.Mesh(muzzleGeo, coatMat);
      muzzle.position.set(0, 0.45, 0.46);
      neckPivot.add(muzzle);

      const snout = new THREE.Mesh(snoutGeo, snoutMat);
      snout.position.set(0, 0.43, 0.58);
      neckPivot.add(snout);

      for (const side of [-1, 1] as const) {
        const eye = new THREE.Mesh(eyeGeo, snoutMat);
        eye.position.set(side * 0.095, 0.515, 0.34);
        neckPivot.add(eye);
      }

      // Cupped iconic Mule Deer ears
      const createEar = (side: -1 | 1): THREE.Group => {
        const ep = new THREE.Group();
        ep.position.set(side * 0.095, 0.59, 0.24);
        ep.rotation.set(0.24, side * 0.25, -side * 0.56);
        const outer = new THREE.Mesh(earOuterGeo, coatMat);
        outer.position.set(0, 0.11, 0);
        ep.add(outer);
        const inner = new THREE.Mesh(earInnerGeo, rumpMat);
        inner.position.set(0, 0.11, 0.015);
        ep.add(inner);
        return ep;
      };
      const earL = createEar(-1);
      const earR = createEar(1);
      neckPivot.add(earL, earR);

      // Dichotomous forked Mule Deer antlers on bucks (i % 2 === 0)
      if (i % 2 === 0) {
        for (const side of [-1, 1] as const) {
          const beam = new THREE.Mesh(antBeamGeo, antlerMat);
          beam.position.set(side * 0.065, 0.59, 0.26);
          beam.rotation.set(-0.34, 0, -side * 0.54);
          neckPivot.add(beam);

          const backBranch = new THREE.Mesh(antBranchGeo, antlerMat);
          backBranch.position.set(0, 0.26, 0);
          backBranch.rotation.set(-0.28, 0, -side * 0.18);
          beam.add(backBranch);

          const backTine = new THREE.Mesh(antTineGeo, antlerMat);
          backTine.position.set(0, 0.19, 0);
          backTine.rotation.set(0.42, 0, side * 0.25);
          backBranch.add(backTine);

          const frontBranch = new THREE.Mesh(antBranchGeo, antlerMat);
          frontBranch.position.set(0, 0.23, 0);
          frontBranch.rotation.set(0.68, 0, side * 0.22);
          beam.add(frontBranch);

          const frontTine = new THREE.Mesh(antTineGeo, antlerMat);
          frontTine.position.set(0, 0.17, 0);
          frontTine.rotation.set(-0.38, 0, -side * 0.2);
          frontBranch.add(frontTine);
        }
      }

      const yaw = rng.range(0, Math.PI * 2);
      const pitch = this.getForwardPitch(x, z, yaw, 0.6);
      g.position.set(x, this.terrain.getHeight(x, z), z);
      g.rotation.set(pitch, yaw, 0);
      this.group.add(g);

      this.deer.push({
        group: g,
        neckPivot,
        earL,
        earR,
        legs,
        x,
        z,
        yaw,
        pitch,
        homeX: x,
        homeZ: z,
        walkPhase: 0,
        grazePhase: rng.range(0, 10),
        fleeTimer: 0,
      });
    }
  }

  private spawnTurkeys(count: number, rng: SeededRandom): void {
    if (count <= 0) return;

    const bronzeMat = this.regMat(
      new THREE.MeshStandardMaterial({ color: 0x3b2a1e, roughness: 0.48, metalness: 0.34 })
    );
    const wingDarkMat = this.regMat(
      new THREE.MeshStandardMaterial({ color: 0x261d17, roughness: 0.68, metalness: 0.18 })
    );
    const fanTex = createTurkeyFeatherTexture();
    if (fanTex) this.regTex(fanTex);
    const fanMat = this.regMat(
      fanTex
        ? new THREE.MeshStandardMaterial({ map: fanTex, roughness: 0.86 })
        : new THREE.MeshStandardMaterial({ color: 0x5c4331, roughness: 0.88 })
    );
    const creamBandMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0xe3cfb0, roughness: 0.88 }));
    const crimsonMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0xb62f26, roughness: 0.62 }));
    const blueMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x4e6c88, roughness: 0.64 }));
    const beakMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0xcab18b, roughness: 0.56 }));
    const legMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x9b6c5c, roughness: 0.68 }));

    const bodyGeo = this.regGeo(new THREE.SphereGeometry(0.29, 12, 10));
    bodyGeo.scale(0.88, 0.9, 1.24);
    const wingGeo = this.regGeo(new THREE.SphereGeometry(0.22, 9, 7));
    wingGeo.scale(0.32, 0.72, 1.05);
    const beardGeo = this.regGeo(new THREE.CylinderGeometry(0.013, 0.022, 0.15, 5));

    const featherGeo = this.regGeo(buildTurkeyFeatherGeometry());
    const creamArcGeo = this.regGeo(new THREE.SphereGeometry(0.072, 7, 5, 0, Math.PI, 0, Math.PI * 0.55));
    creamArcGeo.scale(1.06, 0.6, 0.18);

    const neckGeo = this.regGeo(buildTurkeyNeckGeometry());
    const neckRuffGeo = this.regGeo(new THREE.CylinderGeometry(0.068, 0.095, 0.11, 8));
    const headGeo = this.regGeo(new THREE.SphereGeometry(0.068, 9, 8));
    headGeo.scale(0.9, 0.95, 1.16);
    const wattleGeo = this.regGeo(new THREE.SphereGeometry(0.045, 7, 6));
    wattleGeo.scale(0.75, 1.25, 0.95);
    const snoodGeo = this.regGeo(new THREE.CapsuleGeometry(0.013, 0.055, 4, 6));
    const beakGeo = this.regGeo(new THREE.ConeGeometry(0.022, 0.075, 5));
    beakGeo.rotateX(Math.PI / 2);

    const drumGeo = this.regGeo(new THREE.CylinderGeometry(0.045, 0.025, 0.14, 6));
    drumGeo.translate(0, -0.07, 0);
    const tarsusGeo = this.regGeo(new THREE.CylinderGeometry(0.016, 0.014, 0.21, 6));
    tarsusGeo.translate(0, -0.105, 0);
    const toeGeo = this.regGeo(new THREE.BoxGeometry(0.018, 0.014, 0.11));
    toeGeo.translate(0, 0.007, 0.045);

    for (let i = 0; i < count; i++) {
      const sample = rng.pick(this.terrain.samples);
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(8, 22);
      const x = THREE.MathUtils.clamp(sample.x + Math.cos(a) * d, -this.spawnBound, this.spawnBound);
      const z = THREE.MathUtils.clamp(sample.z + Math.sin(a) * d, -this.spawnBound, this.spawnBound);
      if (this.terrain.isInsideWater(x, z, 2)) continue;

      const g = new THREE.Group();
      g.rotation.order = 'YXZ';

      const body = new THREE.Mesh(bodyGeo, bronzeMat);
      body.position.set(0, 0.5, 0.02);
      body.rotation.x = -0.16;
      body.castShadow = true;
      g.add(body);

      for (const side of [-1, 1] as const) {
        const foldedWing = new THREE.Mesh(wingGeo, wingDarkMat);
        foldedWing.position.set(side * 0.23, 0.5, -0.02);
        foldedWing.rotation.z = side * 0.14;
        g.add(foldedWing);
      }

      const beard = new THREE.Mesh(beardGeo, wingDarkMat);
      beard.position.set(0, 0.39, 0.33);
      beard.rotation.x = 0.22;
      g.add(beard);

      // Scalloped 9-feather radial fan with cream band tips
      const fanPivot = new THREE.Group();
      fanPivot.position.set(0, 0.54, -0.28);
      fanPivot.rotation.x = -0.34;
      const bladeCount = 9;
      for (let k = 0; k < bladeCount; k++) {
        const frac = (k / (bladeCount - 1)) * 2 - 1; // -1 .. +1
        const blade = new THREE.Mesh(featherGeo, fanMat);
        blade.rotation.z = -frac * 1.28;
        blade.position.z = (k % 2 === 0 ? 0.008 : -0.008) - Math.abs(frac) * 0.02;
        if (!fanTex) {
          const tip = new THREE.Mesh(creamArcGeo, creamBandMat);
          tip.position.set(0, 0.45, 0);
          blade.add(tip);
        }
        fanPivot.add(blade);
      }
      g.add(fanPivot);

      // S-neck with bronze ruff, slate-blue cranium, crimson wattle & drooping snood
      const headPivot = new THREE.Group();
      headPivot.position.set(0, 0.56, 0.26);
      g.add(headPivot);

      const ruff = new THREE.Mesh(neckRuffGeo, bronzeMat);
      ruff.position.set(0, 0.03, 0.04);
      ruff.rotation.x = 0.45;
      headPivot.add(ruff);

      const neck = new THREE.Mesh(neckGeo, crimsonMat);
      headPivot.add(neck);

      const head = new THREE.Mesh(headGeo, blueMat);
      head.position.set(0, 0.32, 0.1);
      headPivot.add(head);

      const wattle = new THREE.Mesh(wattleGeo, crimsonMat);
      wattle.position.set(0, 0.25, 0.13);
      headPivot.add(wattle);

      const snood = new THREE.Mesh(snoodGeo, crimsonMat);
      snood.position.set(0, 0.305, 0.175);
      snood.rotation.x = 0.35;
      headPivot.add(snood);

      const beak = new THREE.Mesh(beakGeo, beakMat);
      beak.position.set(0, 0.305, 0.19);
      headPivot.add(beak);

      const createLeg = (side: -1 | 1): THREE.Group => {
        const lp = new THREE.Group();
        lp.position.set(side * 0.11, 0.32, -0.02);
        lp.add(new THREE.Mesh(drumGeo, wingDarkMat));
        const tarsus = new THREE.Mesh(tarsusGeo, legMat);
        tarsus.position.set(0, -0.11, 0);
        lp.add(tarsus);
        for (const ta of [-0.45, 0, 0.45]) {
          const toe = new THREE.Mesh(toeGeo, legMat);
          toe.position.set(0, -0.32, 0);
          toe.rotation.y = ta;
          lp.add(toe);
        }
        return lp;
      };
      const legL = createLeg(-1);
      const legR = createLeg(1);
      g.add(legL, legR);

      const yaw = rng.range(0, Math.PI * 2);
      const pitch = this.getForwardPitch(x, z, yaw, 0.35);
      g.position.set(x, this.terrain.getHeight(x, z), z);
      g.rotation.set(pitch, yaw, 0);
      this.group.add(g);

      this.turkeys.push({
        group: g,
        headPivot,
        legL,
        legR,
        x,
        z,
        yaw,
        pitch,
        homeX: x,
        homeZ: z,
        phase: rng.range(0, 12),
      });
    }
  }

  private spawnButterflies(count: number, rng: SeededRandom): void {
    if (count <= 0) return;

    const wingTex = createMonarchWingTexture();
    if (wingTex) this.regTex(wingTex);
    const wingMat = this.regMat(
      wingTex
        ? new THREE.MeshStandardMaterial({
            map: wingTex,
            alphaTest: 0.4,
            side: THREE.DoubleSide,
            roughness: 0.65,
            emissive: 0x3b1804,
            emissiveIntensity: 0.2,
          })
        : new THREE.MeshBasicMaterial({
            color: 0xf48b1c,
            side: THREE.DoubleSide,
          })
    );
    const bodyMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x1b1918, roughness: 0.8 }));

    const wingRGeo = this.regGeo(buildHorizontalWingPlane(0.115, 0.115, 0.0575, false));
    const wingLGeo = this.regGeo(buildHorizontalWingPlane(0.115, 0.115, -0.0575, true));
    const bodyGeo = this.regGeo(new THREE.CapsuleGeometry(0.0075, 0.05, 4, 6));
    bodyGeo.rotateX(Math.PI / 2);
    const headGeo = this.regGeo(new THREE.SphereGeometry(0.009, 6, 5));
    const antGeo = this.regGeo(new THREE.CylinderGeometry(0.0012, 0.0015, 0.032, 4));
    antGeo.translate(0, 0.016, 0);

    for (let i = 0; i < count; i++) {
      const sample = rng.pick(this.terrain.samples);
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(3, 18);
      const x = sample.x + Math.cos(a) * d;
      const z = sample.z + Math.sin(a) * d;
      const y = this.terrain.getHeight(x, z) + rng.range(0.7, 2.2);

      const g = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      g.add(body);
      const head = new THREE.Mesh(headGeo, bodyMat);
      head.position.set(0, 0.002, 0.035);
      g.add(head);
      for (const side of [-1, 1] as const) {
        const ant = new THREE.Mesh(antGeo, bodyMat);
        ant.position.set(side * 0.004, 0.006, 0.039);
        ant.rotation.set(0.85, 0, -side * 0.42);
        g.add(ant);
      }
      const wingL = new THREE.Mesh(wingLGeo, wingMat);
      wingL.position.set(-0.003, 0.004, 0);
      const wingR = new THREE.Mesh(wingRGeo, wingMat);
      wingR.position.set(0.003, 0.004, 0);
      g.add(wingL, wingR);

      g.position.set(x, y, z);
      this.group.add(g);

      this.butterflies.push({
        group: g,
        wingL,
        wingR,
        homeX: x,
        homeY: y,
        homeZ: z,
        phase: rng.range(0, Math.PI * 2),
        radius: rng.range(1.6, 4.2),
      });
    }
  }

  private isValidCattlePasture(x: number, z: number, placed: { x: number; z: number }[]): boolean {
    if (Math.abs(x) > this.spawnBound || Math.abs(z) > this.spawnBound) return false;
    if (this.distToPaving(x, z) <= 14) return false;
    if (!this.isClearOfDish(x, z, 36)) return false;
    if (this.getSlopeAt(x, z) >= 0.34) return false;
    if (this.terrain.isInsideWater(x, z, 4)) return false;
    for (const p of placed) {
      if (Math.hypot(x - p.x, z - p.z) < 4.8) return false;
    }
    return true;
  }

  private spawnDishCattle(count: number, rng: SeededRandom): void {
    const angusMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x1e1d1c, roughness: 0.88 }));
    const angusMuzzleMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x2e2b29, roughness: 0.56 }));
    const herefordCoatMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x6b3a22, roughness: 0.89 }));
    const herefordWhiteMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0xeae3d6, roughness: 0.91 }));
    const herefordMuzzleMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0xa67c72, roughness: 0.54 }));
    const hoofMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x211d1a, roughness: 0.58 }));
    const hornMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0xd5c9b0, roughness: 0.66 }));
    const eyeMat = this.regMat(new THREE.MeshStandardMaterial({ color: 0x151312, roughness: 0.35 }));

    const barrelGeo = this.regGeo(new THREE.CapsuleGeometry(0.46, 0.94, 6, 12));
    barrelGeo.scale(0.96, 1.04, 1.02);
    barrelGeo.rotateX(Math.PI / 2);

    const shoulderGeo = this.regGeo(new THREE.SphereGeometry(0.46, 10, 8));
    shoulderGeo.scale(0.94, 1.08, 0.92);

    const rumpGeo = this.regGeo(new THREE.SphereGeometry(0.45, 10, 8));
    rumpGeo.scale(0.96, 1.04, 0.96);

    const whiteBellyGeo = this.regGeo(new THREE.CapsuleGeometry(0.32, 0.84, 5, 8));
    whiteBellyGeo.scale(0.95, 0.68, 1.0);
    whiteBellyGeo.rotateX(Math.PI / 2);

    const dewlapGeo = this.regGeo(new THREE.BoxGeometry(0.11, 0.36, 0.28));
    const neckGeo = this.regGeo(new THREE.CylinderGeometry(0.22, 0.35, 0.64, 9));
    neckGeo.scale(0.86, 1.0, 1.1);
    const neckCrestGeo = this.regGeo(new THREE.BoxGeometry(0.14, 0.12, 0.52));

    const headGeo = this.regGeo(new THREE.BoxGeometry(0.31, 0.32, 0.44));
    const muzzleGeo = this.regGeo(new THREE.CylinderGeometry(0.115, 0.145, 0.26, 8));
    muzzleGeo.rotateX(Math.PI / 2);
    const earGeo = this.regGeo(new THREE.BoxGeometry(0.22, 0.085, 0.11));
    const hornGeo = this.regGeo(new THREE.ConeGeometry(0.036, 0.22, 6));
    hornGeo.translate(0, 0.11, 0);
    const eyeGeo = this.regGeo(new THREE.SphereGeometry(0.025, 6, 6));

    const fUpperGeo = this.regGeo(new THREE.CylinderGeometry(0.12, 0.075, 0.46, 7));
    fUpperGeo.translate(0, -0.22, 0);
    const hUpperGeo = this.regGeo(new THREE.CylinderGeometry(0.155, 0.082, 0.48, 7));
    hUpperGeo.translate(0, -0.23, 0);
    const lowerLegGeo = this.regGeo(new THREE.CylinderGeometry(0.068, 0.056, 0.42, 7));
    lowerLegGeo.translate(0, -0.2, 0);
    const hoofGeo = this.regGeo(new THREE.CylinderGeometry(0.062, 0.076, 0.095, 7));
    hoofGeo.translate(0, -0.048, 0.01);

    const tailGeo = this.regGeo(new THREE.CylinderGeometry(0.026, 0.042, 0.68, 6));
    tailGeo.translate(0, -0.34, 0);
    const tailSwitchGeo = this.regGeo(new THREE.ConeGeometry(0.062, 0.22, 6));
    tailSwitchGeo.rotateX(Math.PI);
    tailSwitchGeo.translate(0, -0.76, 0);

    // Pick 3 loose herd centers spaced around the Dish loop sectors.
    const samples = this.terrain.samples;
    const sectors: [number, number][] = [
      [0.04, 0.28],
      [0.32, 0.62],
      [0.66, 0.94],
    ];
    const placed: { x: number; z: number }[] = [];
    const herdCenters: { x: number; z: number }[] = [];

    for (const [tMin, tMax] of sectors) {
      let chosen: { x: number; z: number } | null = null;
      for (let attempt = 0; attempt < 90; attempt++) {
        const idx = Math.floor(rng.range(tMin, tMax) * (samples.length - 1));
        const s = samples[idx];
        const side = rng.next() > 0.5 ? 1 : -1;
        const off = rng.range(20, 46);
        const cx = s.x - s.tz * side * off;
        const cz = s.z + s.tx * side * off;
        if (this.isValidCattlePasture(cx, cz, herdCenters)) {
          chosen = { x: cx, z: cz };
          break;
        }
      }
      if (chosen) herdCenters.push(chosen);
    }

    const spawnPoints: { x: number; z: number }[] = [];
    for (let hIdx = 0; hIdx < herdCenters.length && spawnPoints.length < count; hIdx++) {
      const center = herdCenters[hIdx];
      const quota = Math.min(4, count - spawnPoints.length);
      for (let m = 0; m < quota; m++) {
        for (let attempt = 0; attempt < 45; attempt++) {
          const a = rng.range(0, Math.PI * 2);
          const r = m === 0 ? rng.range(0, 2.5) : rng.range(5.2, 18.0);
          const x = center.x + Math.cos(a) * r;
          const z = center.z + Math.sin(a) * r;
          if (this.isValidCattlePasture(x, z, placed)) {
            placed.push({ x, z });
            spawnPoints.push({ x, z });
            break;
          }
        }
      }
    }

    // Fallback search across all loop samples so we always spawn the full herd.
    for (let attempt = 0; attempt < 600 && spawnPoints.length < count; attempt++) {
      const s = rng.pick(samples);
      const a = rng.range(0, Math.PI * 2);
      const r = rng.range(16, 65);
      const x = s.x + Math.cos(a) * r;
      const z = s.z + Math.sin(a) * r;
      if (this.isValidCattlePasture(x, z, placed)) {
        placed.push({ x, z });
        spawnPoints.push({ x, z });
      }
    }

    for (let i = 0; i < spawnPoints.length; i++) {
      const { x, z } = spawnPoints[i];
      const isHereford = i % 2 === 1;
      const coatMat = isHereford ? herefordCoatMat : angusMat;
      const faceMat = isHereford ? herefordWhiteMat : angusMat;
      const bellyMat = isHereford ? herefordWhiteMat : angusMat;
      const muzzleMat = isHereford ? herefordMuzzleMat : angusMuzzleMat;
      const lowerLegMat = isHereford ? herefordWhiteMat : angusMat;

      const g = new THREE.Group();
      g.name = isHereford ? `HerefordCattle_${i}` : `BlackAngusCattle_${i}`;
      g.rotation.order = 'YXZ';

      const barrel = new THREE.Mesh(barrelGeo, coatMat);
      barrel.position.set(0, 1.22, -0.02);
      barrel.castShadow = true;
      g.add(barrel);

      const shoulder = new THREE.Mesh(shoulderGeo, coatMat);
      shoulder.position.set(0, 1.24, 0.56);
      shoulder.castShadow = true;
      g.add(shoulder);

      const rump = new THREE.Mesh(rumpGeo, coatMat);
      rump.position.set(0, 1.24, -0.58);
      rump.castShadow = true;
      g.add(rump);

      if (isHereford) {
        const belly = new THREE.Mesh(whiteBellyGeo, bellyMat);
        belly.position.set(0, 0.94, 0.05);
        g.add(belly);
      }

      const dewlap = new THREE.Mesh(dewlapGeo, bellyMat);
      dewlap.position.set(0, 0.93, 0.78);
      dewlap.rotation.x = 0.25;
      g.add(dewlap);

      // 4 sturdy legs with hooves (lower legs white on Herefords)
      const legs: ArticulatedLeg[] = [];
      const legSpecs = [
        { x: -0.28, y: 0.94, z: 0.56, isHind: false },
        { x: 0.28, y: 0.94, z: 0.56, isHind: false },
        { x: -0.3, y: 0.95, z: -0.58, isHind: true },
        { x: 0.3, y: 0.95, z: -0.58, isHind: true },
      ];
      for (const spec of legSpecs) {
        const hip = new THREE.Group();
        hip.position.set(spec.x, spec.y, spec.z);
        const upper = new THREE.Mesh(spec.isHind ? hUpperGeo : fUpperGeo, coatMat);
        upper.castShadow = true;
        if (spec.isHind) upper.rotation.x = 0.1;
        hip.add(upper);

        const knee = new THREE.Group();
        knee.position.set(0, spec.isHind ? -0.45 : -0.44, spec.isHind ? -0.045 : 0);
        const lower = new THREE.Mesh(lowerLegGeo, lowerLegMat);
        lower.castShadow = true;
        if (spec.isHind) lower.rotation.x = -0.08;
        knee.add(lower);

        const hoof = new THREE.Mesh(hoofGeo, hoofMat);
        hoof.position.set(0, -0.415, spec.isHind ? 0.032 : 0);
        knee.add(hoof);

        hip.add(knee);
        g.add(hip);
        legs.push({ hip, knee });
      }

      // Neck & head pivot sized so rx ~ 1.25 dips muzzle directly into golden grass (~0.2 m above ground).
      const neckPivot = new THREE.Group();
      neckPivot.position.set(0, 1.18, 0.66);
      g.add(neckPivot);

      const neck = new THREE.Mesh(neckGeo, coatMat);
      neck.position.set(0, 0.1, 0.26);
      neck.rotation.x = Math.PI / 2 - 0.32;
      neck.castShadow = true;
      neckPivot.add(neck);

      if (isHereford) {
        const crest = new THREE.Mesh(neckCrestGeo, herefordWhiteMat);
        crest.position.set(0, 0.27, 0.22);
        crest.rotation.x = -0.32;
        neckPivot.add(crest);
      }

      const head = new THREE.Mesh(headGeo, faceMat);
      head.position.set(0, 0.12, 0.68);
      head.rotation.x = 0.36;
      head.castShadow = true;
      neckPivot.add(head);

      const muzzle = new THREE.Mesh(muzzleGeo, muzzleMat);
      muzzle.position.set(0, 0.04, 0.94);
      muzzle.rotation.x = 0.36;
      neckPivot.add(muzzle);

      for (const side of [-1, 1] as const) {
        const eye = new THREE.Mesh(eyeGeo, eyeMat);
        eye.position.set(side * 0.155, 0.17, 0.72);
        neckPivot.add(eye);
      }

      const createEar = (side: -1 | 1): THREE.Group => {
        const ep = new THREE.Group();
        ep.position.set(side * 0.16, 0.23, 0.56);
        const ear = new THREE.Mesh(earGeo, coatMat);
        ear.position.set(side * 0.09, -0.02, 0);
        ear.rotation.z = -side * 0.22;
        ep.add(ear);
        return ep;
      };
      const earL = createEar(-1);
      const earR = createEar(1);
      neckPivot.add(earL, earR);

      // Optional short curved horns on ~1/3 of the herd
      if (i % 3 === 0) {
        for (const side of [-1, 1] as const) {
          const horn = new THREE.Mesh(hornGeo, hornMat);
          horn.position.set(side * 0.13, 0.28, 0.56);
          horn.rotation.set(0.32, 0, -side * 1.05);
          neckPivot.add(horn);
        }
      }

      // Swishing tail pivot
      const tailPivot = new THREE.Group();
      tailPivot.position.set(0, 1.38, -0.96);
      tailPivot.rotation.x = 0.14;
      const tail = new THREE.Mesh(tailGeo, coatMat);
      tailPivot.add(tail);
      const tailSwitch = new THREE.Mesh(tailSwitchGeo, isHereford ? herefordWhiteMat : hoofMat);
      tailPivot.add(tailSwitch);
      g.add(tailPivot);

      const yaw = rng.range(0, Math.PI * 2);
      const pitch = this.getForwardPitch(x, z, yaw, 0.9);
      g.position.set(x, this.terrain.getHeight(x, z) - 0.015, z);
      g.rotation.set(pitch, yaw, 0);
      this.group.add(g);

      this.cattle.push({
        group: g,
        neckPivot,
        earL,
        earR,
        tailPivot,
        legs,
        x,
        z,
        yaw,
        pitch,
        homeX: x,
        homeZ: z,
        walkPhase: rng.range(0, Math.PI * 2),
        grazePhase: rng.range(0, 20),
        behaviorTimer: rng.range(4, 14),
        isWalking: rng.next() > 0.72,
        targetYaw: yaw,
        earTwitchTimer: rng.range(1.5, 6),
        tailPhase: rng.range(0, Math.PI * 2),
      });
    }
  }

  public update(
    dt: number,
    elapsed: number,
    playerX: number,
    playerZ: number,
    isNightFactor: number,
    onHawkCry?: (pos?: THREE.Vector3) => void
  ): void {
    this.frameIndex++;

    // 1. Red-Tailed Hawks soaring overhead
    for (const h of this.hawks) {
      h.angle += h.speed * dt;
      const nx = h.centerX + Math.cos(h.angle) * h.radius;
      const nz = h.centerZ + Math.sin(h.angle) * h.radius;
      const tx = -Math.sin(h.angle) * Math.sign(h.speed);
      const tz = Math.cos(h.angle) * Math.sign(h.speed);
      const ny = h.altitude + Math.sin(elapsed * 0.6 + h.flapPhase) * 2.2;

      h.group.position.set(nx, ny, nz);
      h.group.rotation.y = Math.atan2(tx, tz);
      h.group.rotation.x = Math.cos(elapsed * 0.6 + h.flapPhase) * -0.05;
      h.group.rotation.z = -Math.sign(h.speed) * 0.24; // Bank into thermal turn

      // Shallow soaring dihedral with occasional measured wingbeats
      const flapping = Math.sin(elapsed * 0.7 + h.flapPhase) > 0.78;
      const wingLift = flapping ? Math.sin(elapsed * 8.2 + h.flapPhase) * 0.34 : 0.095;
      h.wingL.rotation.z = -wingLift;
      h.wingR.rotation.z = wingLift;
    }

    if (this.hawks.length > 0 && isNightFactor < 0.4) {
      this.hawkCallTimer -= dt;
      if (this.hawkCallTimer <= 0) {
        this.hawkCallTimer = 28 + Math.random() * 25;
        const caller = this.hawks[this.hawkCryIndex % this.hawks.length];
        this.hawkCryIndex++;
        onHawkCry?.(caller.group.position);
      }
    }

    // 2. Mule Deer grazing, alert head-up & articulated trot away (throttled > 140m)
    for (let i = 0; i < this.deer.length; i++) {
      const d = this.deer[i];
      const dx = d.x - playerX;
      const dz = d.z - playerZ;
      const distSq = dx * dx + dz * dz;
      const isFar = distSq > GROUND_THROTTLE_DIST_SQ;
      if (isFar && ((this.frameIndex + i) & 3) !== 0) continue;

      const stepDt = isFar ? Math.min(0.2, dt * 4) : dt;
      const dist = Math.sqrt(distSq);

      if (dist < 11) {
        d.fleeTimer = 3.2;
      }

      if (d.fleeTimer > 0) {
        d.fleeTimer -= stepDt;
        d.yaw = Math.atan2(dx, dz);
        const speed = 5.4;
        const nx = THREE.MathUtils.clamp(d.x + Math.sin(d.yaw) * speed * stepDt, -this.moveBound, this.moveBound);
        const nz = THREE.MathUtils.clamp(d.z + Math.cos(d.yaw) * speed * stepDt, -this.moveBound, this.moveBound);
        if (!this.terrain.isInsideWater(nx, nz, 2)) {
          d.x = nx;
          d.z = nz;
        }
        d.walkPhase += stepDt * 11;
        d.neckPivot.rotation.x += (0.0 - d.neckPivot.rotation.x) * Math.min(1, stepDt * 6);
        const swing = Math.sin(d.walkPhase);
        d.legs[0].hip.rotation.x = swing * 0.52;
        d.legs[0].knee.rotation.x = Math.max(0, -swing) * 0.55;
        d.legs[1].hip.rotation.x = -swing * 0.52;
        d.legs[1].knee.rotation.x = Math.max(0, swing) * 0.55;
        d.legs[2].hip.rotation.x = -swing * 0.48;
        d.legs[2].knee.rotation.x = -Math.max(0, swing) * 0.45;
        d.legs[3].hip.rotation.x = swing * 0.48;
        d.legs[3].knee.rotation.x = -Math.max(0, -swing) * 0.45;
      } else {
        d.grazePhase += stepDt;
        const damp = Math.pow(0.85, Math.min(4, stepDt * 60));
        for (const leg of d.legs) {
          leg.hip.rotation.x *= damp;
          leg.knee.rotation.x *= damp;
        }
        if (dist < 18) {
          d.neckPivot.rotation.x += (0.04 - d.neckPivot.rotation.x) * Math.min(1, stepDt * 4);
          d.earL.rotation.x = 0.34;
          d.earR.rotation.x = 0.34;
        } else {
          const targetPitch = Math.sin(d.grazePhase * 0.7) > 0 ? 1.05 : 0.14;
          d.neckPivot.rotation.x += (targetPitch - d.neckPivot.rotation.x) * Math.min(1, stepDt * 2);
          const twitch = Math.sin(d.grazePhase * 2.9) > 0.94 ? 0.25 : 0;
          d.earL.rotation.x = 0.24 + twitch;
          d.earR.rotation.x = 0.24 - twitch * 0.6;
        }
      }

      const targetSlope = this.getForwardPitch(d.x, d.z, d.yaw, 0.6);
      d.pitch += (targetSlope - d.pitch) * Math.min(1, stepDt * 6);
      d.group.position.set(d.x, this.terrain.getHeight(d.x, d.z), d.z);
      d.group.rotation.set(d.pitch, d.yaw, 0);
    }

    // 3. Wild Turkeys strutting & pecking (throttled > 140m)
    for (let i = 0; i < this.turkeys.length; i++) {
      const t = this.turkeys[i];
      const dx = t.x - playerX;
      const dz = t.z - playerZ;
      const distSq = dx * dx + dz * dz;
      const isFar = distSq > GROUND_THROTTLE_DIST_SQ;
      if (isFar && ((this.frameIndex + i) & 3) !== 0) continue;

      const stepDt = isFar ? Math.min(0.2, dt * 4) : dt;
      t.phase += stepDt;
      const dist = Math.sqrt(distSq);
      const speed = dist < 8 ? 3.2 : 0.62;
      if (dist < 8) {
        t.yaw = Math.atan2(dx, dz);
      } else {
        t.yaw += Math.sin(t.phase * 0.6) * stepDt * 0.5;
      }
      const nx = THREE.MathUtils.clamp(t.x + Math.sin(t.yaw) * speed * stepDt, -this.moveBound, this.moveBound);
      const nz = THREE.MathUtils.clamp(t.z + Math.cos(t.yaw) * speed * stepDt, -this.moveBound, this.moveBound);
      if (!this.terrain.isInsideWater(nx, nz, 1.5)) {
        t.x = nx;
        t.z = nz;
      }
      const legStride = Math.sin(t.phase * (dist < 8 ? 14 : 5.5)) * (dist < 8 ? 0.55 : 0.34);
      t.legL.rotation.x = legStride;
      t.legR.rotation.x = -legStride;
      t.headPivot.rotation.x = dist < 8 ? 0.05 : Math.max(0, Math.sin(t.phase * 3.5)) * 0.68;

      const targetSlope = this.getForwardPitch(t.x, t.z, t.yaw, 0.35);
      t.pitch += (targetSlope - t.pitch) * Math.min(1, stepDt * 6);
      t.group.position.set(t.x, this.terrain.getHeight(t.x, t.z), t.z);
      t.group.rotation.set(t.pitch, t.yaw, 0);
    }

    // 4. Monarch Butterflies fluttering (sleep/hide at night)
    const showButterflies = isNightFactor < 0.6;
    for (const b of this.butterflies) {
      b.group.visible = showButterflies;
      if (!showButterflies) continue;
      b.phase += dt * 1.4;
      const bx = b.homeX + Math.cos(b.phase) * b.radius;
      const bz = b.homeZ + Math.sin(b.phase * 1.3) * b.radius;
      const by = b.homeY + Math.sin(b.phase * 2.7) * 0.45;
      b.group.position.set(bx, by, bz);
      b.group.rotation.set(0.18, -b.phase, 0);
      const flap = Math.sin(elapsed * 18 + b.phase) * 0.92;
      b.wingL.rotation.z = -flap;
      b.wingR.rotation.z = flap;
    }

    // 5. Stanford Dish ambient grazing cattle (throttled > 140m)
    for (let i = 0; i < this.cattle.length; i++) {
      const c = this.cattle[i];
      const dx = c.x - playerX;
      const dz = c.z - playerZ;
      const distSq = dx * dx + dz * dz;
      const isFar = distSq > GROUND_THROTTLE_DIST_SQ;
      if (isFar && ((this.frameIndex + i) & 3) !== 0) continue;

      const stepDt = isFar ? Math.min(0.2, dt * 4) : dt;
      c.grazePhase += stepDt;
      c.tailPhase += stepDt;
      c.behaviorTimer -= stepDt;
      c.earTwitchTimer -= stepDt;

      if (c.behaviorTimer <= 0) {
        c.isWalking = !c.isWalking;
        c.behaviorTimer = c.isWalking ? 4.5 + ((i * 1.7 + elapsed) % 5) : 9 + ((i * 2.3 + elapsed) % 9);
        const homeDx = c.homeX - c.x;
        const homeDz = c.homeZ - c.z;
        const homeDist = Math.hypot(homeDx, homeDz);
        if (homeDist > 10) {
          c.targetYaw = Math.atan2(homeDx, homeDz) + Math.sin(elapsed + i) * 0.45;
        } else {
          c.targetYaw = c.yaw + Math.sin(elapsed * 0.9 + i * 2.1) * 1.4;
        }
      }

      if (c.isWalking) {
        let diff = c.targetYaw - c.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        c.yaw += diff * Math.min(1, stepDt * 0.9);

        const speed = 0.34;
        const nx = c.x + Math.sin(c.yaw) * speed * stepDt;
        const nz = c.z + Math.cos(c.yaw) * speed * stepDt;
        const canStep =
          Math.abs(nx) < this.moveBound &&
          Math.abs(nz) < this.moveBound &&
          this.distToPaving(nx, nz) > 12 &&
          this.isClearOfDish(nx, nz, 36) &&
          this.getSlopeAt(nx, nz) < 0.36 &&
          !this.terrain.isInsideWater(nx, nz, 4);
        if (canStep) {
          c.x = nx;
          c.z = nz;
          c.walkPhase += stepDt * 2.5;
          const sw = Math.sin(c.walkPhase);
          c.legs[0].hip.rotation.x = sw * 0.2;
          c.legs[0].knee.rotation.x = Math.max(0, -sw) * 0.22;
          c.legs[1].hip.rotation.x = -sw * 0.2;
          c.legs[1].knee.rotation.x = Math.max(0, sw) * 0.22;
          c.legs[2].hip.rotation.x = -sw * 0.18;
          c.legs[2].knee.rotation.x = -Math.max(0, sw) * 0.18;
          c.legs[3].hip.rotation.x = sw * 0.18;
          c.legs[3].knee.rotation.x = -Math.max(0, -sw) * 0.18;
        } else {
          c.isWalking = false;
          c.targetYaw = c.yaw + Math.PI * 0.75;
        }
      } else {
        const damp = Math.pow(0.9, Math.min(4, stepDt * 60));
        for (const leg of c.legs) {
          leg.hip.rotation.x *= damp;
          leg.knee.rotation.x *= damp;
        }
      }

      // Calm grazing head nod (raises head briefly when hiker approaches closely)
      const dist = Math.sqrt(distSq);
      let desiredNeckPitch = 0.06;
      if (dist < 16) {
        desiredNeckPitch = -0.18;
      } else if (!c.isWalking) {
        const chewNod = Math.sin(c.grazePhase * 2.1) * 0.08;
        desiredNeckPitch = Math.sin(c.grazePhase * 0.28) > -0.62 ? 1.18 + chewNod : 0.08;
      }
      c.neckPivot.rotation.x += (desiredNeckPitch - c.neckPivot.rotation.x) * Math.min(1, stepDt * 2.1);

      // Occasional independent ear twitch
      if (c.earTwitchTimer <= 0) {
        c.earTwitchTimer = 2.4 + ((i * 1.9 + c.grazePhase) % 4.5);
      }
      const twitchBurst = c.earTwitchTimer < 0.35 ? Math.sin(elapsed * 28 + i) * 0.28 : 0;
      c.earL.rotation.y = twitchBurst;
      c.earR.rotation.y = -twitchBurst * 0.7;

      // Lazy tail swish with periodic fly-shoo flick
      const flick = Math.sin(c.tailPhase * 0.55) > 0.85 ? 2.4 : 1.0;
      c.tailPivot.rotation.z = Math.sin(c.tailPhase * 2.1 * flick) * (0.22 * flick);
      c.tailPivot.rotation.x = 0.14 + Math.cos(c.tailPhase * 1.4) * 0.06;

      const targetSlope = this.getForwardPitch(c.x, c.z, c.yaw, 0.9);
      c.pitch += (targetSlope - c.pitch) * Math.min(1, stepDt * 5);
      c.group.position.set(c.x, this.terrain.getHeight(c.x, c.z) - 0.015, c.z);
      c.group.rotation.set(c.pitch, c.yaw, 0);
    }
  }

  /** Finds wildlife currently centered in the hiker's Binoculars view (zero allocations on miss). */
  public findSpottedInView(camera: THREE.PerspectiveCamera): SpottedWildlifeTarget | null {
    camera.getWorldPosition(this.tmpCamPos);
    camera.getWorldDirection(this.tmpCamDir);

    let bestSpecies: WildlifeSpecies | null = null;
    let bestPos: THREE.Vector3 | null = null;
    let bestDist = 0;
    let bestScore = -1;

    const test = (species: WildlifeSpecies, pos: THREE.Vector3, maxDist: number, coneCos: number) => {
      this.tmpToTarget.subVectors(pos, this.tmpCamPos);
      const dist = this.tmpToTarget.length();
      if (dist > maxDist || dist < 1.5) return;
      this.tmpToTarget.divideScalar(dist);
      const dot = this.tmpCamDir.dot(this.tmpToTarget);
      if (dot >= coneCos && dot > bestScore) {
        bestScore = dot;
        bestSpecies = species;
        bestPos = pos;
        bestDist = dist;
      }
    };

    for (let i = 0; i < this.hawks.length; i++) {
      test('red-tailed-hawk', this.hawks[i].group.position, 170, 0.975);
    }
    for (let i = 0; i < this.deer.length; i++) {
      test('mule-deer', this.deer[i].group.position, 110, 0.982);
    }
    for (let i = 0; i < this.turkeys.length; i++) {
      test('wild-turkey', this.turkeys[i].group.position, 80, 0.985);
    }
    for (let i = 0; i < this.butterflies.length; i++) {
      const b = this.butterflies[i];
      if (b.group.visible) {
        test('monarch-butterfly', b.group.position, 28, 0.985);
      }
    }

    if (!bestSpecies || !bestPos) return null;
    return {
      species: bestSpecies,
      displayName: SPECIES_LABELS[bestSpecies],
      position: (bestPos as THREE.Vector3).clone(),
      distanceMeters: bestDist,
    };
  }

  public dispose(): void {
    for (const geo of this.sharedGeos) geo.dispose();
    for (const mat of this.sharedMats) mat.dispose();
    for (const tex of this.sharedTexs) tex.dispose();
    this.sharedGeos.length = 0;
    this.sharedMats.length = 0;
    this.sharedTexs.length = 0;
    this.hawks.length = 0;
    this.deer.length = 0;
    this.turkeys.length = 0;
    this.butterflies.length = 0;
    this.cattle.length = 0;
    this.group.clear();
  }
}
