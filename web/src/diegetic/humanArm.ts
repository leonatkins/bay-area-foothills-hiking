import * as THREE from 'three';
import { materialLibrary } from '../world/materialLibrary';

interface LoftRing {
  center: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  rx: number;
  ry: number;
  v: number;
  /** Optional radial sculpting multiplier given angle theta in [0, 2*PI) (+right=0, +up=PI/2). */
  sculpt?: (theta: number) => number;
  /** Optional vertex color tint (linear-friendly multiplier around ~1.0). */
  tint?: (theta: number, out: THREE.Color) => void;
}

/** Ensures a smooth right-handed orthonormal cross-section frame where cross(right, up) = tangent. */
function makeFrame(tangent: THREE.Vector3, upHint: THREE.Vector3): { right: THREE.Vector3; up: THREE.Vector3 } {
  const t = tangent.clone().normalize();
  const r = new THREE.Vector3().crossVectors(upHint, t);
  if (r.lengthSq() < 1e-6) {
    r.crossVectors(new THREE.Vector3(1, 0, 0), t);
  }
  r.normalize();
  const u = new THREE.Vector3().crossVectors(t, r).normalize();
  return { right: r, up: u };
}

/** Quintic C2-smooth interpolation (zero 1st & 2nd derivative at endpoints) for kink-free limbs. */
function smootherstep(x: number, edge0: number, edge1: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Builds a single seamless, smooth-normal, welded indexed loft mesh from cross-section rings
 * with optional start/end rounded caps, welded 360° seam normals, and per-vertex shading.
 */
function loftRings(
  rings: LoftRing[],
  radialSegs: number,
  capStart = false,
  capEnd = false
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const tmpColor = new THREE.Color(1, 1, 1);
  const p = new THREE.Vector3();

  for (let i = 0; i < rings.length; i++) {
    const ring = rings[i];
    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const theta = u * Math.PI * 2;
      const mod = ring.sculpt ? ring.sculpt(theta) : 1;
      const cx = Math.cos(theta) * ring.rx * mod;
      const cy = Math.sin(theta) * ring.ry * mod;
      p.copy(ring.center).addScaledVector(ring.right, cx).addScaledVector(ring.up, cy);
      positions.push(p.x, p.y, p.z);
      uvs.push(u, ring.v);

      tmpColor.setRGB(1, 1, 1);
      if (ring.tint) ring.tint(theta, tmpColor);
      colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  if (capStart) {
    const first = rings[0];
    const centerIdx = positions.length / 3;
    positions.push(first.center.x, first.center.y, first.center.z);
    uvs.push(0.5, first.v);
    colors.push(0.95, 0.9, 0.88);
    for (let j = 0; j < radialSegs; j++) {
      indices.push(centerIdx, j + 1, j);
    }
  }

  if (capEnd) {
    const lastIdx = rings.length - 1;
    const last = rings[lastIdx];
    const base = lastIdx * stride;
    const centerIdx = positions.length / 3;
    positions.push(last.center.x, last.center.y, last.center.z);
    uvs.push(0.5, last.v);
    colors.push(1.03, 0.94, 0.92);
    for (let j = 0; j < radialSegs; j++) {
      indices.push(centerIdx, base + j, base + j + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Seamlessly average normals across the u=0 / u=1 wrap column so zero shading crease appears
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < rings.length; i++) {
    const i0 = i * stride;
    const i1 = i0 + radialSegs;
    const nx = norm.getX(i0) + norm.getX(i1);
    const ny = norm.getY(i0) + norm.getY(i1);
    const nz = norm.getZ(i0) + norm.getZ(i1);
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-6) {
      const inv = 1 / len;
      norm.setXYZ(i0, nx * inv, ny * inv, nz * inv);
      norm.setXYZ(i1, nx * inv, ny * inv, nz * inv);
    }
  }
  norm.needsUpdate = true;

  return geo;
}

interface ProceduralSkinMaps {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

let cachedSkinMaps: ProceduralSkinMaps | null = null;

/** Deterministic fast hash for tileable procedural epidermal pores & Langer lines. */
function hash2i(x: number, y: number, mask: number): number {
  let n = Math.imul((x & mask) + Math.imul(y & mask, 374761393), 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoiseTile(u: number, v: number, period: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const m = period - 1;
  const a = hash2i(ix, iy, m);
  const b = hash2i(ix + 1, iy, m);
  const c = hash2i(ix, iy + 1, m);
  const d = hash2i(ix + 1, iy + 1, m);
  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
}

/**
 * Generates a tileable 256×256 procedural human skin pore, Langer-line micro-crease,
 * capillary/melanin tonal variation, tangent-space normal, and matte roughness texture set.
 * Safely guarded for headless Node environments without canvas/DOM.
 */
function getProceduralSkinMaps(): ProceduralSkinMaps | null {
  if (cachedSkinMaps) return cachedSkinMaps;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;

  const size = 256;
  const albCanvas = document.createElement('canvas');
  const normCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  albCanvas.width = normCanvas.width = roughCanvas.width = size;
  albCanvas.height = normCanvas.height = roughCanvas.height = size;

  const albCtx = albCanvas.getContext?.('2d');
  const normCtx = normCanvas.getContext?.('2d');
  const roughCtx = roughCanvas.getContext?.('2d');
  if (!albCtx || !normCtx || !roughCtx) return null;

  const albImg = albCtx.createImageData(size, size);
  const normImg = normCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Broad organic dermal capillary/melanin mottling + fine Langer diamond micro-lines + pores
      const mottle = valueNoiseTile(u, v, 8) * 0.65 + valueNoiseTile(u, v, 16) * 0.35;
      const microGrain = valueNoiseTile(u, v, 32) * 0.55 + valueNoiseTile(u, v, 64) * 0.45;
      const poreField = hash2i(x, y, 255);
      const poreDip = poreField > 0.945 ? (poreField - 0.945) / 0.055 : 0;

      // Cross-hatched Langer skin tension lines + subtle transverse knuckle micro-folds
      const diagA = Math.abs(Math.sin((u * 14 + v * 10 + mottle * 0.45) * Math.PI));
      const diagB = Math.abs(Math.sin((u * 12 - v * 14 + microGrain * 0.35) * Math.PI));
      const langer = Math.pow(Math.min(diagA, diagB), 0.35);
      const transverse = Math.pow(Math.abs(Math.sin((v * 18 + mottle * 0.4) * Math.PI)), 0.45);
      const crease = 1 - (0.14 * (1 - langer) + 0.08 * (1 - transverse) + 0.28 * poreDip);

      const h = 0.5 + (microGrain - 0.5) * 0.32 - (1 - crease) * 0.68;
      height[y * size + x] = h;

      // Natural sunlit California hiker skin tone (rich matte warm tan w/ subsurface depth, zero waxy plastic!)
      const warmShift = (mottle - 0.5) * 30;
      const freckle = microGrain > 0.79 ? (microGrain - 0.79) * 92 : 0;
      const shade = 0.84 + 0.16 * crease;
      const r = THREE.MathUtils.clamp(Math.round((196 + warmShift * 0.98 - freckle * 0.72) * shade), 0, 255);
      const g = THREE.MathUtils.clamp(Math.round((146 + warmShift * 0.58 - freckle * 0.95) * shade), 0, 255);
      const b = THREE.MathUtils.clamp(Math.round((114 + warmShift * 0.36 - freckle * 1.15) * shade), 0, 255);

      const idx = (y * size + x) * 4;
      albImg.data[idx] = r;
      albImg.data[idx + 1] = g;
      albImg.data[idx + 2] = b;
      albImg.data[idx + 3] = 255;

      // Matte epidermal roughness: ~0.80-0.92 (drier in pores/creases, soft matte living skin)
      const roughVal = THREE.MathUtils.clamp(
        Math.round((0.81 + (1 - crease) * 0.14 + (0.5 - microGrain) * 0.08) * 255),
        190,
        246
      );
      roughImg.data[idx] = roughVal;
      roughImg.data[idx + 1] = roughVal;
      roughImg.data[idx + 2] = roughVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  // Convert tileable heightfield into a crisp tangent-space micro-bump normal map
  const strength = 4.2;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) & 255;
    const yp = (y + 1) & 255;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) & 255;
      const xp = (x + 1) & 255;
      const dx = (height[y * size + xp] - height[y * size + xm]) * strength;
      const dy = (height[yp * size + x] - height[ym * size + x]) * strength;
      const invLen = 1 / Math.hypot(dx, dy, 1);
      const idx = (y * size + x) * 4;
      normImg.data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      normImg.data[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      normImg.data[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      normImg.data[idx + 3] = 255;
    }
  }

  albCtx.putImageData(albImg, 0, 0);
  normCtx.putImageData(normImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const setup = (c: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 5);
    tex.anisotropy = 4;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  cachedSkinMaps = {
    map: setup(albCanvas, true),
    normalMap: setup(normCanvas, false),
    roughnessMap: setup(roughCanvas, false),
  };
  return cachedSkinMaps;
}

let cachedSleeveMaps: ProceduralSkinMaps | null = null;

/**
 * Generates a tileable 256×256 procedural woven olive-sage cotton/canvas twill + subtle
 * longitudinal sleeve-crease normal & matte roughness map so sleeves read as real outdoor cloth.
 */
function getProceduralSleeveMaps(): ProceduralSkinMaps | null {
  if (cachedSleeveMaps) return cachedSleeveMaps;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;

  const size = 256;
  const albCanvas = document.createElement('canvas');
  const normCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  albCanvas.width = normCanvas.width = roughCanvas.width = size;
  albCanvas.height = normCanvas.height = roughCanvas.height = size;

  const albCtx = albCanvas.getContext?.('2d');
  const normCtx = normCanvas.getContext?.('2d');
  const roughCtx = roughCanvas.getContext?.('2d');
  if (!albCtx || !normCtx || !roughCtx) return null;

  const albImg = albCtx.createImageData(size, size);
  const normImg = normCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Crisp 2x2 cotton canvas twill weave + organic thread slubbing + longitudinal drape creases
      const warp = Math.sin(u * Math.PI * 128);
      const weft = Math.sin(v * Math.PI * 128);
      const twill = Math.sin((u * 64 + v * 64) * Math.PI);
      const weave = 0.5 + 0.24 * warp * weft + 0.18 * twill;
      const slub = (valueNoiseTile(u, v, 16) - 0.5) * 0.22;
      const longCrease =
        Math.sin((u * 6 + valueNoiseTile(u, v, 8) * 0.9) * Math.PI * 2) * 0.22 +
        Math.cos((v * 4 - u * 2) * Math.PI * 2) * 0.10;
      const h = weave * 0.62 + slub + longCrease * 0.38;
      height[y * size + x] = h;

      // Rich weathered Bay Area olive-sage field canvas with subtle thread variation
      const tone = 0.84 + 0.24 * weave + slub * 0.5 + longCrease * 0.14;
      const r = THREE.MathUtils.clamp(Math.round(112 * tone), 0, 255);
      const g = THREE.MathUtils.clamp(Math.round(126 * tone), 0, 255);
      const b = THREE.MathUtils.clamp(Math.round(94 * tone), 0, 255);
      const idx = (y * size + x) * 4;
      albImg.data[idx] = r;
      albImg.data[idx + 1] = g;
      albImg.data[idx + 2] = b;
      albImg.data[idx + 3] = 255;

      const roughVal = THREE.MathUtils.clamp(Math.round((0.88 + (1 - weave) * 0.10) * 255), 210, 252);
      roughImg.data[idx] = roughVal;
      roughImg.data[idx + 1] = roughVal;
      roughImg.data[idx + 2] = roughVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  const strength = 4.2;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) & 255;
    const yp = (y + 1) & 255;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) & 255;
      const xp = (x + 1) & 255;
      const dx = (height[y * size + xp] - height[y * size + xm]) * strength;
      const dy = (height[yp * size + x] - height[ym * size + x]) * strength;
      const invLen = 1 / Math.hypot(dx, dy, 1);
      const idx = (y * size + x) * 4;
      normImg.data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      normImg.data[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      normImg.data[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      normImg.data[idx + 3] = 255;
    }
  }

  albCtx.putImageData(albImg, 0, 0);
  normCtx.putImageData(normImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const setup = (c: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 5);
    tex.anisotropy = 4;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  cachedSleeveMaps = {
    map: setup(albCanvas, true),
    normalMap: setup(normCanvas, false),
    roughnessMap: setup(roughCanvas, false),
  };
  return cachedSleeveMaps;
}

function createSkinMaterial(): THREE.MeshStandardMaterial {
  const proc = getProceduralSkinMaps();
  if (proc) {
    return new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: proc.map,
      normalMap: proc.normalMap,
      normalScale: new THREE.Vector2(0.88, 0.88),
      roughnessMap: proc.roughnessMap,
      roughness: 0.96, // multiplied by roughnessMap (~0.81..0.92) -> authentic matte living skin
      metalness: 0.0,
      vertexColors: true,
    });
  }
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return new THREE.MeshStandardMaterial({
      color: 0xc49272,
      roughness: 0.82,
      metalness: 0.0,
      vertexColors: true,
    });
  }
  const skinPBR = materialLibrary.getSkin();
  return new THREE.MeshStandardMaterial({
    color: 0xdfb696,
    map: skinPBR.map,
    normalMap: skinPBR.normalMap,
    normalScale: new THREE.Vector2(0.66, 0.66),
    roughnessMap: skinPBR.roughnessMap,
    roughness: 0.84,
    metalness: 0.0,
    vertexColors: true,
  });
}

function createNailMaterial(): THREE.MeshStandardMaterial {
  // Subtle translucent warm natural nailbed (#d9a994) — never bright chalk-white stickers!
  return new THREE.MeshStandardMaterial({
    color: 0xd9a994,
    roughness: 0.44,
    metalness: 0.0,
    vertexColors: true,
  });
}

function createSleeveMaterial(): THREE.MeshStandardMaterial {
  const proc = getProceduralSleeveMaps();
  if (proc) {
    return new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: proc.map,
      normalMap: proc.normalMap,
      normalScale: new THREE.Vector2(1.48, 1.48),
      roughnessMap: proc.roughnessMap,
      roughness: 0.98,
      metalness: 0.0,
      vertexColors: true,
    });
  }
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return new THREE.MeshStandardMaterial({
      color: 0x6f7c5b,
      roughness: 0.94,
      metalness: 0.0,
      vertexColors: true,
    });
  }
  const sleevePBR = materialLibrary.getCanvasFabric();
  return new THREE.MeshStandardMaterial({
    color: 0xc4d0b2,
    map: sleevePBR.map,
    normalMap: sleevePBR.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughness: 0.94,
    metalness: 0.0,
    vertexColors: true,
  });
}

/** Smoothly samples a CatmullRomCurve3 along `rings` steps for natural finger/limb taper. */
interface FingerSpec {
  base: THREE.Vector3;
  joints: THREE.Vector3[]; // 3 distal points: PIP, DIP, TIP
  baseRx: number;
  baseRy: number;
  upHint: THREE.Vector3;
  hasNail?: boolean;
  nailScale?: number;
  /** Optional proximal embed depth (m) into the palm for a flush flared metacarpal root collar. */
  rootEmbed?: number;
  /** Optional custom unit direction for the embedded metacarpal root inside the palm. */
  rootDir?: THREE.Vector3;
}

/**
 * Builds a single continuous 28-ring lofted anatomical finger with a deeply seated, sleek
 * metacarpal root collar (keeps adjacent fingers cleanly separated), natural PIP/DIP knuckle
 * contour highlights, soft volar fingertip pad, and conforming natural translucent fingernail.
 */
function buildFinger(
  spec: FingerSpec,
  skinMat: THREE.MeshStandardMaterial,
  nailMat: THREE.MeshStandardMaterial,
  parent: THREE.Group
): THREE.Vector3 {
  const curve = new THREE.CatmullRomCurve3([spec.base, ...spec.joints], false, 'catmullrom', 0.45);
  const steps = 28;
  const rings: LoftRing[] = [];
  const frames: { right: THREE.Vector3; up: THREE.Vector3 }[] = [];
  let prevUp = spec.upHint.clone().normalize();
  const startTangent = curve.getTangent(0).normalize();
  const startFrame = makeFrame(startTangent, prevUp);
  let lastFrame = startFrame;

  const evalFingerTint = (theta: number, jointWarm: number, cleftShade: number, out: THREE.Color) => {
    const dorsal = Math.max(0, Math.sin(theta));
    const sideAO = Math.abs(Math.cos(theta)) * cleftShade;
    const shadowSide = Math.max(0, -Math.sin(theta)) * 0.14;
    const warm = jointWarm * (0.45 + 0.55 * dorsal);
    const dorsalHighlight = dorsal * jointWarm * 0.16;
    out.setRGB(
      1.0 + warm * 0.72 + dorsalHighlight - shadowSide - sideAO,
      0.955 - warm * 0.18 + dorsalHighlight * 0.45 - shadowSide - sideAO * 1.06,
      0.92 - warm * 0.28 - shadowSide * 0.9 - sideAO * 1.12
    );
  };

  // Prepend 4 sleek embedded metacarpal root rings deep inside the palm so each finger merges
  // smoothly into the palm without puffing upward dorsally or fusing with neighboring fingers.
  const rootEmbed = spec.rootEmbed ?? 0.017;
  const rootDir = spec.rootDir
    ? spec.rootDir.clone().normalize()
    : startTangent.clone().negate();
  const rootSteps = 4;
  for (let k = rootSteps; k >= 1; k--) {
    const frac = k / rootSteps; // 1 = deepest inside palm, -> 0 at spec.base
    const dist = rootEmbed * frac;
    const flareEase = smootherstep(frac, 0, 1);
    const rx = spec.baseRx * (1.06 + 0.16 * flareEase);
    const ry = spec.baseRy * (1.02 + 0.05 * flareEase);
    rings.push({
      center: spec.base.clone().addScaledVector(rootDir, dist),
      right: startFrame.right,
      up: startFrame.up,
      rx,
      ry,
      v: -frac * 0.08,
      sculpt: (theta) => 1 + 0.03 * Math.cos(4 * theta),
      tint: (theta, out) => evalFingerTint(theta, 0.03 * (1 - frac), 0.045 * (1 - frac), out),
    });
  }

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const center = curve.getPoint(t);
    const tangent = curve.getTangent(t).normalize();
    const frame = makeFrame(tangent, prevUp);
    prevUp = frame.up.clone();
    lastFrame = frame;
    frames.push(frame);

    // Sleek C2 root taper into proximal phalanx + subtle sculpted PIP/DIP knuckle contours
    const rootFlare = 1 - smootherstep(t, 0.0, 0.18);
    const rootMulX = 1 + 0.06 * rootFlare;
    const rootMulY = 1 + 0.02 * rootFlare;
    const pipSwell = 0.068 * Math.exp(-(((t - 0.42) / 0.12) ** 2));
    const dipSwell = 0.050 * Math.exp(-(((t - 0.72) / 0.115) ** 2));
    const tipRound = t > 0.87 ? Math.sqrt(Math.max(0.05, 1 - ((t - 0.87) / 0.135) ** 2)) : 1.0;
    const linearTaper = 1 - t * 0.27;
    const scale = (linearTaper + pipSwell + dipSwell) * tipRound;

    // Slightly flatter dorsal nail bed near tip, warm rosy-terracotta knuckle & fingertip modulation
    const flatNail = 1 - smootherstep(t, 0.74, 0.98) * 0.12;
    const knuckleBlush =
      Math.exp(-(((t - 0.42) / 0.11) ** 2)) * 0.095 +
      Math.exp(-(((t - 0.72) / 0.105) ** 2)) * 0.068;
    const tipBlush = smootherstep(t, 0.78, 1.0) * 0.13;
    const cleftAO = (1 - smootherstep(t, 0.05, 0.48)) * 0.09;

    rings.push({
      center,
      right: frame.right,
      up: frame.up,
      rx: spec.baseRx * scale * rootMulX,
      ry: spec.baseRy * scale * rootMulY * flatNail,
      v: t * 0.45,
      sculpt: (theta) => {
        const s = Math.sin(theta);
        const volarPad =
          s < 0 && t > 0.72
            ? 1 + 0.13 * (-s) * Math.sin(((t - 0.72) / 0.28) * Math.PI)
            : 1;
        const squaring = 1 + 0.036 * Math.cos(4 * theta) * (1 - t * 0.5);
        return volarPad * squaring;
      },
      tint: (theta, out) => evalFingerTint(theta, knuckleBlush + tipBlush, cleftAO, out),
    });
  }

  const fingerGeo = loftRings(rings, 18, true, true);
  const fingerMesh = new THREE.Mesh(fingerGeo, skinMat);
  parent.add(fingerMesh);

  // Conforming saddle-curved natural translucent fingernail on the dorsal (+up) side of distal phalanx
  if (spec.hasNail !== false) {
    const nailLenSegs = 6;
    const nailWidSegs = 6;
    const nailPos: number[] = [];
    const nailCol: number[] = [];
    const nailIdx: number[] = [];
    const nScale = spec.nailScale ?? 1.0;

    for (let i = 0; i <= nailLenSegs; i++) {
      const u = i / nailLenSegs; // 0 = cuticle, 1 = free edge
      const t = 0.78 + u * 0.185;
      const center = curve.getPoint(t);
      const frameIdx = Math.min(frames.length - 1, Math.round(t * steps));
      const frame = frames[frameIdx];
      const tipRound = t > 0.87 ? Math.sqrt(Math.max(0.18, 1 - ((t - 0.87) / 0.135) ** 2)) : 1.0;
      const halfAngle = (0.58 - Math.abs(u - 0.48) * 0.18) * nScale;
      const scaleN = (1 - t * 0.27 + 0.035) * tipRound;
      const rx = spec.baseRx * scaleN * 1.018;
      const ry = spec.baseRy * scaleN * 0.96 * 1.028;

      for (let j = 0; j <= nailWidSegs; j++) {
        const w = j / nailWidSegs;
        const theta = Math.PI * 0.5 + (w * 2 - 1) * halfAngle;
        const pt = center
          .clone()
          .addScaledVector(frame.right, Math.cos(theta) * rx)
          .addScaledVector(frame.up, Math.sin(theta) * ry + 0.0004);
        nailPos.push(pt.x, pt.y, pt.z);
        // Subtle peach-rose translucent nailbed -> gentle pale lunula -> muted warm ivory tip (#e6d4c4)
        const cuticleShadow = (1 - THREE.MathUtils.smoothstep(u, 0.0, 0.18)) * 0.14;
        const lunula = Math.exp(-(((u - 0.16) / 0.10) ** 2)) * 0.06;
        const freeEdge = THREE.MathUtils.smoothstep(u, 0.78, 1.0);
        const edgeShade = 0.84 + 0.16 * Math.sin(w * Math.PI);
        const r = (THREE.MathUtils.lerp(0.95, 1.03, freeEdge) + lunula * 0.4 - cuticleShadow) * edgeShade;
        const g = (THREE.MathUtils.lerp(0.84, 0.98, freeEdge) + lunula * 0.7 - cuticleShadow) * edgeShade;
        const b = (THREE.MathUtils.lerp(0.79, 0.94, freeEdge) + lunula * 0.8 - cuticleShadow) * edgeShade;
        nailCol.push(r, g, b);
      }
    }
    const nStride = nailWidSegs + 1;
    for (let i = 0; i < nailLenSegs; i++) {
      for (let j = 0; j < nailWidSegs; j++) {
        const a = i * nStride + j;
        const b = a + 1;
        const c = (i + 1) * nStride + j;
        const d = c + 1;
        nailIdx.push(a, b, c, b, d, c);
      }
    }
    const nailGeo = new THREE.BufferGeometry();
    nailGeo.setAttribute('position', new THREE.Float32BufferAttribute(nailPos, 3));
    nailGeo.setAttribute('color', new THREE.Float32BufferAttribute(nailCol, 3));
    nailGeo.setIndex(nailIdx);
    nailGeo.computeVertexNormals();
    parent.add(new THREE.Mesh(nailGeo, nailMat));
  }

  return curve.getPoint(1).addScaledVector(lastFrame.up, -spec.baseRy * 0.35);
}

/**
 * Builds a seamless organic saddle-lofted thumb-index web (first dorsal interosseous / purlicue)
 * with matching warm dorsal/volar flesh tones so the thumb melts flush into the radial palm.
 */
function buildThumbWebBridge(
  points: THREE.Vector3[],
  rxBase: number,
  ryBase: number,
  upHint: THREE.Vector3,
  skinMat: THREE.MeshStandardMaterial,
  parent: THREE.Group
): void {
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5);
  const steps = 14;
  const rings: LoftRing[] = [];
  let prevUp = upHint.clone().normalize();

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const center = curve.getPoint(t);
    const tangent = curve.getTangent(t).normalize();
    const frame = makeFrame(tangent, prevUp);
    prevUp = frame.up.clone();

    // Gently thicker inside palm & thumb ends, softly concave webbed arch across the purlicue
    const endTaper = 0.68 + 0.32 * Math.sin(t * Math.PI);
    const saddlePinch = 1 - 0.14 * Math.sin(t * Math.PI);
    rings.push({
      center,
      right: frame.right,
      up: frame.up,
      rx: rxBase * endTaper,
      ry: ryBase * endTaper * saddlePinch,
      v: t * 0.35,
      tint: (theta, out) => {
        const sy = Math.sin(theta);
        const dorsal = Math.max(0, sy);
        const underShadow = Math.max(0, -sy) * 0.12;
        const tan = dorsal * 0.04;
        out.setRGB(
          1.0 - underShadow - tan * 0.1,
          0.985 - underShadow - tan * 0.3,
          0.96 - underShadow * 0.9 - tan * 0.45
        );
      },
    });
  }

  parent.add(new THREE.Mesh(loftRings(rings, 16, true, true), skinMat));
}

/**
 * Builds a realistic rolled-up olive-canvas hiking jacket sleeve wrapping smoothly around a limb curve
 * with parallel-transported frame alignment, a true 9-ring rounded double-walled rolled cuff collar
 * (dark recessed inner cloth cavity + smooth semicircular front hem + organic cloth rim ripples +
 * folded-back cuff tuck seam), 36 length segments, and closed far end.
 */
function buildRolledSleeve(
  curve: THREE.CatmullRomCurve3,
  tStart: number,
  tEnd: number,
  rxFn: (t: number) => number,
  ryFn: (t: number) => number,
  upHint: THREE.Vector3,
  sleeveMat: THREE.MeshStandardMaterial,
  parent: THREE.Group
): void {
  const totalLen = curve.getLength();
  const segs = 36;
  const rings: LoftRing[] = [];

  // Parallel-transport prevUp from t=0 to tStart so sleeve cross-section matches forearm skin exactly
  let prevUp = upHint.clone().normalize();
  const preSteps = 24;
  for (let i = 0; i <= preSteps; i++) {
    const tPre = (i / preSteps) * tStart;
    const fPre = makeFrame(curve.getTangentAt(tPre).normalize(), prevUp);
    prevUp = fPre.up.clone();
  }
  const cuffCenter = curve.getPointAt(tStart);
  const cuffTangent = curve.getTangentAt(tStart).normalize();
  const cuffFrame = makeFrame(cuffTangent, prevUp);
  const rx0 = rxFn(tStart);
  const ry0 = ryFn(tStart);

  // Asymmetric organic cloth-fold ripple around the plump rolled cuff rim
  const rimRipple = (theta: number, weight: number) =>
    1 +
    weight *
      (0.036 * Math.sin(theta * 3 + 0.8) +
        0.024 * Math.cos(theta * 5 - 1.3) +
        0.018 * Math.sin(theta * 2 + 0.5));

  // 1. Sealed dark woven cloth inner hem hugging the bare wrist/forearm tightly (ZERO hollow tube gap!)
  const cavityRings: [number, number, number, number, [number, number, number]][] = [
    [0.022, rx0 * 0.93, ry0 * 0.93, 0.0, [0.14, 0.16, 0.13]],
    [0.011, rx0 * 0.985, ry0 * 0.985, 0.18, [0.22, 0.24, 0.19]],
  ];
  for (const [offset, rx, ry, ripW, col] of cavityRings) {
    rings.push({
      center: cuffCenter.clone().addScaledVector(cuffTangent, offset),
      right: cuffFrame.right,
      up: cuffFrame.up,
      rx,
      ry,
      v: -offset * 2.4,
      sculpt: ripW > 0 ? (theta) => rimRipple(theta, ripW) : undefined,
      tint: (_theta, out) => out.setRGB(col[0], col[1], col[2]),
    });
  }

  // 2. Plump 7-ring semicircular double-walled rolled cloth lip (rWall = 0.0075 m) seated flush on skin:
  //    Inner hem (+0.004m, r0+0.4mm) -> plump rounded cloth crest (-0.0035m) -> outer rolled cuff (+0.004m).
  const rWall = 0.0075;
  const rInner = 0.0004;
  const lipSteps = 6;
  for (let k = 0; k <= lipSteps; k++) {
    const uLip = k / lipSteps;
    const phi = uLip * Math.PI;
    const dsOff = 0.004 - rWall * Math.sin(phi);
    const rAdd = rInner + rWall * (1 - Math.cos(phi));
    const ripW = 0.28 + 0.72 * Math.sin(phi * 0.5);
    const lipLight = 0.28 + 0.70 * smootherstep(uLip, 0.0, 0.80);
    rings.push({
      center: cuffCenter.clone().addScaledVector(cuffTangent, dsOff),
      right: cuffFrame.right,
      up: cuffFrame.up,
      rx: rx0 + rAdd,
      ry: ry0 + rAdd,
      v: uLip * 0.10,
      sculpt: (theta) => rimRipple(theta, ripW),
      tint: (theta, out) => {
        const topBias = 0.88 + 0.14 * Math.sin(theta);
        const foldMod = 0.042 * Math.sin(theta * 3 + 0.8) * uLip;
        const c = lipLight * topBias + foldMod;
        out.setRGB(c, c * 1.01, c * 0.96);
      },
    });
  }

  // 3. Plump rolled cuff band -> folded-back cuff tuck seam -> naturally draped woven upper sleeve
  const sleeveSpanLen = Math.max(0.05, (tEnd - tStart) * totalLen);
  const startDs = 0.004;
  let runUp = cuffFrame.up.clone();
  for (let i = 1; i <= segs; i++) {
    const f = i / segs;
    const ds = startDs + f * (sleeveSpanLen - startDs);
    const t = THREE.MathUtils.clamp(tStart + ds / Math.max(1e-4, totalLen), tStart, tEnd);
    const center = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    const frame = makeFrame(tangent, runUp);
    runUp = frame.up.clone();

    // Thick plump double-layered rolled cuff across ds=0.004..0.052m, then smooth folded hem step-down
    // onto the single-layer upper jacket sleeve across ds=0.050..0.078m.
    const cuffTuck = smootherstep(ds, 0.050, 0.078);
    const cuffPillow = 0.0018 * Math.sin(THREE.MathUtils.clamp((ds - 0.004) / 0.050, 0, 1) * Math.PI);
    const clearance = THREE.MathUtils.lerp(rInner + 2 * rWall, 0.0094, cuffTuck) + cuffPillow;
    const baseRx = rxFn(t) + clearance;
    const baseRy = ryFn(t) + clearance;

    const tuckCreaseAO = Math.exp(-(((ds - 0.064) / 0.012) ** 2)) * 0.20;
    const rimBlend = 1 - smootherstep(ds, 0.004, 0.056);
    const drapeBlend = smootherstep(ds, 0.018, 0.092);

    rings.push({
      center,
      right: frame.right,
      up: frame.up,
      rx: baseRx,
      ry: baseRy,
      v: 0.10 + ds * 2.4,
      sculpt: (theta) => {
        const rimW = rimRipple(theta, rimBlend) - 1;
        const folds =
          (0.044 * Math.sin(theta * 3 + ds * 13.0) + 0.024 * Math.cos(theta * 5 - ds * 16.0)) *
          drapeBlend;
        return 1 + rimW + folds;
      },
      tint: (theta, out) => {
        const shadow = 0.88 + 0.14 * Math.sin(theta) - tuckCreaseAO;
        const crease =
          0.038 * Math.sin(theta * 3 + 0.8) * rimBlend +
          0.052 * Math.sin(theta * 3 + ds * 13.0) * drapeBlend;
        out.setRGB(shadow + crease, shadow + crease * 1.01, (shadow + crease) * 0.95);
      },
    });
  }

  parent.add(new THREE.Mesh(loftRings(rings, 32, false, true), sleeveMat));
}

/**
 * Builds the continuous 56-ring sculpted forearm + wrist + palm loft in canonical hand space:
 *   +X = ulnar/pinky (right hand), -X = radial/thumb
 *   +Y = dorsal (back of hand)
 *   -Z = forward (toward fingertips), +Z = proximal (toward elbow)
 * All radial profiles (`rxAt`, `ryAt`), anatomical surface sculpting, and vertex tints are
 * globally C2-smooth in physical arc length (zero piecewise pinch/kink at wrist or elbow).
 */
function buildCanonicalForearmAndPalm(
  isRight: boolean,
  forearmCurve: THREE.CatmullRomCurve3,
  skinMat: THREE.MeshStandardMaterial,
  sleeveMat: THREE.MeshStandardMaterial,
  sleeveStartT: number,
  parent: THREE.Group,
  dorsalHint = new THREE.Vector3(0, 1, 0),
  palmT = 0.19
): void {
  const sign = isRight ? 1 : -1;
  const steps = 56;
  const totalLen = forearmCurve.getLength();
  const wristS = Math.max(0.06, palmT * totalLen);
  const sleeveStartS = sleeveStartT * totalLen;
  const rings: LoftRing[] = [];
  let prevUp = dorsalHint.clone().normalize();

  // Globally C2-smooth anatomical cross-section radii parameterized by physical arc length s (m):
  //   MCP knuckles (s=0) -> gentle mid-palm swell -> smooth slender wrist waist (28.5 x 18.5 mm at wristS)
  //   -> brachioradialis/flexor forearm belly -> seamless continuous elbow -> upper arm (56 x 52 mm).
  const rxAt = (t: number) => {
    const s = THREE.MathUtils.clamp(t, 0, 1) * totalLen;
    const palmToWrist = smootherstep(s, 0, wristS);
    const palmFrac = THREE.MathUtils.clamp(s / wristS, 0, 1);
    const palmMidSwell = 0.0032 * Math.sin(Math.PI * palmFrac) ** 2;
    const wristToForearm = smootherstep(s, wristS, wristS + 0.24);
    const bellyMask = smootherstep(s, wristS, wristS + 0.09);
    const forearmBelly = 0.0045 * Math.exp(-(((s - (wristS + 0.16)) / 0.095) ** 2)) * bellyMask;
    const elbowToUpper = smootherstep(s, wristS + 0.22, wristS + 0.68);
    const base = THREE.MathUtils.lerp(0.0392, 0.0285, palmToWrist) + palmMidSwell;
    return base + 0.0175 * wristToForearm + forearmBelly + 0.0100 * elbowToUpper;
  };
  const ryAt = (t: number) => {
    const s = THREE.MathUtils.clamp(t, 0, 1) * totalLen;
    const palmToWrist = smootherstep(s, 0, wristS);
    const wristToForearm = smootherstep(s, wristS, wristS + 0.26);
    const bellyMask = smootherstep(s, wristS, wristS + 0.09);
    const forearmBelly = 0.0032 * Math.exp(-(((s - (wristS + 0.16)) / 0.095) ** 2)) * bellyMask;
    const elbowToUpper = smootherstep(s, wristS + 0.24, wristS + 0.72);
    const base = THREE.MathUtils.lerp(0.0130, 0.0185, palmToWrist);
    return base + 0.0175 * wristToForearm + forearmBelly + 0.0160 * elbowToUpper;
  };

  // Continuous C2-blended anatomical sculpt & tint evaluators (zero hard `if (isPalm)` cliff!)
  const makeSculpt = (s: number, capFade = 1.0) => {
    const palmMask = (1 - smootherstep(s, wristS * 0.62, wristS * 1.18)) * capFade;
    const palmMidEnv =
      smootherstep(s, 0.004, 0.032) * (1 - smootherstep(s, wristS * 0.68, wristS * 1.08)) * capFade;
    const tendonMask =
      smootherstep(s, 0.006, 0.028) * (1 - smootherstep(s, wristS * 0.72, wristS * 1.22)) * capFade;
    const knuckleBump = Math.exp(-(((s - 0.010) / 0.018) ** 2)) * capFade;
    const ulnarBump = Math.exp(-(((s - wristS * 1.03) / 0.024) ** 2)) * smootherstep(s, wristS * 0.55, wristS * 0.92);
    const flexorBump = Math.exp(-(((s - (wristS + 0.045)) / 0.068) ** 2)) * smootherstep(s, wristS * 0.7, wristS * 1.15);
    const radialBelly = Math.exp(-(((s - (wristS + 0.15)) / 0.105) ** 2)) * smootherstep(s, wristS, wristS + 0.10);

    return (theta: number) => {
      const cx = Math.cos(theta);
      const sy = Math.sin(theta);
      const dorsal = Math.max(0, sy);

      // Smoothly squared palm cross-section fading continuously into oval wrist & round forearm
      const rect = 1 + 0.075 * Math.cos(4 * theta) * palmMask;
      const tendons =
        dorsal * 0.058 * (0.5 + 0.5 * Math.cos((cx * sign * 3.8 + 0.15) * Math.PI)) * tendonMask;
      const knuckles = dorsal * knuckleBump * 0.135 * (0.5 + 0.5 * Math.cos(cx * Math.PI * 3.5));
      // Smooth fleshy thenar & hypothenar palm pads (fade to 0 cleanly before wrist!)
      const thenar =
        sy < 0.25 && cx * sign < -0.05
          ? 0.22 * Math.max(0, 0.3 - sy) * (-cx * sign) * palmMidEnv
          : 0;
      const hypothenar =
        sy < 0 && cx * sign > 0.25 ? 0.09 * (-sy) * (cx * sign) * palmMidEnv : 0;
      // Smooth wrist ulnar styloid, volar flexor tendon, and brachioradialis muscle fullness
      const styloid = cx * sign > 0.4 && sy > -0.18 ? 0.11 * ulnarBump * (cx * sign) : 0;
      const flexor = sy < -0.52 && Math.abs(cx) < 0.38 ? 0.038 * flexorBump : 0;
      const radial = cx * sign < -0.32 ? 0.065 * radialBelly * (-cx * sign) : 0;

      return rect + tendons + knuckles + thenar + hypothenar + styloid + flexor + radial;
    };
  };

  const makeTint = (s: number, capFade = 1.0) => {
    const knuckleBump = Math.exp(-(((s - 0.010) / 0.018) ** 2)) * capFade;
    const ulnarBump = Math.exp(-(((s - wristS * 1.03) / 0.024) ** 2));
    const tendonMask =
      smootherstep(s, 0.006, 0.028) * (1 - smootherstep(s, wristS * 0.72, wristS * 1.22)) * capFade;
    // Deeper ambient-occlusion cast shadow onto bare forearm skin right where the plump cloth cuff sits!
    const cuffShadow = smootherstep(s, sleeveStartS - 0.034, sleeveStartS + 0.004) * 0.38;
    // Subtle cool-olive dorsal forearm/wrist vein tint breaking up flat skin shading
    const veinEnv = smootherstep(s, wristS * 0.45, wristS * 1.05) * (1 - smootherstep(s, sleeveStartS - 0.04, sleeveStartS));

    return (theta: number, out: THREE.Color) => {
      const cx = Math.cos(theta);
      const sy = Math.sin(theta);
      const dorsal = Math.max(0, sy);
      const underShadow = Math.max(0, -sy) * 0.21;
      const kBlush = knuckleBump * dorsal * 0.14 + ulnarBump * Math.max(0, cx * sign) * 0.07;
      const tan = dorsal * 0.08;
      const tendonValley =
        dorsal > 0.28
          ? (0.5 - 0.5 * Math.cos((cx * sign * 3.8 + 0.15) * Math.PI)) * 0.095 * tendonMask
          : 0;
      const vein =
        dorsal > 0.42
          ? Math.exp(-(((cx * sign + 0.18 * Math.sin(s * 24)) / 0.14) ** 2)) * 0.036 * veinEnv
          : 0;
      const ao = 1 - cuffShadow;
      out.setRGB(
        (1.0 + kBlush - underShadow - tendonValley - tan * 0.12 - vein * 1.35) * ao,
        (0.955 - kBlush * 0.24 - underShadow - tendonValley - tan * 0.35 - vein * 0.3) * ao,
        (0.915 - kBlush * 0.34 - underShadow * 0.9 - tendonValley - tan * 0.52 + vein * 0.45) * ao
      );
    };
  };

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const s = t * totalLen;
    const center = forearmCurve.getPointAt(t);
    const tangent = forearmCurve.getTangentAt(t).normalize();
    const frame = makeFrame(tangent, prevUp);
    prevUp = frame.up.clone();

    rings.push({
      center,
      right: frame.right,
      up: frame.up,
      rx: rxAt(t),
      ry: ryAt(t),
      v: s * 4.0,
      sculpt: makeSculpt(s, 1.0),
      tint: makeTint(s, 1.0),
    });
  }

  // Prepend 4 smooth cosine knuckle-rounding cap rings ahead of t=0 carrying faded palm sculpt/tint
  // so the palm ends softly around the MCP joints with zero crease transition.
  const tipCenter = forearmCurve.getPointAt(0);
  const tipTangent = forearmCurve.getTangentAt(0).normalize();
  const tipFrame = makeFrame(tipTangent, dorsalHint);
  const r0x = rxAt(0);
  const r0y = ryAt(0);
  for (const [dist, sx, sy, fade] of [
    [0.0032, 0.965, 0.94, 0.86],
    [0.0068, 0.88, 0.82, 0.62],
    [0.0102, 0.72, 0.64, 0.34],
    [0.0132, 0.48, 0.40, 0.12],
  ] as const) {
    rings.unshift({
      center: tipCenter.clone().addScaledVector(tipTangent, -dist),
      right: tipFrame.right,
      up: tipFrame.up,
      rx: r0x * sx,
      ry: r0y * sy,
      v: -dist * 4.0,
      sculpt: makeSculpt(0, fade),
      tint: makeTint(0, fade),
    });
  }

  parent.add(new THREE.Mesh(loftRings(rings, 28, true, true), skinMat));

  // Rolled olive canvas hiking jacket sleeve (leaves wrist & lower forearm authentically bare!)
  buildRolledSleeve(forearmCurve, sleeveStartT, 1.0, rxAt, ryAt, dorsalHint, sleeveMat, parent);
}

/**
 * Modeled directly after user reference `image_7.png`:
 * Right dorsal three-quarter pointing hand + continuous forearm, elbow, and upper arm extending
 * seamlessly to z = 1.18 m off the bottom-right corner.
 * Origin (0, 0, 0) sits right at the pad of the pointing index fingertip so hovering paper maps,
 * Journal checkboxes, and Backpack items lines up accurately at every screen corner.
 */
export function buildPointingRightArm(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'SculptedPointingRightArm';

  const handGroup = new THREE.Group();
  root.add(handGroup);

  const skinMat = createSkinMaterial();
  const nailMat = createNailMaterial();
  const sleeveMat = createSleeveMaterial();

  // Canonical right hand space:
  //   origin = MCP knuckle center
  //   -Z = toward fingertips, +Y = dorsal back, -X = radial/thumb, +X = ulnar/pinky
  const forearmCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.0, 0.0, 0.0),        // MCP knuckle line
    new THREE.Vector3(0.002, -0.002, 0.052), // mid palm
    new THREE.Vector3(0.006, -0.003, 0.102), // wrist
    new THREE.Vector3(0.022, -0.006, 0.22),  // mid forearm
    new THREE.Vector3(0.052, -0.014, 0.38),  // elbow
    new THREE.Vector3(0.11, -0.042, 0.62),   // lower upper-arm (slight natural elbow bend)
    new THREE.Vector3(0.18, -0.088, 0.88),   // mid upper-arm
    new THREE.Vector3(0.26, -0.145, 1.18),   // well off bottom-right past shoulder!
  ]);

  // palmT = 0.085 puts wrist waist right at z=0.102m; sleeveStartT = 0.21 begins cuff cleanly on mid-forearm
  buildCanonicalForearmAndPalm(
    true,
    forearmCurve,
    skinMat,
    sleeveMat,
    0.21,
    handGroup,
    new THREE.Vector3(0, 1, 0),
    0.085
  );

  // Extended index finger deeply seated inside radial MCP knuckle with sleek tapered phalanges
  const indexTip = buildFinger(
    {
      base: new THREE.Vector3(-0.029, 0.0005, 0.015),
      joints: [
        new THREE.Vector3(-0.0305, 0.0022, -0.021),
        new THREE.Vector3(-0.032, 0.0020, -0.053),
        new THREE.Vector3(-0.033, 0.0008, -0.079),
      ],
      baseRx: 0.0085,
      baseRy: 0.008,
      upHint: new THREE.Vector3(0, 1, 0),
      nailScale: 0.98,
      rootEmbed: 0.022,
      rootDir: new THREE.Vector3(0.08, -0.04, 1),
    },
    skinMat,
    nailMat,
    handGroup
  );

  // Distinctly separated, gracefully curled middle, ring, and pinky fingers with sculpted PIP
  // knuckles and delicate tucked nails (prevents clay-mitt fusion while clearing the paper plane).
  const curledSpecs: FingerSpec[] = [
    {
      // Middle (clearly separated from index by ~3.5 mm cleft)
      base: new THREE.Vector3(-0.008, 0.001, 0.015),
      joints: [
        new THREE.Vector3(-0.0075, -0.002, -0.030),
        new THREE.Vector3(-0.0065, -0.021, -0.022),
        new THREE.Vector3(-0.006, -0.027, 0.004),
      ],
      baseRx: 0.0085,
      baseRy: 0.0081,
      upHint: new THREE.Vector3(0, 1, 0),
      hasNail: true,
      nailScale: 0.92,
      rootEmbed: 0.020,
      rootDir: new THREE.Vector3(0.02, -0.05, 1),
    },
    {
      // Ring (clearly separated from middle by ~3.8 mm cleft)
      base: new THREE.Vector3(0.013, -0.0005, 0.017),
      joints: [
        new THREE.Vector3(0.0145, -0.004, -0.025),
        new THREE.Vector3(0.0155, -0.021, -0.015),
        new THREE.Vector3(0.015, -0.026, 0.009),
      ],
      baseRx: 0.008,
      baseRy: 0.0076,
      upHint: new THREE.Vector3(0, 1, 0),
      hasNail: true,
      nailScale: 0.9,
      rootEmbed: 0.020,
      rootDir: new THREE.Vector3(-0.03, -0.05, 1),
    },
    {
      // Pinky (distinctly separated cascade along ulnar margin)
      base: new THREE.Vector3(0.032, -0.0025, 0.022),
      joints: [
        new THREE.Vector3(0.035, -0.006, -0.016),
        new THREE.Vector3(0.037, -0.020, -0.006),
        new THREE.Vector3(0.035, -0.025, 0.014),
      ],
      baseRx: 0.007,
      baseRy: 0.0067,
      upHint: new THREE.Vector3(0, 1, 0),
      hasNail: true,
      nailScale: 0.86,
      rootEmbed: 0.018,
      rootDir: new THREE.Vector3(-0.12, -0.05, 1),
    },
  ];
  for (const s of curledSpecs) {
    buildFinger(s, skinMat, nailMat, handGroup);
  }

  // Relaxed natural thumb deeply seated inside radial thenar eminence
  buildFinger(
    {
      base: new THREE.Vector3(-0.018, -0.0065, 0.078),
      joints: [
        new THREE.Vector3(-0.040, -0.0065, 0.048),
        new THREE.Vector3(-0.055, -0.0035, 0.018),
        new THREE.Vector3(-0.055, 0.0005, -0.011),
      ],
      baseRx: 0.012,
      baseRy: 0.0102,
      upHint: new THREE.Vector3(-0.62, 0.78, 0),
      nailScale: 1.02,
      rootEmbed: 0.022,
      rootDir: new THREE.Vector3(0.55, 0.12, 0.82),
    },
    skinMat,
    nailMat,
    handGroup
  );

  // Softly recessed purlicue thumb-index web seated in the volar-radial plane so there is zero
  // dark diagonal intersection ridge across the dorsal back of the hand.
  buildThumbWebBridge(
    [
      new THREE.Vector3(-0.024, -0.0072, 0.022),
      new THREE.Vector3(-0.032, -0.0076, 0.030),
      new THREE.Vector3(-0.040, -0.0074, 0.038),
      new THREE.Vector3(-0.045, -0.0065, 0.044),
    ],
    0.0115,
    0.0062,
    new THREE.Vector3(-0.18, 0.98, 0),
    skinMat,
    handGroup
  );

  // Explicit orthonormal right-handed basis matching `image_7.png`:
  //   -Z (fingers) -> UP (+Y), LEFT (-X), slightly forward onto paper (-Z)
  //   +Z (forearm) -> DOWN (-Y), RIGHT (+X), and TOWARD camera (+Z) so arm exits bottom-right
  //   +Y (dorsal)  -> faces viewer (+Z) in natural three-quarter angle
  //   +X (pinky)   -> RIGHT (+X) while thumb (-X) sits cleanly on LEFT/lower-left
  const dirFingers = new THREE.Vector3(-0.45, 0.76, -0.46).normalize();
  const colZ = dirFingers.clone().negate();
  const dorsalHint = new THREE.Vector3(0.18, 0.25, 0.95).normalize();
  const colX = new THREE.Vector3().crossVectors(dorsalHint, colZ).normalize();
  const colY = new THREE.Vector3().crossVectors(colZ, colX).normalize();
  const basis = new THREE.Matrix4().makeBasis(colX, colY, colZ);
  handGroup.quaternion.setFromRotationMatrix(basis);

  // Shift handGroup so the exact volar pad of the index fingertip sits at local (0, 0, 0)
  const tipInRoot = indexTip.clone().applyQuaternion(handGroup.quaternion);
  handGroup.position.sub(tipInRoot);

  return root;
}

/** Soft radial dark contact shadow texture placed beneath the left thumb on the front paper margin. */
let cachedThumbShadowTex: THREE.CanvasTexture | null = null;
function getThumbContactShadowTex(): THREE.CanvasTexture | null {
  if (cachedThumbShadowTex) return cachedThumbShadowTex;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const s = 64;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext?.('2d');
  if (!ctx) return null;
  const g = ctx.createRadialGradient(s * 0.5, s * 0.5, 4, s * 0.5, s * 0.5, s * 0.48);
  g.addColorStop(0, 'rgba(26, 20, 14, 0.52)');
  g.addColorStop(0.55, 'rgba(26, 20, 14, 0.24)');
  g.addColorStop(1, 'rgba(26, 20, 14, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  cachedThumbShadowTex = new THREE.CanvasTexture(c);
  return cachedThumbShadowTex;
}

/**
 * Builds the hiker's sculpted left hand + continuous forearm + plump woven olive-canvas
 * sleeve physically gripping the left border of an open paper Trail Map / Regional Map
 * (mounted inward at `(-0.256, -0.062, -0.004)` in PaperMaps3D space):
 *   - Broad flat left thumb presses physically onto the front (+Z) left map margin (+4.4 cm inward)
 *     casting a soft contact shadow onto the paper surface.
 *   - Palm wraps around the exact left paper edge while 4 curled fingers cradle solidly behind (-Z).
 *   - Bare wrist, plump rolled woven cuff, and upper arm extend seamlessly off bottom-left.
 */
export function buildMapHoldingLeftHand(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'SculptedMapHoldingLeftHand';

  const handGroup = new THREE.Group();
  root.add(handGroup);

  const skinMat = createSkinMaterial();
  const nailMat = createNailMaterial();
  const sleeveMat = createSleeveMaterial();

  // Canonical left hand space:
  //   origin = MCP knuckle center, -Z = fingertips, +Y = dorsal, +X = thumb/radial, -X = pinky/ulnar
  const forearmCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.0, 0.0, 0.0),         // MCP knuckle line (behind paper)
    new THREE.Vector3(0.0, -0.002, 0.052),    // mid palm cradling exact left edge
    new THREE.Vector3(0.0, -0.002, 0.100),    // bare left wrist outside left map edge
    new THREE.Vector3(-0.010, -0.004, 0.21),  // mid forearm (plump cuff seat)
    new THREE.Vector3(-0.036, -0.014, 0.40),  // elbow
    new THREE.Vector3(-0.085, -0.038, 0.66),  // lower upper-arm
    new THREE.Vector3(-0.145, -0.068, 0.96),  // well off bottom-left corner!
  ]);

  // palmT = 0.102 puts wrist waist right at z=0.100m; sleeveStartT = 0.205 places plump cuff cleanly on bottom-left
  buildCanonicalForearmAndPalm(
    false,
    forearmCurve,
    skinMat,
    sleeveMat,
    0.205,
    handGroup,
    new THREE.Vector3(0, 1, 0),
    0.102
  );

  // 4 supporting left fingers curled solidly behind (-Z in map space) the creased paper map
  const backFingers: FingerSpec[] = [
    {
      // Index supporting rear top margin
      base: new THREE.Vector3(0.026, 0.0, 0.014),
      joints: [
        new THREE.Vector3(0.027, -0.009, -0.020),
        new THREE.Vector3(0.027, -0.022, -0.046),
        new THREE.Vector3(0.026, -0.034, -0.068),
      ],
      baseRx: 0.0088,
      baseRy: 0.0084,
      upHint: new THREE.Vector3(0, 1, 0),
      hasNail: false,
      rootEmbed: 0.020,
      rootDir: new THREE.Vector3(-0.08, -0.03, 1),
    },
    {
      // Middle
      base: new THREE.Vector3(0.006, 0.001, 0.014),
      joints: [
        new THREE.Vector3(0.007, -0.009, -0.023),
        new THREE.Vector3(0.007, -0.022, -0.052),
        new THREE.Vector3(0.006, -0.036, -0.074),
      ],
      baseRx: 0.009,
      baseRy: 0.0086,
      upHint: new THREE.Vector3(0, 1, 0),
      hasNail: false,
      rootEmbed: 0.020,
      rootDir: new THREE.Vector3(-0.02, -0.03, 1),
    },
    {
      // Ring
      base: new THREE.Vector3(-0.013, -0.0005, 0.016),
      joints: [
        new THREE.Vector3(-0.014, -0.010, -0.020),
        new THREE.Vector3(-0.015, -0.022, -0.046),
        new THREE.Vector3(-0.016, -0.034, -0.064),
      ],
      baseRx: 0.0084,
      baseRy: 0.008,
      upHint: new THREE.Vector3(0, 1, 0),
      hasNail: false,
      rootEmbed: 0.020,
      rootDir: new THREE.Vector3(0.04, -0.03, 1),
    },
    {
      // Pinky
      base: new THREE.Vector3(-0.030, -0.003, 0.020),
      joints: [
        new THREE.Vector3(-0.033, -0.011, -0.013),
        new THREE.Vector3(-0.035, -0.021, -0.034),
        new THREE.Vector3(-0.037, -0.032, -0.050),
      ],
      baseRx: 0.0072,
      baseRy: 0.0069,
      upHint: new THREE.Vector3(0, 1, 0),
      hasNail: false,
      rootEmbed: 0.018,
      rootDir: new THREE.Vector3(0.12, -0.03, 1),
    },
  ];
  for (const f of backFingers) {
    buildFinger(f, skinMat, nailMat, handGroup);
  }

  // Orthonormal right-handed basis (det = +1) physically gripping the left border of PaperMaps3D:
  //   +Z (forearm) -> DOWN (-Y), LEFT (-X), TOWARD camera (+Z) exiting bottom-left
  //   +X (thumb)   -> UP (+Y), FRONT (+Z) pressing broad & flat onto front left map margin
  //   +Y (dorsal)  -> LEFT (-X), gently UP (+Y), BACK (-Z)
  const colZ = new THREE.Vector3(-0.62, -0.72, 0.32).normalize();
  const dorsalHint = new THREE.Vector3(-0.82, 0.38, -0.43).normalize();
  const colX = new THREE.Vector3().crossVectors(dorsalHint, colZ).normalize();
  const colY = new THREE.Vector3().crossVectors(colZ, colX).normalize();
  const basis = new THREE.Matrix4().makeBasis(colX, colY, colZ);
  handGroup.quaternion.setFromRotationMatrix(basis);

  // Align thumb's broad dorsal face & natural nail directly toward viewer (+Z in map space)
  // extending firmly inward (+4.4 cm onto the map) so the thumb clearly grips the paper front.
  const viewerInCanon = new THREE.Vector3(colX.z, colY.z, colZ.z).normalize();
  const thumbTip = buildFinger(
    {
      base: new THREE.Vector3(0.018, -0.008, 0.072),
      joints: [
        new THREE.Vector3(0.036, -0.012, 0.036),
        new THREE.Vector3(0.045, -0.013, 0.004),
        new THREE.Vector3(0.048, -0.012, -0.028),
      ],
      baseRx: 0.0126,
      baseRy: 0.0094,
      upHint: viewerInCanon,
      hasNail: true,
      nailScale: 1.0,
      rootEmbed: 0.022,
      rootDir: new THREE.Vector3(-0.48, 0.14, 0.86),
    },
    skinMat,
    nailMat,
    handGroup
  );

  // Soft purlicue web merging left palm smoothly into thumb base
  buildThumbWebBridge(
    [
      new THREE.Vector3(0.018, -0.006, 0.028),
      new THREE.Vector3(0.028, -0.009, 0.038),
      new THREE.Vector3(0.036, -0.011, 0.046),
    ],
    0.0115,
    0.0064,
    viewerInCanon,
    skinMat,
    handGroup
  );

  // Position handGroup so the thumb pad presses flush onto the front left paper margin (+4.4cm inward)
  const thumbInRoot = thumbTip.clone().applyQuaternion(handGroup.quaternion);
  handGroup.position.set(0.010, 0.020, 0.0055).sub(thumbInRoot);

  // Subtle dark contact shadow decal right on the front paper margin under the gripping left thumb
  const shadowTex = getThumbContactShadowTex();
  if (shadowTex) {
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const shadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.038, 0.068), shadowMat);
    // Paper surface at mount (-0.256, -0.062) sits at z = -0.0068m -> local z = -0.0028m (+0.8mm in front)
    shadowMesh.position.set(-0.008, -0.002, -0.0018);
    shadowMesh.rotation.z = -0.64;
    root.add(shadowMesh);
  }

  return root;
}

/**
 * Modeled directly after user references `image_5.png` & `image_6.png`:
 * Left forearm + bare sculpted wrist + dorsal left hand with all 5 articulated natural fingers,
 * extending past the elbow well off the left edge (even on ultrawide displays).
 * Origin (0, 0, 0) sits at the center of the dorsal wrist strap seat facing +Z (toward camera):
 *   -X = bare forearm extending left & off-screen with rolled olive sleeve back at x = -0.14 m
 *   +X = left dorsal hand & relaxed fingers extending naturally right
 *   +Z = dorsal surface facing viewer directly
 */
export function buildWatchLeftArm(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'SculptedWatchLeftArm';

  const armGroup = new THREE.Group();
  root.add(armGroup);

  const skinMat = createSkinMaterial();
  const nailMat = createNailMaterial();
  const sleeveMat = createSleeveMaterial();

  // In canonical left hand space:
  //   origin = MCP knuckle line center
  //   -Z = forward toward fingertips, +Y = dorsal back, +X = thumb/radial, -X = pinky/ulnar
  const forearmCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.0, 0.0, 0.0),         // MCP knuckle line
    new THREE.Vector3(0.0, -0.001, 0.052),    // mid palm
    new THREE.Vector3(0.0, -0.001, 0.100),    // wrist (exact 28.5x18.5mm watch seat!)
    new THREE.Vector3(-0.004, -0.002, 0.23),  // mid forearm
    new THREE.Vector3(-0.012, -0.005, 0.38),  // elbow
    new THREE.Vector3(-0.025, -0.016, 0.60),  // lower upper-arm
    new THREE.Vector3(-0.042, -0.036, 0.86),  // far off left edge even on ultrawide!
  ]);

  // palmT = 0.116 places wrist waist cleanly at z=0.100m; sleeveStartT = 0.285 begins cuff at z~0.246m
  buildCanonicalForearmAndPalm(
    false,
    forearmCurve,
    skinMat,
    sleeveMat,
    0.285,
    armGroup,
    new THREE.Vector3(0, 1, 0),
    0.116
  );

  // 4 naturally relaxed, gently arched left fingers deeply seated into the dorsal palm
  const leftFingers: FingerSpec[] = [
    {
      // Index (radial)
      base: new THREE.Vector3(0.027, 0.001, 0.016),
      joints: [
        new THREE.Vector3(0.031, -0.002, -0.024),
        new THREE.Vector3(0.033, -0.013, -0.056),
        new THREE.Vector3(0.033, -0.026, -0.078),
      ],
      baseRx: 0.0092,
      baseRy: 0.0088,
      upHint: new THREE.Vector3(0, 1, 0),
      rootEmbed: 0.022,
      rootDir: new THREE.Vector3(-0.08, -0.03, 1),
    },
    {
      // Middle
      base: new THREE.Vector3(0.008, 0.002, 0.016),
      joints: [
        new THREE.Vector3(0.009, -0.001, -0.028),
        new THREE.Vector3(0.010, -0.013, -0.062),
        new THREE.Vector3(0.010, -0.027, -0.085),
      ],
      baseRx: 0.0095,
      baseRy: 0.009,
      upHint: new THREE.Vector3(0, 1, 0),
      rootEmbed: 0.022,
      rootDir: new THREE.Vector3(-0.02, -0.03, 1),
    },
    {
      // Ring
      base: new THREE.Vector3(-0.013, 0.0005, 0.017),
      joints: [
        new THREE.Vector3(-0.014, -0.003, -0.024),
        new THREE.Vector3(-0.015, -0.015, -0.056),
        new THREE.Vector3(-0.016, -0.028, -0.076),
      ],
      baseRx: 0.0089,
      baseRy: 0.0085,
      upHint: new THREE.Vector3(0, 1, 0),
      rootEmbed: 0.022,
      rootDir: new THREE.Vector3(0.03, -0.03, 1),
    },
    {
      // Pinky (ulnar)
      base: new THREE.Vector3(-0.030, -0.0025, 0.020),
      joints: [
        new THREE.Vector3(-0.034, -0.008, -0.014),
        new THREE.Vector3(-0.037, -0.017, -0.038),
        new THREE.Vector3(-0.039, -0.028, -0.056),
      ],
      baseRx: 0.0076,
      baseRy: 0.0073,
      upHint: new THREE.Vector3(0, 1, 0),
      rootEmbed: 0.020,
      rootDir: new THREE.Vector3(0.12, -0.03, 1),
    },
  ];
  for (const f of leftFingers) {
    buildFinger(f, skinMat, nailMat, armGroup);
  }

  // Relaxed left thumb seated deeply in radial thenar eminence
  buildFinger(
    {
      base: new THREE.Vector3(0.018, -0.007, 0.084),
      joints: [
        new THREE.Vector3(0.044, -0.008, 0.05),
        new THREE.Vector3(0.062, -0.011, 0.016),
        new THREE.Vector3(0.070, -0.015, -0.014),
      ],
      baseRx: 0.0132,
      baseRy: 0.011,
      upHint: new THREE.Vector3(0.35, 0.94, 0),
      rootEmbed: 0.022,
      rootDir: new THREE.Vector3(-0.52, 0.14, 0.84),
    },
    skinMat,
    nailMat,
    armGroup
  );

  // Seamless organic saddle-lofted thumb-web bridge for left dorsal hand
  buildThumbWebBridge(
    [
      new THREE.Vector3(0.014, -0.004, 0.068),
      new THREE.Vector3(0.030, -0.006, 0.046),
      new THREE.Vector3(0.044, -0.007, 0.028),
      new THREE.Vector3(0.056, -0.009, 0.014),
    ],
    0.015,
    0.009,
    new THREE.Vector3(0.22, 0.97, 0),
    skinMat,
    armGroup
  );

  // Exact right-handed basis (det = +1) for checking left wristwatch across chest:
  //   canonical +X (thumb/radial) -> -Y (lower edge toward chest)
  //   canonical +Y (dorsal watch face) -> +Z (facing camera)
  //   canonical +Z (toward elbow) -> -X (extending off left edge)
  const m = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, -1, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(-1, 0, 0)
  );
  armGroup.quaternion.setFromRotationMatrix(m);

  // Place dorsal wrist watch seat (canonical (0, +0.019, 0.100)) at local (0, 0, 0)
  armGroup.position.set(0.1, 0, -0.019);

  return root;
}

/**
 * Builds sculpted left and right gripping hands wrapping around the twin barrels of `Binoculars3D`,
 * with deeply seated finger bases and continuous rolled-sleeve arms extending well off-screen.
 */
export function buildBinocularGripHands(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'BinocularGripHands';
  const skinMat = createSkinMaterial();
  const nailMat = createNailMaterial();
  const sleeveMat = createSleeveMaterial();

  for (const side of [-1, 1] as const) {
    const isRight = side === 1;
    const hand = new THREE.Group();
    const forearm = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.014, -0.004, -0.022), // front palm (index side)
      new THREE.Vector3(side * 0.028, -0.014, 0.022),  // mid palm (pinky side)
      new THREE.Vector3(side * 0.056, -0.034, 0.088),  // wrist
      new THREE.Vector3(side * 0.118, -0.088, 0.21),   // mid forearm
      new THREE.Vector3(side * 0.215, -0.185, 0.40),   // elbow
      new THREE.Vector3(side * 0.335, -0.315, 0.64),   // upper arm extending well off-screen!
    ]);
    buildCanonicalForearmAndPalm(
      isRight,
      forearm,
      skinMat,
      sleeveMat,
      0.33,
      hand,
      new THREE.Vector3(side * 0.78, 0.62, 0),
      0.152
    );

    // 4 fingers seated deeply along the palm curve and curling cleanly over the rubber-armored barrel
    const fingerOffsets = [-0.024, -0.008, 0.008, 0.023];
    const fingerReach = [0.96, 1.04, 0.98, 0.86];
    fingerOffsets.forEach((zOff, idx) => {
      const f = idx / 3;
      const k = fingerReach[idx];
      const baseX = THREE.MathUtils.lerp(0.014, 0.024, f);
      const baseY = THREE.MathUtils.lerp(0.001, -0.007, f);
      buildFinger(
        {
          base: new THREE.Vector3(side * baseX, baseY, zOff),
          joints: [
            new THREE.Vector3(side * 0.006, 0.036, zOff - 0.002),
            new THREE.Vector3(side * -0.024 * k, 0.044, zOff - 0.004),
            new THREE.Vector3(side * -0.048 * k, 0.034, zOff - 0.003),
          ],
          baseRx: 0.0085,
          baseRy: 0.0081,
          upHint: new THREE.Vector3(0, 1, 0),
          rootEmbed: 0.018,
          rootDir: new THREE.Vector3(side * 0.62, -0.68, 0.38),
        },
        skinMat,
        nailMat,
        hand
      );
    });

    // Opposed thumb deeply seated inside thenar palm cradling underside of barrel & bridge
    buildFinger(
      {
        base: new THREE.Vector3(side * 0.024, -0.015, 0.026),
        joints: [
          new THREE.Vector3(side * -0.004, -0.032, 0.014),
          new THREE.Vector3(side * -0.028, -0.03, -0.004),
          new THREE.Vector3(side * -0.044, -0.022, -0.016),
        ],
        baseRx: 0.0108,
        baseRy: 0.0096,
        upHint: new THREE.Vector3(0, -1, 0),
        rootEmbed: 0.020,
        rootDir: new THREE.Vector3(side * 0.68, 0.16, 0.72),
      },
      skinMat,
      nailMat,
      hand
    );

    hand.position.set(side * 0.06, -0.008, -0.052);
    root.add(hand);
  }

  return root;
}
