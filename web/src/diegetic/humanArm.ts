import * as THREE from 'three';
import { materialLibrary } from '../world/materialLibrary';
import { getAnatomicalSkinMaterials } from './skinTextures';

interface LoftRing {
  center: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  rx: number;
  ry: number;
  v: number;
  /**
   * Optional radial sculpting multiplier given angle `theta` in [0, 2*PI) (+right=0, +up=PI/2)
   * and canonical anatomical `anatU` in [0, 1) (0.0=ulnar, 0.25=dorsal, 0.50=radial, 0.75=volar).
   */
  sculpt?: (theta: number, anatU: number) => number;
  /** Optional vertex color tint (linear-friendly multiplier around ~1.0). */
  tint?: (theta: number, anatU: number, out: THREE.Color) => void;
  /** Optional unit tangent for axial vertex shifting (e.g. staggered metacarpal knuckle arch). */
  tangent?: THREE.Vector3;
  /** Optional axial offset (meters along tangent) given `(theta, anatU)`. */
  axialShift?: (theta: number, anatU: number) => number;
}

interface LoftOptions {
  capStart?: boolean;
  capEnd?: boolean;
  /**
   * Mirrors texture U so `u = 0.25` stays dorsal (+up) and `u = 0.75` stays volar (-up), while
   * `u = 0.50` maps to +right (radial on a left hand) and `u = 0.0` maps to -right (ulnar on a left hand).
   * Triangle winding stays strictly outward-facing because vertex `theta` is unchanged.
   */
  mirrorU?: boolean;
  /** Optional horizontal UV scale (e.g., for woven sleeve canvas). Ignored when `mirrorU` is true. */
  uScale?: number;
  capStartU?: number;
  capEndU?: number;
  capStartColor?: readonly [number, number, number];
  capEndColor?: readonly [number, number, number];
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Shortest signed distance across a periodic [0, 1) domain. */
function wrapDistU(u: number, center: number): number {
  let d = (u - center) % 1;
  if (d > 0.5) d -= 1;
  if (d < -0.5) d += 1;
  return d;
}

/** Periodic Gaussian bell centered at `center` in [0, 1). */
function gaussU(u: number, center: number, sigma: number): number {
  const d = wrapDistU(u, center) / sigma;
  return Math.exp(-0.5 * d * d);
}

function gauss(x: number, center: number, sigma: number): number {
  const d = (x - center) / sigma;
  return Math.exp(-0.5 * d * d);
}

/** Linearly samples a piecewise-linear UV polyline `[[u, v], ...]` at parameter `v`. */
function samplePolylineUAtV(pts: ReadonlyArray<readonly [number, number]>, v: number): number {
  if (v <= pts[0][1]) return pts[0][0];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (v <= b[1]) {
      const f = (v - a[1]) / Math.max(1e-6, b[1] - a[1]);
      return a[0] + (b[0] - a[0]) * f;
    }
  }
  return pts[pts.length - 1][0];
}

/** Ensures a smooth right-handed orthonormal cross-section frame where cross(right, up) = tangent. */
function makeFrame(tangent: THREE.Vector3, upHint: THREE.Vector3): { right: THREE.Vector3; up: THREE.Vector3 } {
  const t = tangent.clone().normalize();
  const r = new THREE.Vector3().crossVectors(upHint, t);
  if (r.lengthSq() < 1e-6) {
    r.crossVectors(
      Math.abs(t.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0),
      t
    );
  }
  r.normalize();
  const u = new THREE.Vector3().crossVectors(t, r).normalize();
  return { right: r, up: u };
}

/**
 * Builds a seamless, smooth-normal, seam-welded indexed loft mesh from cross-section rings
 * with optional start/end caps, `uv1` copy for `aoMap` compatibility, and vertex colors.
 */
function loftRings(
  rings: LoftRing[],
  radialSegs: number,
  opts: LoftOptions = {}
): THREE.BufferGeometry {
  const {
    capStart = false,
    capEnd = false,
    mirrorU = false,
    uScale = 1.0,
    capStartU = 0.25,
    capEndU = 0.25,
    capStartColor = [0.97, 0.94, 0.92],
    capEndColor = [1.0, 0.96, 0.94],
  } = opts;

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const tmpColor = new THREE.Color(1, 1, 1);
  const p = new THREE.Vector3();

  for (let i = 0; i < rings.length; i++) {
    const ring = rings[i];
    for (let j = 0; j <= radialSegs; j++) {
      const rawU = j / radialSegs;
      const theta = rawU * Math.PI * 2;
      // Continuous monotonic texU under RepeatWrapping avoids wrap-seam quad smearing.
      // For left hands: rawU=0 (+right radial) -> 1.5 (frac 0.50), rawU=0.25 (+up dorsal) -> 1.25 (0.25),
      // rawU=0.50 (-right ulnar) -> 1.0 (0.00), rawU=0.75 (-up volar) -> 0.75 (0.75).
      const texU = mirrorU ? 1.5 - rawU : rawU * uScale;
      const anatU = mirrorU ? ((1.5 - rawU) % 1 + 1) % 1 : rawU % 1;

      const mod = ring.sculpt ? ring.sculpt(theta, anatU) : 1;
      const cx = Math.cos(theta) * ring.rx * mod;
      const cy = Math.sin(theta) * ring.ry * mod;
      p.copy(ring.center).addScaledVector(ring.right, cx).addScaledVector(ring.up, cy);
      if (ring.tangent && ring.axialShift) {
        p.addScaledVector(ring.tangent, ring.axialShift(theta, anatU));
      }
      positions.push(p.x, p.y, p.z);
      uvs.push(texU, ring.v);

      tmpColor.setRGB(1, 1, 1);
      if (ring.tint) ring.tint(theta, anatU, tmpColor);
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
    uvs.push(capStartU, first.v);
    colors.push(capStartColor[0], capStartColor[1], capStartColor[2]);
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
    uvs.push(capEndU, last.v);
    colors.push(capEndColor[0], capEndColor[1], capEndColor[2]);
    for (let j = 0; j < radialSegs; j++) {
      indices.push(centerIdx, base + j, base + j + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('uv1', geo.attributes.uv.clone());
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Weld vertex normals across the cylindrical wrap seam (j = 0 and j = radialSegs).
  const normAttr = geo.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < rings.length; i++) {
    const i0 = i * stride;
    const i1 = i0 + radialSegs;
    const nx = normAttr.getX(i0) + normAttr.getX(i1);
    const ny = normAttr.getY(i0) + normAttr.getY(i1);
    const nz = normAttr.getZ(i0) + normAttr.getZ(i1);
    const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
    normAttr.setXYZ(i0, nx * inv, ny * inv, nz * inv);
    normAttr.setXYZ(i1, nx * inv, ny * inv, nz * inv);
  }
  normAttr.needsUpdate = true;

  return geo;
}

/** Soft olive-drab brushed canvas hiking jacket sleeve material (zero diagonal corduroy ribbing). */
function createSleeveMaterial(): THREE.MeshPhysicalMaterial {
  const sleevePBR = materialLibrary.getCanvasFabric();
  return new THREE.MeshPhysicalMaterial({
    color: 0xcfd7c0,
    map: sleevePBR.map,
    normalMap: sleevePBR.normalMap,
    normalScale: new THREE.Vector2(0.10, 0.10),
    roughness: 0.97,
    metalness: 0.0,
    sheen: 0.12,
    sheenRoughness: 0.92,
    sheenColor: new THREE.Color(0xc2cab4),
    vertexColors: true,
  });
}

// Broad soft dorsal tendon & knuckle UV routes matching `web/src/diegetic/skinTextures.ts`.
// Dorsal veins are rendered smoothly by `skinTextures.ts` maps (no sharp 3D vein creases).
const EXTENSOR_TENDONS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [[0.095, 0.025], [0.138, 0.095], [0.196, 0.185]], // pinky
  [[0.185, 0.016], [0.206, 0.095], [0.234, 0.188]], // ring
  [[0.285, 0.014], [0.275, 0.095], [0.266, 0.190]], // middle
  [[0.390, 0.020], [0.354, 0.098], [0.312, 0.188]], // index
];

const INTERMETACARPAL_VALLEYS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [[0.140, 0.030], [0.172, 0.100], [0.215, 0.178]], // pinky–ring
  [[0.235, 0.024], [0.240, 0.100], [0.250, 0.180]], // ring–middle
  [[0.338, 0.026], [0.314, 0.100], [0.290, 0.180]], // middle–index
];

// Moderate, broad rounded MCP knuckle domes (+35% vs Pass 2 to restore real bone structure without sharp ribs).
const MCP_KNUCKLES: ReadonlyArray<{ u: number; v: number; amp: number; sigmaU: number; sigmaV: number }> = [
  { u: 0.095, v: 0.034, amp: 0.105, sigmaU: 0.044, sigmaV: 0.032 }, // pinky
  { u: 0.185, v: 0.024, amp: 0.128, sigmaU: 0.046, sigmaV: 0.033 }, // ring
  { u: 0.285, v: 0.020, amp: 0.148, sigmaU: 0.046, sigmaV: 0.034 }, // middle
  { u: 0.390, v: 0.026, amp: 0.128, sigmaU: 0.046, sigmaV: 0.033 }, // index
];

interface FingerSpec {
  base: THREE.Vector3;
  /** 3 or 4 distal control points along the phalanges. */
  joints: THREE.Vector3[];
  baseRx: number;
  baseRy: number;
  upHint: THREE.Vector3;
  isRight: boolean;
  hasNail?: boolean;
  nailScale?: number;
  tension?: number;
  /** Optional subtle flattening factor on volar side for barrel-pressing grip contact. */
  volarFlat?: number;
}

/** Shared phalanx cross-section scale so finger geometry and carved nail bed align exactly. */
function fingerScaleAt(t: number): number {
  const mcpSwell = 0.135 * gauss(t, 0.02, 0.110);
  // Subtle organic waisting along proximal, middle, and pre-nail distal shafts.
  const waistProx = -0.050 * gauss(t, 0.28, 0.090);
  const waistMid = -0.042 * gauss(t, 0.58, 0.080);
  const waistDist = -0.024 * gauss(t, 0.78, 0.046);
  // Gentle bony PIP (t=0.42) & DIP (t=0.72) condyle flares.
  const pipSwell = 0.095 * gauss(t, 0.42, 0.072);
  const dipSwell = 0.072 * gauss(t, 0.72, 0.062);
  // Soft rounded hemispherical fingertip dome (zero boxy/bulbous overshoot).
  const tipRound = t > 0.85 ? Math.sqrt(Math.max(0.03, 1 - ((t - 0.85) / 0.153) ** 2)) : 1.0;
  const linearTaper = 1 - t * 0.30;
  return (linearTaper + mcpSwell + waistProx + waistMid + waistDist + pipSwell + dipSwell) * tipRound;
}

/** Width half-angle (radians around dorsal pi/2) of the recessed fingernail plate. */
function nailHalfAngleAt(nV: number, nailScale: number): number {
  const cuticleRound = smoothstep(0.0, 0.26, nV);
  const tipTaper = 1 - 0.16 * smoothstep(0.74, 1.0, nV);
  const baseHalf = (0.37 + 0.175 * cuticleRound) * tipTaper;
  return baseHalf * nailScale;
}

/**
 * Builds a continuous 28-ring × 20-segment lofted anatomical finger with:
 * - gentle mid-phalanx waisting, bony PIP/DIP condyles, soft dorsal folds, fleshy volar pads
 * - deeply carved dorsal nail-bed recess (`t ∈ [0.805, 0.948]`) framed by raised paronychia lateral
 *   folds & proximal eponychium cuticle rim so fingernails NEVER float proud like stickers
 * - high-res 10×10 UV-mapped curved fingernail (`nailMat`) seated snugly inside the sculpted recess
 */
function buildFinger(
  spec: FingerSpec,
  fingerMat: THREE.MeshPhysicalMaterial,
  nailMat: THREE.MeshPhysicalMaterial,
  parent: THREE.Group
): THREE.Vector3 {
  const curve = new THREE.CatmullRomCurve3(
    [spec.base, ...spec.joints],
    false,
    'catmullrom',
    spec.tension ?? 0.45
  );
  const steps = 28;
  const radialSegs = 20;
  const nScale = spec.nailScale ?? 1.0;
  const mirrorU = !spec.isRight;
  const nailStartT = 0.805;
  const nailEndT = 0.948;
  const hasNail = spec.hasNail !== false;
  const volarFlat = spec.volarFlat ?? 0;

  const rings: LoftRing[] = [];
  const frames: Array<{ center: THREE.Vector3; right: THREE.Vector3; up: THREE.Vector3; tangent: THREE.Vector3 }> = [];
  let prevUp = spec.upHint.clone().normalize();

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const center = curve.getPoint(t);
    const tangent = curve.getTangent(t).normalize();
    const frame = makeFrame(tangent, prevUp);
    prevUp = frame.up.clone();
    frames.push({ center, right: frame.right, up: frame.up, tangent });

    const scale = fingerScaleAt(t);
    const condyleWide = 1 + 0.065 * gauss(t, 0.42, 0.058) + 0.045 * gauss(t, 0.72, 0.052);
    const distalFlat = t > 0.72 ? 1 - (t - 0.72) * 0.42 : 1.0;

    // Gentle dorsal joint fold ridges matching `skinTextures.ts` (PIP 0.42, DIP 0.715).
    const pipCrease = gauss(t, 0.39, 0.018) * 0.65 + gauss(t, 0.425, 0.019) * 0.80;
    const pipRidge = gauss(t, 0.408, 0.014) + gauss(t, 0.445, 0.014);
    const dipCrease = gauss(t, 0.695, 0.017) * 0.6 + gauss(t, 0.726, 0.018) * 0.7;
    const dipRidge = gauss(t, 0.710, 0.013);
    const volarCrease = gauss(t, 0.39, 0.018) * 0.036 + gauss(t, 0.71, 0.016) * 0.034;

    const volarProxPad = gauss(t, 0.24, 0.088) * 0.065;
    const volarMidPad = gauss(t, 0.56, 0.075) * 0.065;
    const volarDistPad = t > 0.73 ? 0.125 * Math.sin(clamp((t - 0.73) / 0.27, 0, 1) * Math.PI) : 0;

    const cuticleRidge = hasNail ? gauss(t, 0.790, 0.017) : 0;
    const inNailV = hasNail && t >= nailStartT - 0.028 && t <= nailEndT + 0.022;
    const nV = clamp((t - nailStartT) / (nailEndT - nailStartT), 0, 1);
    const nHalf = nailHalfAngleAt(nV, nScale);

    rings.push({
      center,
      right: frame.right,
      up: frame.up,
      rx: spec.baseRx * scale * condyleWide,
      ry: spec.baseRy * scale * (0.94 + 0.06 * distalFlat),
      v: t,
      sculpt: (theta) => {
        const s = Math.sin(theta);
        const dorsalW = smoothstep(0.05, 0.55, s);
        const volarW = smoothstep(0.05, 0.55, -s);
        let mod = 1 + 0.032 * Math.cos(4 * theta) * (1 - t * 0.45);

        // Smooth dorsal joint fold ridges & grooves.
        mod += dorsalW * (pipRidge * 0.016 + dipRidge * 0.014 - pipCrease * 0.018 - dipCrease * 0.016);
        // Smooth volar pads & slight barrel-contact flattening on gripping hands.
        mod += volarW * (volarProxPad + volarMidPad + volarDistPad - volarCrease - volarFlat * 0.085);

        // Deeply carved dorsal nail-bed recess framed by raised lateral paronychia folds & eponychium rim.
        if (hasNail && dorsalW > 0.001) {
          const angFromTop = Math.abs(Math.atan2(Math.sin(theta - Math.PI * 0.5), Math.cos(theta - Math.PI * 0.5)));
          if (cuticleRidge > 0.01) {
            const cutMask = 1 - smoothstep(nHalf - 0.04, nHalf + 0.19, angFromTop);
            mod += dorsalW * cuticleRidge * cutMask * 0.072;
          }
          if (inNailV) {
            const vMask =
              smoothstep(nailStartT - 0.014, nailStartT + 0.014, t) *
              (1 - smoothstep(nailEndT - 0.012, nailEndT + 0.016, t));
            const bedMask = 1 - smoothstep(nHalf - 0.04, nHalf + 0.035, angFromTop);
            mod -= dorsalW * bedMask * vMask * 0.140;
            const foldDist = Math.abs(angFromTop - (nHalf + 0.085));
            const foldMask = Math.exp(-0.5 * (foldDist / 0.078) ** 2);
            mod += dorsalW * foldMask * vMask * 0.075;
          }
        }

        return mod;
      },
      tint: (theta, _anatU, out) => {
        const s = Math.sin(theta);
        const volarShadow = Math.max(0, -s) * 0.07;
        const dorsal = Math.max(0, s);
        const eponychiumAO = hasNail && cuticleRidge > 0.2 && dorsal > 0.55 ? 0.06 : 0;
        out.setRGB(
          1.0 - volarShadow - eponychiumAO * 0.45,
          0.995 - volarShadow - eponychiumAO,
          0.99 - volarShadow * 0.9 - eponychiumAO
        );
      },
    });
  }

  const fingerGeo = loftRings(rings, radialSegs, {
    capStart: true,
    capEnd: true,
    mirrorU,
    capStartU: 0.25,
    capEndU: 0.75,
    capStartColor: [1.0, 0.995, 0.99],
    capEndColor: [1.0, 0.96, 0.94],
  });
  // Smooth dorsal normals on proximal root rings toward frame.up so fingers exit the palm tangentially.
  const fNorm = fingerGeo.attributes.normal as THREE.BufferAttribute;
  const fStride = radialSegs + 1;
  const tmpN = new THREE.Vector3();
  for (let i = 0; i <= 4; i++) {
    const ringBlend = (1 - i / 5) * 0.52;
    const up = frames[i].up;
    for (let j = 0; j <= radialSegs; j++) {
      const theta = (j / radialSegs) * Math.PI * 2;
      const dorsalW = smoothstep(-0.05, 0.55, Math.sin(theta));
      if (dorsalW < 0.001) continue;
      const idx = i * fStride + j;
      tmpN.fromBufferAttribute(fNorm, idx).lerp(up, ringBlend * dorsalW).normalize();
      fNorm.setXYZ(idx, tmpN.x, tmpN.y, tmpN.z);
    }
  }
  fNorm.needsUpdate = true;
  parent.add(new THREE.Mesh(fingerGeo, fingerMat));

  const sampleFrame = (t: number) => {
    const f = clamp(t, 0, 1) * steps;
    const i0 = Math.min(steps - 1, Math.floor(f));
    const a = f - i0;
    const f0 = frames[i0];
    const f1 = frames[i0 + 1];
    return {
      center: f0.center.clone().lerp(f1.center, a),
      right: f0.right.clone().lerp(f1.right, a).normalize(),
      up: f0.up.clone().lerp(f1.up, a).normalize(),
    };
  };

  // High-res 10×10 UV-mapped curved fingernail tucked deeply inside the sculpted nail bed.
  if (hasNail) {
    const nailLenSegs = 10;
    const nailWidSegs = 10;
    const nailPos: number[] = [];
    const nailUV: number[] = [];
    const nailCol: number[] = [];
    const nailIdx: number[] = [];

    for (let i = 0; i <= nailLenSegs; i++) {
      const nV = i / nailLenSegs; // 0 = cuticle, 1 = free edge
      const t = nailStartT + nV * (nailEndT - nailStartT);
      const fr = sampleFrame(t);
      const scale = fingerScaleAt(t);
      const condyleWide = 1 + 0.045 * gauss(t, 0.72, 0.052);
      const distalFlat = t > 0.72 ? 1 - (t - 0.72) * 0.42 : 1.0;

      // Seat cuticle deep under eponychium (0.878), mid-plate snug inside recess (0.932), gentle free edge (0.942).
      const embedProfile =
        0.878 +
        0.044 * smoothstep(0.0, 0.28, nV) +
        0.010 * Math.sin(nV * Math.PI) +
        0.012 * smoothstep(0.76, 1.0, nV);
      const baseRx = spec.baseRx * scale * condyleWide;
      const baseRy = spec.baseRy * scale * (0.94 + 0.06 * distalFlat);
      const halfAngle = nailHalfAngleAt(nV, nScale) * 0.94;

      for (let j = 0; j <= nailWidSegs; j++) {
        const w = j / nailWidSegs;
        const rel = w * 2 - 1;
        const theta = Math.PI * 0.5 + rel * halfAngle;
        const cArch = 1 - 0.072 * rel * rel;
        const pt = fr.center
          .clone()
          .addScaledVector(fr.right, Math.cos(theta) * baseRx * (0.93 + 0.07 * embedProfile))
          .addScaledVector(fr.up, Math.sin(theta) * baseRy * embedProfile * cArch);
        nailPos.push(pt.x, pt.y, pt.z);
        nailUV.push(w, nV);
        const marginAO = 1 - 0.11 * rel * rel - 0.09 * (1 - smoothstep(0.0, 0.18, nV));
        nailCol.push(marginAO, marginAO, marginAO);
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
    nailGeo.setAttribute('uv', new THREE.Float32BufferAttribute(nailUV, 2));
    nailGeo.setAttribute('uv1', nailGeo.attributes.uv.clone());
    nailGeo.setAttribute('color', new THREE.Float32BufferAttribute(nailCol, 3));
    nailGeo.setIndex(nailIdx);
    nailGeo.computeVertexNormals();
    parent.add(new THREE.Mesh(nailGeo, nailMat));
  }

  const last = frames[steps];
  return last.center.clone().addScaledVector(last.up, -spec.baseRy * 0.30);
}

/**
 * Builds a generous, smoothly rounded sloping U-shaped skin-web saddle spanning organically between
 * adjacent metacarpal heads and proximal phalanges (strictly outward normals on both hands).
 */
function buildInterdigitalWeb(
  edgeA: readonly [THREE.Vector3, THREE.Vector3],
  edgeB: readonly [THREE.Vector3, THREE.Vector3],
  uStart: number,
  uEnd: number,
  isRight: boolean,
  armMat: THREE.MeshPhysicalMaterial,
  parent: THREE.Group,
  options?: { segU?: number; segV?: number; thickness?: number; scallop?: number; dorsalVEnd?: number }
): void {
  const segU = options?.segU ?? 8;
  const segV = options?.segV ?? 6;
  const thickness = options?.thickness ?? 0.0036;
  const scallop = options?.scallop ?? 0.0055;
  const vEnd = options?.dorsalVEnd ?? 0.044;

  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const p = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();

  // Order left-to-right (a -> b along +X) regardless of handedness so winding is strictly outward.
  const leftEdge = edgeA[0].x <= edgeB[0].x ? edgeA : edgeB;
  const rightEdge = edgeA[0].x <= edgeB[0].x ? edgeB : edgeA;

  for (let side = 0; side < 2; side++) {
    const isDorsal = side === 0;
    const baseOffset = pos.length / 3;

    for (let iv = 0; iv <= segV; iv++) {
      const f = iv / segV; // 0 = thin rounded distal commissure edge, 1 = deep inside palm MCP
      a.lerpVectors(leftEdge[0], leftEdge[1], f);
      b.lerpVectors(rightEdge[0], rightEdge[1], f);

      for (let iu = 0; iu <= segU; iu++) {
        const w = iu / segU;
        p.lerpVectors(a, b, w);
        const mid = Math.sin(w * Math.PI);
        // Gentle concave U-recess dipping slightly proximally at center of commissure.
        p.z += mid * (1 - f) * scallop;
        // Soft thin skin fold tapering smoothly to a rounded 1 mm edge at the distal commissure.
        const halfH = thickness * (0.28 + 0.72 * f);
        // Real human dorsal web slopes gently downward from dorsal knuckles toward palmar commissure.
        const slopeDrop = (1 - f) * 0.0032 * (0.35 + 0.65 * mid);
        if (isDorsal) {
          p.y += halfH - slopeDrop;
        } else {
          p.y -= halfH + slopeDrop * 0.35;
        }
        pos.push(p.x, p.y, p.z);

        const rawU = isRight
          ? uEnd + (uStart - uEnd) * w
          : uStart + (uEnd - uStart) * w;
        const mapU = isDorsal
          ? (isRight ? rawU : 1.5 - rawU)
          : (isRight ? 0.75 + (w - 0.5) * 0.14 : 1.5 - (0.75 + (w - 0.5) * 0.14));
        uv.push(mapU, 0.014 + f * (vEnd - 0.014));

        const ao = (isDorsal ? 0.97 : 0.90) - mid * (1 - f) * 0.06;
        col.push(ao, ao * 0.97, ao * 0.95);
      }
    }

    const stride = segU + 1;
    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        const i0 = baseOffset + iv * stride + iu;
        const i1 = i0 + 1;
        const i2 = i0 + stride;
        const i3 = i2 + 1;
        if (isDorsal) {
          idx.push(i0, i2, i1, i1, i2, i3);
        } else {
          idx.push(i0, i1, i2, i1, i3, i2);
        }
      }
    }
  }

  // Soft narrow distal commissure lip bridging dorsal & palmar web sheets (normal toward -Z).
  const dorsalBase = 0;
  const palmarBase = (segV + 1) * (segU + 1);
  for (let iu = 0; iu < segU; iu++) {
    const d0 = dorsalBase + iu;
    const d1 = d0 + 1;
    const v0 = palmarBase + iu;
    const v1 = v0 + 1;
    idx.push(d0, d1, v0, d1, v1, v0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('uv1', geo.attributes.uv.clone());
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  parent.add(new THREE.Mesh(geo, armMat));
}

/**
 * Smooth continuous convex-to-concave first-web (thumb–index) skin saddle with zero concentric
 * staircase rings or perpendicular seam folds — directly matches `image_6.png` & `image_7.png`.
 */
function buildSmoothThumbWebSaddle(
  isRight: boolean,
  indexSideEdge: readonly [THREE.Vector3, THREE.Vector3],
  thumbSideEdge: readonly [THREE.Vector3, THREE.Vector3],
  armMat: THREE.MeshPhysicalMaterial,
  parent: THREE.Group
): void {
  const segU = 12;
  const segV = 10;
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];

  const leftEdge = indexSideEdge[0].x <= thumbSideEdge[0].x ? indexSideEdge : thumbSideEdge;
  const rightEdge = indexSideEdge[0].x <= thumbSideEdge[0].x ? thumbSideEdge : indexSideEdge;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const p = new THREE.Vector3();

  for (let side = 0; side < 2; side++) {
    const isDorsal = side === 0;
    const baseOffset = pos.length / 3;

    for (let iv = 0; iv <= segV; iv++) {
      const f = iv / segV; // 0 = curved leading web margin, 1 = deep inside palm thenar
      a.lerpVectors(leftEdge[0], leftEdge[1], f);
      b.lerpVectors(rightEdge[0], rightEdge[1], f);

      for (let iu = 0; iu <= segU; iu++) {
        const w = iu / segU;
        p.lerpVectors(a, b, w);
        const mid = Math.sin(w * Math.PI);
        // Smooth concave hammock bow dipping naturally backward between thumb & index.
        p.z += mid * (1 - f) * 0.015;
        // Soft rounded convex thickness thickening smoothly into the fleshy radial palm.
        const pillow = 0.0038 + 0.0044 * f + 0.0024 * Math.sin(f * Math.PI * 0.85);
        if (isDorsal) {
          p.y += pillow * (0.65 + 0.35 * (1 - mid)) - (1 - f) * mid * 0.0018;
        } else {
          p.y -= pillow * (0.78 + 0.22 * mid);
        }
        pos.push(p.x, p.y, p.z);

        // Smooth dorsal/radial UV coordinates (never compressed across radial edges).
        const uBase = isDorsal
          ? THREE.MathUtils.lerp(0.39, 0.50, isRight ? 1 - w : w)
          : THREE.MathUtils.lerp(0.55, 0.65, isRight ? 1 - w : w);
        const mapU = isRight ? uBase : 1.5 - uBase;
        uv.push(mapU, 0.052 + f * 0.095);

        const shade = (isDorsal ? 0.99 : 0.93) - mid * (1 - f) * 0.035;
        col.push(shade, shade * 0.97, shade * 0.95);
      }
    }

    const stride = segU + 1;
    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        const i0 = baseOffset + iv * stride + iu;
        const i1 = i0 + 1;
        const i2 = i0 + stride;
        const i3 = i2 + 1;
        if (isDorsal) {
          idx.push(i0, i2, i1, i1, i2, i3);
        } else {
          idx.push(i0, i1, i2, i1, i3, i2);
        }
      }
    }
  }

  // Smooth rounded leading edge bridging dorsal & palmar web sheets.
  const dorsalBase = 0;
  const palmarBase = (segV + 1) * (segU + 1);
  for (let iu = 0; iu < segU; iu++) {
    const d0 = dorsalBase + iu;
    const d1 = d0 + 1;
    const v0 = palmarBase + iu;
    const v1 = v0 + 1;
    idx.push(d0, d1, v0, d1, v1, v0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('uv1', geo.attributes.uv.clone());
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  parent.add(new THREE.Mesh(geo, armMat));
}

/**
 * Builds a soft rolled-up olive-canvas hiking jacket sleeve wrapping smoothly around a limb curve
 * with rounded cuff folds, tucked dark contact interior, and gentle brushed-fabric drape (no corduroy).
 */
function buildRolledSleeve(
  curve: THREE.CatmullRomCurve3,
  tStart: number,
  tEnd: number,
  rxFn: (t: number) => number,
  ryFn: (t: number) => number,
  upHint: THREE.Vector3,
  sleeveMat: THREE.MeshPhysicalMaterial,
  parent: THREE.Group
): void {
  const segs = 24;
  const radialSegs = 28;
  const rings: LoftRing[] = [];
  let prevUp = upHint.clone().normalize();

  for (let i = 0; i <= segs; i++) {
    const f = i / segs;
    const t = THREE.MathUtils.lerp(tStart, tEnd, f);
    const center = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    const frame = makeFrame(tangent, prevUp);
    prevUp = frame.up.clone();

    // Soft rounded double-folded cuff near tStart curving neatly onto bare skin.
    const outerRoll = 0.0105 * gauss(f, 0.068, 0.052);
    const secondFold = 0.0068 * gauss(f, 0.172, 0.048);
    const hemTuck = -0.0072 * gauss(f, 0.0, 0.022);
    const baseRx = rxFn(t) + 0.0080 + outerRoll + secondFold + hemTuck;
    const baseRy = ryFn(t) + 0.0080 + outerRoll + secondFold + hemTuck;

    rings.push({
      center,
      right: frame.right,
      up: frame.up,
      rx: baseRx,
      ry: baseRy,
      v: f * 1.15,
      sculpt: (theta) => {
        const env = 0.25 + 0.75 * Math.sin(Math.min(1, f * 1.12) * Math.PI);
        // Pure axial gathers along cuff circumference (zero diagonal corduroy twist).
        const axialGather =
          0.034 * Math.sin(theta * 3 + 0.5) * Math.sin(f * Math.PI) +
          0.018 * Math.cos(theta * 5 + 1.2) * (1 - f * 0.35);
        const gravity = Math.max(0, -Math.sin(theta)) * 0.036 * smoothstep(0.12, 0.65, f);
        return 1 + axialGather * env + gravity;
      },
      tint: (theta, _anatU, out) => {
        const light = 0.88 + 0.13 * Math.sin(theta) - (f < 0.055 ? 0.34 : 0);
        const foldAO = 0.046 * Math.sin(theta * 3 + 0.5) * Math.sin(f * Math.PI);
        const seamCrease = gauss(f, 0.130, 0.022) * 0.13;
        out.setRGB(
          light + foldAO - seamCrease,
          light + foldAO - seamCrease,
          light + foldAO * 0.85 - seamCrease
        );
      },
    });
  }

  // Deep dark inner cuff shadow rim closing cleanly onto the bare forearm skin.
  const rimCenter = curve.getPointAt(tStart);
  const rimTangent = curve.getTangentAt(tStart).normalize();
  const rimFrame = makeFrame(rimTangent, upHint);
  rings.unshift({
    center: rimCenter.clone().addScaledVector(rimTangent, 0.018),
    right: rimFrame.right,
    up: rimFrame.up,
    rx: rxFn(tStart) * 0.985,
    ry: ryFn(tStart) * 0.985,
    v: 0.0,
    tint: (_theta, _u, out) => out.setRGB(0.16, 0.18, 0.15),
  });

  parent.add(
    new THREE.Mesh(
      loftRings(rings, radialSegs, { uScale: 1.0 }),
      sleeveMat
    )
  );
}

/**
 * Computes the anatomical distal metacarpal knuckle arch (meters along +Z proximal):
 * middle knuckle sits furthest forward (-0.004 m), index/ring ~+0.002 m, pinky markedly
 * proximal (+0.014 m), matching `image_6.png` and eliminating the blunt bread-loaf cliff wall.
 */
function metacarpalArchZ(anatU: number): number {
  const baseProx = 0.0055;
  const middleDist = -0.0025 * gaussU(anatU, 0.285, 0.090);
  const indexRing = 0.0022 * (gaussU(anatU, 0.390, 0.075) + gaussU(anatU, 0.185, 0.075));
  const pinkyPull = 0.0120 * gaussU(anatU, 0.080, 0.088);
  const ulnarPull = 0.0095 * gaussU(anatU, 0.98, 0.085);
  const radialPull = 0.0085 * gaussU(anatU, 0.52, 0.090);
  return baseProx + middleDist + indexRing + pinkyPull + ulnarPull + radialPull;
}

/**
 * Builds the continuous, strictly C¹-smooth 44-ring × 40-segment forearm + wrist + palm loft:
 *   +X = ulnar/pinky (right hand), -X = radial/thumb (mirrored on left hand via `mirrorU`)
 *   +Y = dorsal (back of hand)
 *   -Z = forward (toward fingertips), +Z = proximal (toward elbow)
 *
 * All angular & axial sculpting terms use smoothstep/Gaussian transitions with zero hard `if`
 * steps and zero knife-sharp vein ridges, eliminating every diagonal seam across 360°.
 */
function buildCanonicalForearmAndPalm(
  isRight: boolean,
  forearmCurve: THREE.CatmullRomCurve3,
  armMat: THREE.MeshPhysicalMaterial,
  sleeveMat: THREE.MeshPhysicalMaterial,
  sleeveStartT: number,
  parent: THREE.Group,
  dorsalHint = new THREE.Vector3(0, 1, 0),
  forearmBulk = 1.0,
  addWatchAO = false
): void {
  const mirrorU = !isRight;
  const steps = 44;
  const radialSegs = 40;
  const rings: LoftRing[] = [];
  let prevUp = dorsalHint.clone().normalize();

  // Graceful tapered forearm (`image_5.png`) preserving flush Watch3D wrist seat across t ∈ [0.165, 0.205].
  const rxAt = (t: number) => {
    if (t < 0.165) {
      const p = t / 0.165;
      const knuckleRound = 0.0018 * Math.sin(Math.min(1, p * 3.8) * Math.PI * 0.5);
      return THREE.MathUtils.lerp(0.0328, 0.0282, smoothstep(0.0, 1.0, p)) + knuckleRound * (1 - p);
    }
    if (t < 0.205) return 0.0282;
    const f = (t - 0.205) / 0.795;
    const belly = 0.0156 * Math.sin(Math.pow(f, 0.85) * Math.PI * 0.76) * forearmBulk;
    const elbowBase = 0.0030 * f * forearmBulk;
    return 0.0282 + belly + elbowBase;
  };
  const ryAt = (t: number) => {
    if (t < 0.165) {
      const p = t / 0.165;
      // Taper palm thickness down smoothly to 0.0086 m matching proximal finger radii.
      return THREE.MathUtils.lerp(0.0086, 0.0182, smoothstep(0.0, 1.0, p));
    }
    if (t < 0.205) return 0.0182;
    const f = (t - 0.205) / 0.795;
    const belly = 0.0136 * Math.sin(Math.pow(f, 0.86) * Math.PI * 0.74) * forearmBulk;
    const elbowBase = 0.0024 * f * forearmBulk;
    return 0.0182 + belly + elbowBase;
  };

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const center = forearmCurve.getPointAt(t);
    const tangent = forearmCurve.getTangentAt(t).normalize();
    const frame = makeFrame(tangent, prevUp);
    prevUp = frame.up.clone();

    const rx = rxAt(t);
    const ry = ryAt(t);
    const palmMask = 1 - smoothstep(0.145, 0.205, t);
    const archFade = 1 - smoothstep(0.0, 0.135, t);
    const forearmMask = smoothstep(0.185, 0.255, t);
    const tendonEnv = smoothstep(0.020, 0.060, t) * (1 - smoothstep(0.142, 0.190, t));
    const knuckleEnv = 1 - smoothstep(0.036, 0.086, t);
    // Gentle rounded ulnar styloid bump proximal to watch strap edge (t = 0.218).
    const ulnarStyloidV = gauss(t, 0.218, 0.020) * smoothstep(0.194, 0.208, t);
    const snuffboxV = gauss(t, 0.145, 0.026);
    const palmHollowV = gauss(t, 0.100, 0.042);
    const padFadeOut = 1 - smoothstep(0.135, 0.168, t);
    const thenarV = gauss(t, 0.118, 0.046) * smoothstep(0.020, 0.058, t) * padFadeOut;
    const hypoV = gauss(t, 0.118, 0.048) * smoothstep(0.018, 0.054, t) * padFadeOut;
    const strapMute = 1 - 0.94 * (smoothstep(0.148, 0.164, t) * (1 - smoothstep(0.194, 0.210, t)));
    // Soft cuff-to-skin & watch-lug contact AO bands.
    const cuffShadow = smoothstep(sleeveStartT - 0.052, sleeveStartT + 0.008, t) * 0.36;
    const watchAO = addWatchAO ? gauss(t, 0.180, 0.026) * 0.14 : 0;

    const tendonUs = palmMask > 0.001 ? EXTENSOR_TENDONS.map((r) => samplePolylineUAtV(r, t)) : null;
    const valleyUs = palmMask > 0.001 ? INTERMETACARPAL_VALLEYS.map((r) => samplePolylineUAtV(r, t)) : null;

    rings.push({
      center,
      right: frame.right,
      up: frame.up,
      rx,
      ry,
      v: t,
      tangent,
      axialShift: archFade > 0.001 ? (_theta, anatU) => metacarpalArchZ(anatU) * archFade : undefined,
      sculpt: (theta, anatU) => {
        const sy = Math.sin(theta);
        const dorsalW = smoothstep(-0.08, 0.52, sy);
        const volarW = smoothstep(0.28, -0.32, sy);
        let mod = 1.0;

        if (palmMask > 0.001) {
          mod += 0.062 * Math.cos(4 * theta) * palmMask * strapMute;

          // Moderate broad organic dorsal extensor tendons (+40% vs Pass 2 puffy dorsum; zero sharp ribs).
          if (tendonUs && valleyUs && tendonEnv > 0.001 && dorsalW > 0.001) {
            let tendonRelief = 0;
            for (let k = 0; k < 4; k++) {
              tendonRelief += 0.044 * gaussU(anatU, tendonUs[k], 0.032);
            }
            for (let k = 0; k < 3; k++) {
              tendonRelief -= 0.024 * gaussU(anatU, valleyUs[k], 0.036);
            }
            mod += dorsalW * tendonEnv * strapMute * tendonRelief;
          }

          // Moderate broad rounded MCP knuckle domes.
          if (knuckleEnv > 0.001 && dorsalW > 0.001) {
            let kn = 0;
            for (let k = 0; k < 4; k++) {
              const mk = MCP_KNUCKLES[k];
              kn += mk.amp * gaussU(anatU, mk.u, mk.sigmaU) * gauss(t, mk.v, mk.sigmaV);
            }
            // Smooth dorsal drop right across inter-knuckle valleys so palm tucks under finger roots.
            const distalDipEnv = 1 - smoothstep(0.0, 0.068, t);
            const vDip =
              gaussU(anatU, 0.140, 0.036) +
              gaussU(anatU, 0.235, 0.036) +
              gaussU(anatU, 0.338, 0.038);
            mod += dorsalW * (knuckleEnv * kn - distalDipEnv * 0.28 * vDip);
          }

          // Subtle anatomical snuffbox hollow at radial wrist/thumb base.
          if (snuffboxV > 0.005) {
            mod -= 0.044 * gaussU(anatU, 0.465, 0.042) * snuffboxV * strapMute;
          }

          // Fleshy thenar & hypothenar palm pads + gentle central palm hollow.
          if (volarW > 0.001) {
            mod += volarW * (0.24 * gaussU(anatU, 0.62, 0.080) * thenarV);
            mod += volarW * (0.14 * gaussU(anatU, 0.88, 0.072) * hypoV);
            mod -= volarW * (0.095 * gaussU(anatU, 0.745, 0.068) * palmHollowV);
          }
        }

        // Rounded ulnar styloid bone knob proximal to watch strap (`image_5.png`).
        if (ulnarStyloidV > 0.005) {
          mod += 0.105 * gaussU(anatU, 0.065, 0.056) * ulnarStyloidV;
        }

        // Strictly C¹-smooth forearm musculature.
        if (forearmMask > 0.001) {
          const f = clamp((t - 0.19) / 0.81, 0, 1);
          const brachio = 0.088 * gaussU(anatU, 0.44, 0.115) * gauss(f, 0.62, 0.29);
          const flexorMass = 0.070 * gaussU(anatU, 0.86, 0.120) * gauss(f, 0.54, 0.28);
          const extensorMass = 0.038 * gaussU(anatU, 0.24, 0.105) * gauss(f, 0.50, 0.29);
          const wristFlexor = 0.036 * gaussU(anatU, 0.745, 0.052) * gauss(t, 0.28, 0.105) * strapMute;
          mod += forearmMask * (brachio + flexorMass + extensorMass + wristFlexor);
        }

        return mod;
      },
      tint: (theta, anatU, out) => {
        const sy = Math.sin(theta);
        const volarShadow = Math.max(0, -sy) * 0.075;
        let valleyAO = 0;
        if (valleyUs && tendonEnv > 0.01 && sy > 0.15) {
          for (let k = 0; k < 3; k++) {
            valleyAO += 0.028 * gaussU(anatU, valleyUs[k], 0.034);
          }
          valleyAO *= tendonEnv * smoothstep(0.15, 0.55, sy);
        }
        const totalDark = volarShadow + valleyAO + cuffShadow + watchAO;
        out.setRGB(1.0 - totalDark, 0.995 - totalDark, 0.99 - totalDark * 0.92);
      },
    });
  }

  // Recessed compact 5-ring cap tucked completely inside flared finger roots (zero protruding palm tongue!).
  const tipCenter = forearmCurve.getPointAt(0);
  const tipTangent = forearmCurve.getTangentAt(0).normalize();
  const tipFrame = makeFrame(tipTangent, dorsalHint);
  const r0x = rxAt(0);
  const r0y = ryAt(0);
  for (const [dist, sx, sy, vVal, shade] of [
    [0.0010, 0.92, 0.84, 0.0040, 1.00],
    [0.0020, 0.80, 0.68, 0.0028, 1.00],
    [0.0029, 0.64, 0.50, 0.0018, 0.998],
    [0.0037, 0.44, 0.32, 0.0009, 0.995],
    [0.0044, 0.24, 0.16, 0.0002, 0.992],
  ] as const) {
    rings.unshift({
      center: tipCenter.clone().addScaledVector(tipTangent, -dist),
      right: tipFrame.right,
      up: tipFrame.up,
      rx: r0x * sx,
      ry: r0y * sy,
      v: vVal,
      tangent: tipTangent,
      axialShift: (_theta, anatU) => metacarpalArchZ(anatU),
      sculpt: (theta, anatU) => {
        const dorsalW = smoothstep(0.0, 0.6, Math.sin(theta));
        // Steep dorsal dip across inter-knuckle valleys so cap always tucks beneath finger shafts/webs.
        const valleyDip =
          gaussU(anatU, 0.140, 0.036) +
          gaussU(anatU, 0.235, 0.036) +
          gaussU(anatU, 0.338, 0.038);
        return 1 + 0.035 * gaussU(anatU, 0.285, 0.14) - 0.03 * gaussU(anatU, 0.06, 0.08) - dorsalW * 0.30 * valleyDip;
      },
      tint: (_theta, _u, out) => out.setRGB(shade, shade * 0.995, shade * 0.99),
    });
  }

  const palmGeo = loftRings(rings, radialSegs, {
    capStart: true,
    capEnd: true,
    mirrorU,
    capStartU: 0.25,
    capEndU: 0.25,
    capStartColor: [1.0, 0.995, 0.99],
  });

  // Blend dorsal vertex normals on the distal palm cap & knuckle rings toward tipFrame.up so the
  // palm-to-finger exit plane is shaded smoothly with zero dark C-ring normal drop or red night lip.
  const pNorm = palmGeo.attributes.normal as THREE.BufferAttribute;
  const pStride = radialSegs + 1;
  const blendWeights = [0.96, 0.95, 0.92, 0.86, 0.76, 0.56, 0.36, 0.18];
  const nTmp = new THREE.Vector3();
  for (let i = 0; i < blendWeights.length; i++) {
    const bw = blendWeights[i];
    for (let j = 0; j <= radialSegs; j++) {
      const theta = (j / radialSegs) * Math.PI * 2;
      const dorsalW = smoothstep(-0.12, 0.48, Math.sin(theta));
      if (dorsalW < 0.001) continue;
      const idx = i * pStride + j;
      nTmp.fromBufferAttribute(pNorm, idx).lerp(tipFrame.up, bw * dorsalW).normalize();
      pNorm.setXYZ(idx, nTmp.x, nTmp.y, nTmp.z);
    }
  }
  const capCenterIdx = rings.length * pStride;
  pNorm.setXYZ(capCenterIdx, tipFrame.up.x, tipFrame.up.y, tipFrame.up.z);
  pNorm.needsUpdate = true;

  parent.add(new THREE.Mesh(palmGeo, armMat));

  // Rolled olive canvas hiking jacket sleeve (leaves wrist & lower forearm authentically bare!).
  buildRolledSleeve(forearmCurve, sleeveStartT, 1.0, rxAt, ryAt, dorsalHint, sleeveMat, parent);
}

/**
 * Modeled after user reference `image_7.png`:
 * Right dorsal three-quarter pointing hand + full 0.52 m tapered forearm extending off bottom-right.
 * Origin (0, 0, 0) sits right at the pad of the pointing index fingertip.
 */
export function buildPointingRightArm(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'SculptedPointingRightArm';

  const handGroup = new THREE.Group();
  root.add(handGroup);

  const { armMat, fingerMat, nailMat } = getAnatomicalSkinMaterials();
  const sleeveMat = createSleeveMaterial();

  const forearmCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.0, 0.0, 0.0), // MCP knuckle line
    new THREE.Vector3(0.002, -0.002, 0.052), // mid palm
    new THREE.Vector3(0.006, -0.003, 0.102), // wrist
    new THREE.Vector3(0.022, -0.006, 0.215), // mid forearm
    new THREE.Vector3(0.048, -0.012, 0.36), // upper forearm
    new THREE.Vector3(0.072, -0.018, 0.52), // off-screen past elbow
  ]);

  buildCanonicalForearmAndPalm(true, forearmCurve, armMat, sleeveMat, 0.44, handGroup, new THREE.Vector3(0, 1, 0), 0.94);

  // Extended index finger with gentle natural curvature and smoothly rounded tip (`image_7.png`).
  const indexTip = buildFinger(
    {
      base: new THREE.Vector3(-0.027, 0.001, 0.014),
      joints: [
        new THREE.Vector3(-0.029, 0.0035, -0.021),
        new THREE.Vector3(-0.031, 0.0030, -0.056),
        new THREE.Vector3(-0.032, 0.0005, -0.082),
      ],
      baseRx: 0.0092,
      baseRy: 0.0086,
      upHint: new THREE.Vector3(0, 1, 0),
      isRight: true,
      nailScale: 0.94,
    },
    fingerMat,
    nailMat,
    handGroup
  );

  // 3 distinct, plump rounded curled fingers tucked smoothly beneath the extended index line (`image_7.png`).
  const curledSpecs: FingerSpec[] = [
    {
      // Middle — rounded dorsal proximal phalanx & PIP bend sitting cleanly below index
      base: new THREE.Vector3(-0.007, 0.001, 0.014),
      joints: [
        new THREE.Vector3(-0.006, -0.003, -0.021),
        new THREE.Vector3(-0.005, -0.018, -0.014),
        new THREE.Vector3(-0.005, -0.027, 0.008),
      ],
      baseRx: 0.0095,
      baseRy: 0.0089,
      upHint: new THREE.Vector3(0, 1, 0),
      isRight: true,
      hasNail: false,
    },
    {
      // Ring — rounded PIP knuckle stepped gently back & lower right beside middle
      base: new THREE.Vector3(0.012, -0.002, 0.017),
      joints: [
        new THREE.Vector3(0.013, -0.005, -0.015),
        new THREE.Vector3(0.014, -0.019, -0.007),
        new THREE.Vector3(0.013, -0.027, 0.014),
      ],
      baseRx: 0.0087,
      baseRy: 0.0082,
      upHint: new THREE.Vector3(0, 1, 0),
      isRight: true,
      hasNail: false,
    },
    {
      // Pinky — clearly rounded slimmer curl stepped proximal & lower
      base: new THREE.Vector3(0.028, -0.005, 0.022),
      joints: [
        new THREE.Vector3(0.030, -0.009, -0.006),
        new THREE.Vector3(0.031, -0.020, 0.002),
        new THREE.Vector3(0.029, -0.026, 0.020),
      ],
      baseRx: 0.0073,
      baseRy: 0.0069,
      upHint: new THREE.Vector3(0, 1, 0),
      isRight: true,
      hasNail: false,
    },
  ];
  for (const s of curledSpecs) {
    buildFinger(s, fingerMat, nailMat, handGroup);
  }

  // 3 thin, softly sloped concave U-shaped interdigital webs tucked between finger centers.
  buildInterdigitalWeb(
    [new THREE.Vector3(-0.023, 0.001, -0.004), new THREE.Vector3(-0.023, 0.001, 0.017)],
    [new THREE.Vector3(-0.010, 0.001, -0.005), new THREE.Vector3(-0.010, 0.001, 0.017)],
    0.295,
    0.378,
    true,
    armMat,
    handGroup,
    { thickness: 0.0034, scallop: 0.004 }
  );
  buildInterdigitalWeb(
    [new THREE.Vector3(-0.004, 0.000, -0.004), new THREE.Vector3(-0.004, 0.000, 0.017)],
    [new THREE.Vector3(0.009, -0.001, -0.001), new THREE.Vector3(0.009, -0.001, 0.018)],
    0.195,
    0.275,
    true,
    armMat,
    handGroup,
    { thickness: 0.0034, scallop: 0.004 }
  );
  buildInterdigitalWeb(
    [new THREE.Vector3(0.015, -0.002, 0.002), new THREE.Vector3(0.015, -0.002, 0.020)],
    [new THREE.Vector3(0.025, -0.003, 0.007), new THREE.Vector3(0.025, -0.003, 0.023)],
    0.105,
    0.175,
    true,
    armMat,
    handGroup,
    { thickness: 0.0030, scallop: 0.003 }
  );

  // Relaxed softer outward-angled thumb with slim tapered distal tip (`image_7.png`).
  buildFinger(
    {
      base: new THREE.Vector3(-0.020, -0.007, 0.072),
      joints: [
        new THREE.Vector3(-0.044, -0.006, 0.042),
        new THREE.Vector3(-0.062, -0.003, 0.013),
        new THREE.Vector3(-0.066, 0.002, -0.016),
      ],
      baseRx: 0.0118,
      baseRy: 0.0102,
      upHint: new THREE.Vector3(-0.62, 0.78, 0),
      isRight: true,
      nailScale: 0.88,
    },
    fingerMat,
    nailMat,
    handGroup
  );

  // Smooth continuous concave first-web skin saddle tucked cleanly inside thumb shaft (`image_7.png`).
  buildSmoothThumbWebSaddle(
    true,
    [new THREE.Vector3(-0.028, -0.002, 0.006), new THREE.Vector3(-0.026, -0.004, 0.052)],
    [new THREE.Vector3(-0.052, -0.004, 0.012), new THREE.Vector3(-0.038, -0.006, 0.052)],
    armMat,
    handGroup
  );

  // Orthonormal right-handed basis matching `image_7.png`.
  const dirFingers = new THREE.Vector3(-0.45, 0.76, -0.46).normalize();
  const colZ = dirFingers.clone().negate();
  const dorsalHint = new THREE.Vector3(0.18, 0.25, 0.95).normalize();
  const colX = new THREE.Vector3().crossVectors(dorsalHint, colZ).normalize();
  const colY = new THREE.Vector3().crossVectors(colZ, colX).normalize();
  const basis = new THREE.Matrix4().makeBasis(colX, colY, colZ);
  handGroup.quaternion.setFromRotationMatrix(basis);

  // Shift handGroup so exact volar pad of the index fingertip sits at local (0, 0, 0).
  const tipInRoot = indexTip.clone().applyQuaternion(handGroup.quaternion);
  handGroup.position.sub(tipInRoot);

  return root;
}

/**
 * Modeled after user references `image_5.png` & `image_6.png`:
 * Left forearm + bare sculpted wrist + dorsal left hand with 5 naturally proportioned,
 * tapered, gently relaxed fingers emerging smoothly from sloping U-shaped webs.
 * Origin (0, 0, 0) sits at center of dorsal wrist strap seat facing +Z (toward camera).
 */
export function buildWatchLeftArm(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'SculptedWatchLeftArm';

  const armGroup = new THREE.Group();
  root.add(armGroup);

  const { armMat, fingerMat, nailMat } = getAnatomicalSkinMaterials();
  const sleeveMat = createSleeveMaterial();

  const forearmCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.0, 0.0, 0.0), // MCP knuckle line
    new THREE.Vector3(0.0, -0.001, 0.052), // mid palm
    new THREE.Vector3(0.0, -0.001, 0.1), // wrist (watch seat!)
    new THREE.Vector3(-0.004, -0.002, 0.23), // mid forearm
    new THREE.Vector3(-0.012, -0.005, 0.38), // upper forearm
    new THREE.Vector3(-0.02, -0.008, 0.56), // far off left edge
  ]);

  buildCanonicalForearmAndPalm(false, forearmCurve, armMat, sleeveMat, 0.44, armGroup, new THREE.Vector3(0, 1, 0), 0.94, true);

  // 4 naturally proportioned, slender, staggered left fingers seated seamlessly inside arched MCP knuckles (`image_6.png`).
  const leftFingers: FingerSpec[] = [
    {
      // Index (radial)
      base: new THREE.Vector3(0.024, 0.001, 0.018),
      joints: [
        new THREE.Vector3(0.027, -0.001, -0.028),
        new THREE.Vector3(0.029, -0.010, -0.064),
        new THREE.Vector3(0.029, -0.021, -0.089),
      ],
      baseRx: 0.0091,
      baseRy: 0.0085,
      upHint: new THREE.Vector3(0, 1, 0),
      isRight: false,
      nailScale: 0.92,
    },
    {
      // Middle (furthest distal knuckle & longest finger)
      base: new THREE.Vector3(0.006, 0.002, 0.014),
      joints: [
        new THREE.Vector3(0.007, -0.001, -0.035),
        new THREE.Vector3(0.008, -0.012, -0.074),
        new THREE.Vector3(0.008, -0.025, -0.099),
      ],
      baseRx: 0.0095,
      baseRy: 0.0089,
      upHint: new THREE.Vector3(0, 1, 0),
      isRight: false,
      nailScale: 0.93,
    },
    {
      // Ring
      base: new THREE.Vector3(-0.011, 0.000, 0.018),
      joints: [
        new THREE.Vector3(-0.013, -0.004, -0.028),
        new THREE.Vector3(-0.015, -0.016, -0.064),
        new THREE.Vector3(-0.016, -0.029, -0.088),
      ],
      baseRx: 0.0086,
      baseRy: 0.0081,
      upHint: new THREE.Vector3(0, 1, 0),
      isRight: false,
      nailScale: 0.91,
    },
    {
      // Pinky (markedly proximal, ~0.75x middle width, shorter, slightly more flexed)
      base: new THREE.Vector3(-0.025, -0.003, 0.027),
      joints: [
        new THREE.Vector3(-0.029, -0.008, -0.011),
        new THREE.Vector3(-0.033, -0.018, -0.037),
        new THREE.Vector3(-0.035, -0.030, -0.059),
      ],
      baseRx: 0.0071,
      baseRy: 0.0067,
      upHint: new THREE.Vector3(0, 1, 0),
      isRight: false,
      nailScale: 0.88,
    },
  ];
  for (const f of leftFingers) {
    buildFinger(f, fingerMat, nailMat, armGroup);
  }

  // 3 smoothly sloped concave U-shaped interdigital webs tucked neatly behind finger equators.
  buildInterdigitalWeb(
    [new THREE.Vector3(0.022, 0.0015, 0.001), new THREE.Vector3(0.022, 0.0015, 0.024)],
    [new THREE.Vector3(0.008, 0.0015, 0.000), new THREE.Vector3(0.008, 0.0015, 0.024)],
    0.295,
    0.378,
    false,
    armMat,
    armGroup,
    { thickness: 0.0036, scallop: 0.005 }
  );
  buildInterdigitalWeb(
    [new THREE.Vector3(0.004, 0.0015, 0.000), new THREE.Vector3(0.004, 0.0015, 0.024)],
    [new THREE.Vector3(-0.009, 0.001, 0.002), new THREE.Vector3(-0.009, 0.001, 0.024)],
    0.195,
    0.275,
    false,
    armMat,
    armGroup,
    { thickness: 0.0036, scallop: 0.005 }
  );
  buildInterdigitalWeb(
    [new THREE.Vector3(-0.013, 0.0005, 0.006), new THREE.Vector3(-0.013, 0.0005, 0.027)],
    [new THREE.Vector3(-0.023, -0.0005, 0.010), new THREE.Vector3(-0.023, -0.0005, 0.030)],
    0.105,
    0.175,
    false,
    armMat,
    armGroup,
    { thickness: 0.0034, scallop: 0.004 }
  );

  // Relaxed left thumb nestled smoothly against the radial palm (clears watch strap edge cleanly).
  buildFinger(
    {
      base: new THREE.Vector3(0.020, -0.006, 0.068),
      joints: [
        new THREE.Vector3(0.041, -0.004, 0.042),
        new THREE.Vector3(0.056, -0.006, 0.014),
        new THREE.Vector3(0.063, -0.010, -0.013),
      ],
      baseRx: 0.0118,
      baseRy: 0.0102,
      upHint: new THREE.Vector3(0.35, 0.94, 0),
      isRight: false,
      nailScale: 0.90,
    },
    fingerMat,
    nailMat,
    armGroup
  );

  // Smooth continuous concave first-web skin saddle tucked cleanly inside thumb shaft (eliminates radial speck!).
  buildSmoothThumbWebSaddle(
    false,
    [new THREE.Vector3(0.026, -0.001, 0.008), new THREE.Vector3(0.025, -0.004, 0.054)],
    [new THREE.Vector3(0.046, -0.006, 0.016), new THREE.Vector3(0.036, -0.006, 0.052)],
    armMat,
    armGroup
  );

  // Exact right-handed left-arm basis (det = +1):
  //   canonical +X (thumb/radial) -> -Y (bottom, toward hiker's chest)
  //   canonical +Y (dorsal watch face) -> +Z (facing camera)
  //   canonical +Z (toward elbow) -> -X (left)
  const m = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, -1, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(-1, 0, 0)
  );
  armGroup.quaternion.setFromRotationMatrix(m);

  // Place dorsal wrist watch seat (canonical (0, +0.019, 0.1)) at local (0, 0, 0).
  armGroup.position.set(0.1, 0, -0.019);

  return root;
}

/**
 * Builds sculpted left and right gripping hands wrapping organically around the twin rubber-armored
 * barrels of `Binoculars3D` with fleshy outer palm arches, broken left/right symmetry, slight
 * barrel-contact volar flattening, and recessed fingernails.
 */
export function buildBinocularGripHands(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'BinocularGripHands';
  const { armMat, fingerMat, nailMat } = getAnatomicalSkinMaterials();
  const sleeveMat = createSleeveMaterial();

  for (const side of [-1, 1] as const) {
    const isRight = side === 1;
    const asym = isRight ? 0 : 1; // Subtle natural left/right grip asymmetry (breaks mirror-twin look!).
    const hand = new THREE.Group();

    const forearm = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.011, -0.006 - asym * 0.001, -0.018 + asym * 0.003),
      new THREE.Vector3(side * 0.025, -0.014 - asym * 0.001, 0.028 + asym * 0.002),
      new THREE.Vector3(side * 0.056, -0.036, 0.094),
      new THREE.Vector3(side * 0.116, -0.088, 0.215),
      new THREE.Vector3(side * 0.190, -0.162, 0.37),
    ]);
    buildCanonicalForearmAndPalm(
      isRight,
      forearm,
      armMat,
      sleeveMat,
      0.5,
      hand,
      new THREE.Vector3(side * 0.86, 0.51, 0),
      0.95
    );

    // Smoothly tapered outer palm arch blending cleanly into wrist & barrel shoulder (no angular wrist bulge).
    const archGeo = new THREE.SphereGeometry(0.021, 16, 12);
    archGeo.scale(0.74, 1.02, 1.72);
    const archColors = new Float32Array(archGeo.attributes.position.count * 3);
    archColors.fill(0.96);
    archGeo.setAttribute('color', new THREE.BufferAttribute(archColors, 3));
    const archUV = archGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < archUV.count; i++) {
      // Sample smooth hair-free outer dorsal-lateral hand skin (`u ≈ 0.38..0.46, v ≈ 0.08..0.16`).
      const su = 0.38 + archUV.getX(i) * 0.08;
      archUV.setXY(i, isRight ? su : 1.5 - su, 0.08 + archUV.getY(i) * 0.08);
    }
    archGeo.setAttribute('uv1', archUV.clone());
    const archMesh = new THREE.Mesh(archGeo, armMat);
    archMesh.position.set(side * 0.008, 0.003, 0.006 + asym * 0.003);
    archMesh.rotation.set(0.08, side * -0.14, side * 0.16);
    hand.add(archMesh);

    // Barrel center in `hand` local space (`bodyGroup` barrel at x=side*0.034, y=0, z=-0.048,
    // `hand` placed at (side*0.06, -0.008, -0.052)). Barrel outer radius ≈ 0.0254..0.0265 m.
    const cx = side * -0.026;
    const cy = 0.008;

    // 4 fingers seated tightly at `barrelRadius + ry * 0.78` with natural L/R asymmetry (zero hovering crab gap!).
    const fingerSpecs: ReadonlyArray<{ zOff: number; rx: number; ry: number; endDeg: number; rPad: number }> = isRight
      ? [
          { zOff: -0.025, rx: 0.0085, ry: 0.0080, endDeg: 138, rPad: 0.0316 }, // index
          { zOff: -0.0082, rx: 0.0091, ry: 0.0085, endDeg: 146, rPad: 0.0322 }, // middle
          { zOff: 0.0088, rx: 0.0080, ry: 0.0076, endDeg: 132, rPad: 0.0320 },  // ring
          { zOff: 0.0250, rx: 0.0067, ry: 0.0063, endDeg: 117, rPad: 0.0313 },  // pinky
        ]
      : [
          { zOff: -0.021, rx: 0.0081, ry: 0.0077, endDeg: 129, rPad: 0.0317 }, // index (shifted slightly back & looser)
          { zOff: -0.0045, rx: 0.0087, ry: 0.0082, endDeg: 136, rPad: 0.0323 }, // middle
          { zOff: 0.012, rx: 0.0078, ry: 0.0074, endDeg: 124, rPad: 0.0320 },  // ring
          { zOff: 0.0272, rx: 0.0066, ry: 0.0062, endDeg: 110, rPad: 0.0314 },  // pinky
        ];

    for (const f of fingerSpecs) {
      const arcPt = (deg: number, r: number, dz: number) => {
        const rad = THREE.MathUtils.degToRad(deg);
        return new THREE.Vector3(cx + side * r * Math.cos(rad), cy + r * Math.sin(rad), f.zOff + dz);
      };
      buildFinger(
        {
          base: new THREE.Vector3(side * 0.0065, -0.001, f.zOff + 0.003),
          joints: [
            arcPt(22, f.rPad + 0.0005, -0.0004),
            arcPt(58, f.rPad + 0.0002, -0.0018),
            arcPt(96, f.rPad, -0.0032),
            arcPt(f.endDeg, f.rPad - 0.0004, -0.0028),
          ],
          baseRx: f.rx,
          baseRy: f.ry,
          upHint: new THREE.Vector3(side * 0.94, 0.34, 0),
          isRight,
          nailScale: 0.88,
          tension: 0.42,
          volarFlat: 0.55,
        },
        fingerMat,
        nailMat,
        hand
      );
    }

    // Opposed thumb cradling barrel underside snugly (`r ≈ barrelR + 0.80 * ry`).
    const thumbArcPt = (deg: number, r: number, zVal: number) => {
      const rad = THREE.MathUtils.degToRad(deg);
      return new THREE.Vector3(cx + side * r * Math.cos(rad), cy + r * Math.sin(rad), zVal);
    };
    buildFinger(
      {
        base: new THREE.Vector3(side * 0.009, -0.011, 0.030),
        joints: [
          thumbArcPt(-42, 0.0342, 0.018),
          thumbArcPt(-76, 0.0336, 0.004),
          thumbArcPt(-106, 0.0332, -0.009),
          thumbArcPt(-130, 0.0328, -0.020),
        ],
        baseRx: 0.0104,
        baseRy: 0.0092,
        upHint: new THREE.Vector3(side * 0.45, -0.88, 0.14),
        isRight,
        nailScale: 0.88,
        tension: 0.42,
        volarFlat: 0.55,
      },
      fingerMat,
      nailMat,
      hand
    );

    hand.position.set(side * 0.06, -0.008, -0.052);
    root.add(hand);
  }

  return root;
}
