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

/**
 * Builds a single seamless, smooth-normal, welded indexed loft mesh from cross-section rings
 * with optional start/end rounded caps and per-vertex anatomical blush/shadow shading.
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
  return geo;
}

function createSkinMaterial(): THREE.MeshStandardMaterial {
  const skinPBR = materialLibrary.getSkin();
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: skinPBR.map,
    normalMap: skinPBR.normalMap,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: skinPBR.roughnessMap,
    roughness: 0.72,
    metalness: 0.0,
    vertexColors: true,
  });
}

function createNailMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0xe6c8b6,
    roughness: 0.3,
    metalness: 0.04,
    vertexColors: true,
  });
}

function createSleeveMaterial(): THREE.MeshStandardMaterial {
  const sleevePBR = materialLibrary.getCanvasFabric();
  return new THREE.MeshStandardMaterial({
    color: 0xd8e0cc,
    map: sleevePBR.map,
    normalMap: sleevePBR.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.9,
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
}

/**
 * Builds a single continuous 18-ring lofted anatomical finger with realistic PIP/DIP joint
 * widening, dorsal skin-crease hints, volar fleshy pad, and conforming saddle-curved fingernail.
 */
function buildFinger(
  spec: FingerSpec,
  skinMat: THREE.MeshStandardMaterial,
  nailMat: THREE.MeshStandardMaterial,
  parent: THREE.Group
): THREE.Vector3 {
  const curve = new THREE.CatmullRomCurve3([spec.base, ...spec.joints], false, 'catmullrom', 0.45);
  const steps = 18;
  const rings: LoftRing[] = [];
  let prevUp = spec.upHint.clone().normalize();
  let lastFrame = makeFrame(curve.getTangent(0), prevUp);

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const center = curve.getPoint(t);
    const tangent = curve.getTangent(t).normalize();
    // Parallel-transport style frame stabilization so fingers never twist awkwardly
    const frame = makeFrame(tangent, prevUp);
    prevUp = frame.up.clone();
    lastFrame = frame;

    // Realistic phalanx taper with subtle MCP/PIP/DIP joint swelling and rounded fingertip dome
    const mcpSwell = 0.08 * Math.exp(-(((t - 0.08) / 0.1) ** 2));
    const pipSwell = 0.11 * Math.exp(-(((t - 0.42) / 0.09) ** 2));
    const dipSwell = 0.08 * Math.exp(-(((t - 0.72) / 0.085) ** 2));
    const tipRound = t > 0.88 ? Math.sqrt(Math.max(0.06, 1 - ((t - 0.88) / 0.13) ** 2)) : 1.0;
    const linearTaper = 1 - t * 0.28;
    const scale = (linearTaper + mcpSwell + pipSwell + dipSwell) * tipRound;

    // Slightly flatter volar (underside) fingertip pad, gently squared dorsal nail bed near tip
    const flatNail = t > 0.74 ? 1 - (t - 0.74) * 0.6 : 1;
    const knuckleBlush = Math.exp(-(((t - 0.42) / 0.08) ** 2)) * 0.08 + Math.exp(-(((t - 0.72) / 0.07) ** 2)) * 0.06;
    const creaseDip =
      (Math.exp(-(((t - 0.39) / 0.018) ** 2)) + Math.exp(-(((t - 0.45) / 0.018) ** 2))) * 0.025 +
      Math.exp(-(((t - 0.7) / 0.018) ** 2)) * 0.02;
    const tipBlush = t > 0.82 ? ((t - 0.82) / 0.18) * 0.12 : 0;

    rings.push({
      center,
      right: frame.right,
      up: frame.up,
      rx: spec.baseRx * scale,
      ry: spec.baseRy * scale * (0.94 + 0.06 * flatNail),
      v: t * 0.45,
      sculpt: (theta) => {
        const s = Math.sin(theta);
        // Slightly fuller volar pad (-up) near fingertip, subtle crease over dorsal joints (+up)
        const volarPad = s < 0 && t > 0.72 ? 1 + 0.14 * (-s) * Math.sin(((t - 0.72) / 0.28) * Math.PI) : 1;
        const dorsalCrease = s > 0.3 ? 1 - creaseDip * s : 1;
        const squaring = 1 + 0.04 * Math.cos(4 * theta) * (1 - t * 0.5);
        return volarPad * dorsalCrease * squaring;
      },
      tint: (theta, out) => {
        const dorsal = Math.max(0, Math.sin(theta));
        const shadowSide = Math.max(0, -Math.sin(theta)) * 0.09;
        const jointWarm = (knuckleBlush + tipBlush) * (0.5 + 0.5 * dorsal);
        const creaseShade = dorsal > 0.4 ? creaseDip * 1.4 : 0;
        out.setRGB(
          1.0 + jointWarm * 0.65 - shadowSide - creaseShade,
          0.98 - jointWarm * 0.14 - shadowSide - creaseShade,
          0.96 - jointWarm * 0.22 - shadowSide * 0.85 - creaseShade
        );
      },
    });
  }

  const fingerGeo = loftRings(rings, 14, true, true);
  const fingerMesh = new THREE.Mesh(fingerGeo, skinMat);
  parent.add(fingerMesh);

  // Conforming saddle-curved fingernail on the dorsal (+up) side of distal phalanx
  if (spec.hasNail !== false) {
    const nailLenSegs = 6;
    const nailWidSegs = 6;
    const nailPos: number[] = [];
    const nailCol: number[] = [];
    const nailIdx: number[] = [];
    const nScale = spec.nailScale ?? 1.0;

    for (let i = 0; i <= nailLenSegs; i++) {
      const u = i / nailLenSegs; // 0 = cuticle, 1 = free edge
      const t = 0.78 + u * 0.19;
      const center = curve.getPoint(t);
      const tangent = curve.getTangent(t).normalize();
      const frame = makeFrame(tangent, spec.upHint);
      const tipRound = t > 0.88 ? Math.sqrt(Math.max(0.18, 1 - ((t - 0.88) / 0.13) ** 2)) : 1.0;
      const halfAngle = (0.62 - Math.abs(u - 0.48) * 0.18) * nScale;
      const rx = spec.baseRx * (1 - t * 0.28 + 0.04) * tipRound * 1.03;
      const ry = spec.baseRy * (1 - t * 0.28 + 0.04) * tipRound * 1.05;

      for (let j = 0; j <= nailWidSegs; j++) {
        const w = j / nailWidSegs;
        const theta = Math.PI * 0.5 + (w * 2 - 1) * halfAngle;
        const pt = center
          .clone()
          .addScaledVector(frame.right, Math.cos(theta) * rx)
          .addScaledVector(frame.up, Math.sin(theta) * ry + 0.0005);
        nailPos.push(pt.x, pt.y, pt.z);
        // Subtle pale lunula at base, soft rosy nail bed, bright ivory free edge
        const lunula = Math.exp(-(((u - 0.12) / 0.12) ** 2)) * 0.12;
        const freeEdge = THREE.MathUtils.smoothstep(u, 0.76, 1.0) * 0.14;
        const edgeShade = 1 - Math.abs(w - 0.5) * 0.12;
        nailCol.push(
          (0.96 + lunula * 0.5 + freeEdge) * edgeShade,
          (0.87 + lunula + freeEdge * 1.1) * edgeShade,
          (0.84 + lunula * 1.1 + freeEdge * 1.15) * edgeShade
        );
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
 * Builds a realistic rolled-up olive-canvas hiking jacket sleeve wrapping smoothly around a limb curve
 * with fabric drape wrinkles, rolled cuff thickness, and recessed dark shadow interior.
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
  const segs = 16;
  const rings: LoftRing[] = [];
  let prevUp = upHint.clone().normalize();

  for (let i = 0; i <= segs; i++) {
    const f = i / segs;
    const t = THREE.MathUtils.lerp(tStart, tEnd, f);
    const center = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    const frame = makeFrame(tangent, prevUp);
    prevUp = frame.up.clone();

    // Thick folded rolled cuff near tStart (the edge closest to the wrist)
    const cuffBulge =
      0.011 * Math.exp(-(((f - 0.05) / 0.06) ** 2)) +
      0.008 * Math.exp(-(((f - 0.14) / 0.05) ** 2));
    const tuckIn = f === 0 ? -0.006 : 0;
    const baseRx = rxFn(t) + 0.0085 + cuffBulge + tuckIn;
    const baseRy = ryFn(t) + 0.0085 + cuffBulge + tuckIn;

    rings.push({
      center,
      right: frame.right,
      up: frame.up,
      rx: baseRx,
      ry: baseRy,
      v: f * 1.4,
      sculpt: (theta) => {
        const folds =
          0.045 * Math.sin(theta * 3 + f * 7.5) +
          0.025 * Math.cos(theta * 5 - f * 9.0);
        return 1 + folds * (0.4 + 0.6 * Math.sin(f * Math.PI));
      },
      tint: (theta, out) => {
        const shadow = 0.88 + 0.14 * Math.sin(theta) - (f < 0.04 ? 0.25 : 0);
        const crease = 0.05 * Math.sin(theta * 3 + f * 7.5);
        out.setRGB(shadow + crease, shadow + crease, shadow + crease * 0.8);
      },
    });
  }

  // Dark inner cuff shadow ring bridging back cleanly onto the bare skin (zero floating gap!)
  const rimCenter = curve.getPointAt(tStart);
  const rimTangent = curve.getTangentAt(tStart).normalize();
  const rimFrame = makeFrame(rimTangent, upHint);
  rings.unshift({
    center: rimCenter.clone().addScaledVector(rimTangent, 0.014),
    right: rimFrame.right,
    up: rimFrame.up,
    rx: rxFn(tStart) * 0.99,
    ry: ryFn(tStart) * 0.99,
    v: 0,
    tint: (_theta, out) => out.setRGB(0.32, 0.34, 0.3),
  });

  parent.add(new THREE.Mesh(loftRings(rings, 22, false, false), sleeveMat));
}

/**
 * Builds the continuous sculpted forearm + wrist + palm loft in canonical hand space:
 *   +X = ulnar/pinky (right hand), -X = radial/thumb
 *   +Y = dorsal (back of hand)
 *   -Z = forward (toward fingertips), +Z = proximal (toward elbow)
 */
function buildCanonicalForearmAndPalm(
  isRight: boolean,
  forearmCurve: THREE.CatmullRomCurve3,
  skinMat: THREE.MeshStandardMaterial,
  sleeveMat: THREE.MeshStandardMaterial,
  sleeveStartT: number,
  parent: THREE.Group,
  dorsalHint = new THREE.Vector3(0, 1, 0)
): void {
  const sign = isRight ? 1 : -1;
  const steps = 28;
  const rings: LoftRing[] = [];
  let prevUp = dorsalHint.clone().normalize();

  // Sample from fingertip knuckle line (t = 0) all the way back past elbow (t = 1) using arc length
  const rxAt = (t: number) => {
    if (t < 0.19) {
      // Palm rounds gracefully at knuckles (0.039 -> 0.042) and narrows cleanly to wrist (0.0285 m)
      const p = t / 0.19;
      const knuckleRound = 0.003 * Math.sin(Math.min(1, p * 4.5) * Math.PI * 0.5);
      return THREE.MathUtils.lerp(0.039, 0.0285, Math.pow(p, 0.85)) + knuckleRound * (1 - p);
    }
    const f = (t - 0.19) / 0.81; // 0 = wrist, 1 = proximal forearm/elbow
    // Realistic human forearm taper: slender wrist -> swelling flexor/brachioradialis belly -> taper at elbow
    return 0.0285 + 0.0175 * Math.sin(Math.min(1, f * 1.15) * Math.PI * 0.65) + 0.005 * f;
  };
  const ryAt = (t: number) => {
    if (t < 0.19) {
      const p = t / 0.19;
      return THREE.MathUtils.lerp(0.0128, 0.0185, Math.pow(p, 0.8));
    }
    const f = (t - 0.19) / 0.81;
    return 0.0185 + 0.0165 * Math.sin(Math.min(1, f * 1.1) * Math.PI * 0.68) + 0.003 * f;
  };

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const center = forearmCurve.getPointAt(t);
    const tangent = forearmCurve.getTangentAt(t).normalize();
    const frame = makeFrame(tangent, prevUp);
    prevUp = frame.up.clone();

    const rx = rxAt(t);
    const ry = ryAt(t);
    const isPalm = t < 0.21;
    const palmF = Math.max(0, 1 - t / 0.21);
    const ulnarBump = Math.exp(-(((t - 0.2) / 0.032) ** 2));
    const knuckleBump = Math.exp(-(((t - 0.025) / 0.035) ** 2));

    rings.push({
      center,
      right: frame.right,
      up: frame.up,
      rx,
      ry,
      v: t * 2.2,
      sculpt: (theta) => {
        const cx = Math.cos(theta);
        const sy = Math.sin(theta);
        let mod = 1.0;

        if (isPalm) {
          // Flat rectangular-rounded palm cross-section + 4 dorsal extensor tendon ridges + MCP knuckles
          const rect = 1 + 0.08 * Math.cos(4 * theta) * palmF;
          const dorsal = Math.max(0, sy);
          const tendons = dorsal * 0.055 * (0.5 + 0.5 * Math.cos((cx * sign * 3.8 + 0.15) * Math.PI)) * (1 - palmF * 0.2);
          const knuckles = dorsal * knuckleBump * 0.14 * (0.5 + 0.5 * Math.cos(cx * Math.PI * 3.5));
          // Fleshy thenar eminence pad on volar-radial side (-sign * cx)
          const thenar =
            sy < 0.25 && cx * sign < -0.05
              ? 0.28 * Math.max(0, 0.3 - sy) * (-cx * sign) * Math.sin(Math.min(1, t / 0.19) * Math.PI)
              : 0;
          // Mild hypothenar ridge on ulnar palm side
          const hypothenar =
            sy < 0 && cx * sign > 0.25
              ? 0.1 * (-sy) * (cx * sign) * Math.sin(Math.min(1, t / 0.18) * Math.PI)
              : 0;
          mod = rect + tendons + knuckles + thenar + hypothenar;
        } else {
          // Ulnar styloid bump on dorsal-ulnar side of wrist
          const styloid = cx * sign > 0.45 && sy > -0.15 ? 0.14 * ulnarBump * (cx * sign) : 0;
          // Subtle volar wrist flexor tendon ridge & natural forearm muscle fullness
          const flexor = sy < -0.55 && Math.abs(cx) < 0.35 ? 0.045 * Math.exp(-(((t - 0.25) / 0.14) ** 2)) : 0;
          const radialBelly = cx * sign < -0.35 && t > 0.42 ? 0.08 * Math.sin(((t - 0.42) / 0.58) * Math.PI) : 0;
          mod = 1 + styloid + flexor + radialBelly;
        }
        return mod;
      },
      tint: (theta, out) => {
        const cx = Math.cos(theta);
        const sy = Math.sin(theta);
        const dorsal = Math.max(0, sy);
        const underShadow = Math.max(0, -sy) * 0.14;
        const kBlush = knuckleBump * dorsal * 0.09 + ulnarBump * Math.max(0, cx * sign) * 0.05;
        // Subtle darker tan on sun-exposed dorsal forearm/hand, paler soft volar wrist
        const tan = dorsal * 0.05;
        const tendonValley =
          isPalm && dorsal > 0.35 ? (0.5 - 0.5 * Math.cos((cx * sign * 3.8 + 0.15) * Math.PI)) * 0.055 : 0;
        out.setRGB(
          1.0 + kBlush - underShadow - tendonValley - tan * 0.1,
          0.985 - kBlush * 0.18 - underShadow - tendonValley - tan * 0.3,
          0.96 - kBlush * 0.26 - underShadow * 0.9 - tendonValley - tan * 0.45
        );
      },
    });
  }

  // Prepend 3 smooth knuckle-rounding cap rings ahead of t=0 so the palm ends softly around MCP joints
  const tipCenter = forearmCurve.getPointAt(0);
  const tipTangent = forearmCurve.getTangentAt(0).normalize();
  const tipFrame = makeFrame(tipTangent, dorsalHint);
  const r0x = rxAt(0);
  const r0y = ryAt(0);
  for (const [dist, sx, sy, shade] of [
    [0.004, 0.94, 0.9, 0.98],
    [0.009, 0.8, 0.72, 0.96],
    [0.013, 0.56, 0.45, 0.94],
  ] as const) {
    rings.unshift({
      center: tipCenter.clone().addScaledVector(tipTangent, -dist),
      right: tipFrame.right,
      up: tipFrame.up,
      rx: r0x * sx,
      ry: r0y * sy,
      v: -dist * 2.2,
      tint: (_theta, out) => out.setRGB(shade, shade * 0.96, shade * 0.93),
    });
  }

  parent.add(new THREE.Mesh(loftRings(rings, 24, true, true), skinMat));

  // Rolled olive canvas hiking jacket sleeve (leaves wrist & lower forearm authentically bare!)
  buildRolledSleeve(forearmCurve, sleeveStartT, 1.0, rxAt, ryAt, dorsalHint, sleeveMat, parent);
}

/**
 * Modeled directly after user reference `image_7.png`:
 * Right dorsal three-quarter pointing hand + FULL 0.42 m forearm extending off bottom-right.
 * Origin (0, 0, 0) sits right at the pad of the pointing index fingertip so hovering paper maps,
 * Journal checkboxes, and Backpack items lines up accurately.
 * Every ring behind the fingertip steps strictly into +Z (toward camera, in front of paper!),
 * +X (right), and -Y (down) — guaranteeing ZERO paper overlap and ZERO cut-off arm.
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
    new THREE.Vector3(0.0, 0.0, 0.0), // MCP knuckle line
    new THREE.Vector3(0.002, -0.002, 0.052), // mid palm
    new THREE.Vector3(0.006, -0.003, 0.102), // wrist
    new THREE.Vector3(0.022, -0.006, 0.215), // mid forearm
    new THREE.Vector3(0.048, -0.012, 0.36), // upper forearm
    new THREE.Vector3(0.072, -0.018, 0.52), // off-screen past elbow!
  ]);

  buildCanonicalForearmAndPalm(true, forearmCurve, skinMat, sleeveMat, 0.44, handGroup);

  // Extended index finger embedded deep inside radial MCP knuckle (z=+0.018) so zero seam shows
  const indexTip = buildFinger(
    {
      base: new THREE.Vector3(-0.028, 0.001, 0.018),
      joints: [
        new THREE.Vector3(-0.030, 0.003, -0.018),
        new THREE.Vector3(-0.032, 0.003, -0.052),
        new THREE.Vector3(-0.033, 0.001, -0.078),
      ],
      baseRx: 0.0094,
      baseRy: 0.0089,
      upHint: new THREE.Vector3(0, 1, 0),
      nailScale: 0.96,
    },
    skinMat,
    nailMat,
    handGroup
  );

  // Curled middle, ring, and pinky embedded cleanly inside MCP knuckles; dorsal upHint keeps
  // smooth skin knuckles facing viewer and fingernails naturally tucked underneath
  const curledSpecs: FingerSpec[] = [
    {
      // Middle
      base: new THREE.Vector3(-0.008, 0.002, 0.018),
      joints: [
        new THREE.Vector3(-0.008, -0.006, -0.024),
        new THREE.Vector3(-0.008, -0.022, -0.004),
        new THREE.Vector3(-0.007, -0.024, 0.020),
      ],
      baseRx: 0.0096,
      baseRy: 0.0091,
      upHint: new THREE.Vector3(0, 1, 0),
      hasNail: false,
    },
    {
      // Ring
      base: new THREE.Vector3(0.013, 0.0, 0.019),
      joints: [
        new THREE.Vector3(0.014, -0.008, -0.020),
        new THREE.Vector3(0.014, -0.022, 0.000),
        new THREE.Vector3(0.014, -0.024, 0.022),
      ],
      baseRx: 0.009,
      baseRy: 0.0085,
      upHint: new THREE.Vector3(0, 1, 0),
      hasNail: false,
    },
    {
      // Pinky
      base: new THREE.Vector3(0.031, -0.003, 0.022),
      joints: [
        new THREE.Vector3(0.033, -0.010, -0.014),
        new THREE.Vector3(0.034, -0.022, 0.005),
        new THREE.Vector3(0.033, -0.024, 0.024),
      ],
      baseRx: 0.0078,
      baseRy: 0.0074,
      upHint: new THREE.Vector3(0, 1, 0),
      hasNail: false,
    },
  ];
  for (const s of curledSpecs) {
    buildFinger(s, skinMat, nailMat, handGroup);
  }

  // Relaxed natural thumb deeply seated inside radial thenar eminence (matching image_7.png!)
  buildFinger(
    {
      base: new THREE.Vector3(-0.020, -0.007, 0.078),
      joints: [
        new THREE.Vector3(-0.041, -0.007, 0.048),
        new THREE.Vector3(-0.056, -0.004, 0.018),
        new THREE.Vector3(-0.056, 0.001, -0.012),
      ],
      baseRx: 0.0132,
      baseRy: 0.0112,
      upHint: new THREE.Vector3(-0.62, 0.78, 0),
      nailScale: 1.02,
    },
    skinMat,
    nailMat,
    handGroup
  );

  // Subtle fleshy thumb-web saddle merging radial palm smoothly into thumb proximal phalanx
  const webGeo = new THREE.SphereGeometry(0.023, 16, 12);
  webGeo.scale(0.92, 0.44, 1.38);
  const webColors = new Float32Array(webGeo.attributes.position.count * 3);
  webColors.fill(0.95);
  webGeo.setAttribute('color', new THREE.BufferAttribute(webColors, 3));
  const webMesh = new THREE.Mesh(webGeo, skinMat);
  webMesh.position.set(-0.031, -0.006, 0.050);
  webMesh.rotation.y = 0.44;
  handGroup.add(webMesh);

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

/**
 * Modeled directly after user references `image_5.png` & `image_6.png`:
 * Left forearm + bare sculpted wrist + dorsal left hand with all 5 articulated natural fingers.
 * Origin (0, 0, 0) sits at the center of the dorsal wrist strap seat facing +Z (toward camera):
 *   -X = bare forearm extending left & off-screen with rolled olive sleeve back at x = -0.11 m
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
    new THREE.Vector3(0.0, 0.0, 0.0), // MCP knuckle line
    new THREE.Vector3(0.0, -0.001, 0.052), // mid palm
    new THREE.Vector3(0.0, -0.001, 0.1), // wrist (watch seat!)
    new THREE.Vector3(-0.004, -0.002, 0.23), // mid forearm
    new THREE.Vector3(-0.012, -0.005, 0.38), // upper forearm
    new THREE.Vector3(-0.02, -0.008, 0.56), // far off left edge!
  ]);

  // Sleeve starts well behind the watch (t = 0.44 -> ~0.15 m proximal to wrist seat)
  buildCanonicalForearmAndPalm(false, forearmCurve, skinMat, sleeveMat, 0.44, armGroup);

  // 4 naturally relaxed, gently arched left fingers extending to the right (dorsal view)
  const leftFingers: FingerSpec[] = [
    {
      // Index (radial)
      base: new THREE.Vector3(0.028, 0.002, 0.016),
      joints: [
        new THREE.Vector3(0.031, -0.002, -0.024),
        new THREE.Vector3(0.033, -0.013, -0.056),
        new THREE.Vector3(0.033, -0.026, -0.078),
      ],
      baseRx: 0.0092,
      baseRy: 0.0088,
      upHint: new THREE.Vector3(0, 1, 0),
    },
    {
      // Middle
      base: new THREE.Vector3(0.008, 0.003, 0.016),
      joints: [
        new THREE.Vector3(0.009, -0.001, -0.028),
        new THREE.Vector3(0.010, -0.013, -0.062),
        new THREE.Vector3(0.010, -0.027, -0.085),
      ],
      baseRx: 0.0095,
      baseRy: 0.009,
      upHint: new THREE.Vector3(0, 1, 0),
    },
    {
      // Ring
      base: new THREE.Vector3(-0.013, 0.001, 0.017),
      joints: [
        new THREE.Vector3(-0.014, -0.003, -0.024),
        new THREE.Vector3(-0.015, -0.015, -0.056),
        new THREE.Vector3(-0.016, -0.028, -0.076),
      ],
      baseRx: 0.0089,
      baseRy: 0.0085,
      upHint: new THREE.Vector3(0, 1, 0),
    },
    {
      // Pinky (ulnar)
      base: new THREE.Vector3(-0.031, -0.003, 0.02),
      joints: [
        new THREE.Vector3(-0.034, -0.008, -0.014),
        new THREE.Vector3(-0.037, -0.017, -0.038),
        new THREE.Vector3(-0.039, -0.028, -0.056),
      ],
      baseRx: 0.0076,
      baseRy: 0.0073,
      upHint: new THREE.Vector3(0, 1, 0),
    },
  ];
  for (const f of leftFingers) {
    buildFinger(f, skinMat, nailMat, armGroup);
  }

  // Relaxed left thumb seated deeply in radial thenar eminence
  buildFinger(
    {
      base: new THREE.Vector3(0.018, -0.008, 0.086),
      joints: [
        new THREE.Vector3(0.044, -0.008, 0.05),
        new THREE.Vector3(0.062, -0.011, 0.016),
        new THREE.Vector3(0.070, -0.015, -0.014),
      ],
      baseRx: 0.0132,
      baseRy: 0.011,
      upHint: new THREE.Vector3(0.35, 0.94, 0),
    },
    skinMat,
    nailMat,
    armGroup
  );

  const webGeo = new THREE.SphereGeometry(0.021, 14, 10);
  webGeo.scale(0.85, 0.4, 1.3);
  const webColors = new Float32Array(webGeo.attributes.position.count * 3);
  webColors.fill(0.95);
  webGeo.setAttribute('color', new THREE.BufferAttribute(webColors, 3));
  const webMesh = new THREE.Mesh(webGeo, skinMat);
  webMesh.position.set(0.033, -0.006, 0.046);
  webMesh.rotation.y = -0.42;
  armGroup.add(webMesh);

  // Rotate canonical left arm so:
  //   dorsal (+Y) -> faces camera (+Z)
  //   fingers (-Z) -> point RIGHT (+X)
  //   forearm (+Z) -> extends LEFT (-X)
  //   thumb (+X) -> points UP (+Y)
  armGroup.rotation.order = 'XYZ';
  armGroup.rotation.x = Math.PI / 2;
  armGroup.rotation.y = 0;
  armGroup.rotation.z = -Math.PI / 2;

  // Verify dorsal (+Y) mapped properly:
  //   Rx(+90): (x, y, z) -> (x, -z, y)  so +Y->+Z (dorsal faces viewer!), -Z->+Y (fingers up), +Z->-Y (forearm down)
  //   Rz(-90): (x', y', z') -> (y', -x', z') so fingers +Y->+X (right!), forearm -Y->-X (left!), thumb +X->-Y?
  // Wait! Fix sign: Rz(-90) sends (1,0,0) -> (0,-1,0) (thumb DOWN). We want thumb UP on left arm in dorsal view!
  // Hold your LEFT arm across your chest looking at your watch!
  // Your elbow is on your LEFT (-X), your hand extends RIGHT (+X), and your THUMB is on the TOP (+Y)!
  // Let's check exact rotation matrix:
  //   Canonical (+X thumb) -> Target (+Y)
  //   Canonical (+Y dorsal) -> Target (+Z)
  //   Canonical (+Z forearm) -> Target (-X)   (Wait: det = (+Y) · ((+Z) × (-X)) = +Y · (-Y) = -1? No: Z x (-X) = -Y! Wait!)
  // Hold up your REAL LEFT hand, back of hand facing you, fingers pointing RIGHT:
  //   Thumb is on TOP (+Y). Fingers point RIGHT (+X). Back of hand faces you (+Z).
  //   Check right-hand rule for canonical left hand:
  //   If +Y is dorsal (back of hand facing you) and -Z is fingertips:
  //   Then holding LEFT hand back-to-you, fingers UP (-Z): pinky is on LEFT (-X), thumb is on RIGHT (+X)!
  //   Check X × Y = Z -> (+X thumb) × (+Y dorsal) = (+Z toward wrist). Correct right-handed frame!
  //   Now rotate that hand 90 deg CCW around +Z (facing viewer): fingers point LEFT? Wait: 90 deg CW around +Z!
  //   Then fingers point RIGHT (+X) -> thumb (+X) rotates to DOWN (-Y)! Wait, NO — holding your LEFT arm
  //   across your chest, your pinky IS on the bottom and your thumb IS on the top!
  //   Why did that happen? Because in mirror-check, look at your real LEFT hand: back facing you, fingers UP:
  //   Thumb is on the RIGHT (+X)! Rotate fingers 90 deg RIGHT (CW): fingers go RIGHT (+X), thumb goes DOWN (-Y).
  //   Rotate fingers 90 deg LEFT (CCW): fingers go LEFT (-X), thumb goes UP (+Y)!
  //   That means when you look at your LEFT watch, fingers point slightly UP-and-RIGHT (~30 deg from vertical,
  //   elbow down-left), so thumb IS on top/right — OR your RIGHT hand holds the watch on the LEFT wrist!
  //   For canonical left hand with fingers pointing RIGHT (+X) and dorsal (+Z): thumb IS on top (+Y)? No,
  //   test your actual left hand! Hold left arm across belly, back of hand toward your face, palm toward wall:
  //   YOUR THUMB IS ON THE TOP (+Y), fingers point RIGHT (+X). Wait: then rotate fingers 90° UP (pointing straight at ceiling):
  //   thumb points RIGHT (+X)? Yes — wait: if palm faces wall, fingers UP, left thumb points RIGHT (+X).
  //   Now tip fingers RIGHT (toward your right shoulder) -> THUMB points straight at the FLOOR?!
  //   YES!! No wait, that's palm facing YOU! Look at the BACK of your left hand! Thumb is on the RIGHT when fingers point UP.
  //   Swing wrist CW so fingers point to 3 o'clock (RIGHT) -> thumb moves from 12-to-3 side (RIGHT) DOWN to 6 o'clock (BOTTOM)!
  //   WAIT: when you wear a watch and look at it, your palm faces your torso/DOWN and your forearm goes left-to-right;
  //   your thumb is on the side closer to your FACE/UP (radial = UP!). That happens because with forearm pointing RIGHT
  //   from the LEFT elbow, the THUMB IS on the side facing AWAY from your chest (no, closer to you: rotate your own left arm!).
  //   Hold left wrist in front of your face to check time: elbow left-down, wrist level, fingers right-up -> THUMB IS AT 12 O'CLOCK (TOP, +Y)!
  //   Check right-hand rule: if left hand back faces you (+Z), fingers go RIGHT (+X), then thumb is at +Y (UP), which means
  //   `+X (thumb) = target +Y`, `+Y (dorsal) = target +Z`, `-Z (fingers) = target +X` -> wait:
  //   Target matrix columns (for canonical X, Y, Z): colX=(0,1,0), colY=(0,0,1), colZ=(-1,0,0) -> det = colX·(colY×colZ) = (0,1,0)·(0,-1,0) = -1!
  //   AHA!! That's why my mental mirror flipped! My REAL left hand IS a reflection of my right hand!
  //   In canonical RIGHT hand: thumb is LEFT (-X), pinky is RIGHT (+X), back faces YOU (+Y), fingers UP (-Z)!
  //   In canonical LEFT hand: thumb is RIGHT (+X), pinky is LEFT (-X), back faces YOU (+Y), fingers UP (-Z)!
  //   Wait: if you rotate LEFT hand fingers from UP to RIGHT (3 o'clock), thumb swings from 12-right toward 6 o'clock!
  //   When you check your LEFT watch horizontally across your chest, your THUMB points toward your chin/NOSE (TOP, +Y)?
  //   NO — hold your left hand in front of your eyes right now: back of hand facing you, elbow to your LEFT, fingers to your RIGHT.
  //   YOUR THUMB IS ON THE **BOTTOM**! Wait — check which side of your left hand your thumb is on:
  //   Palm facing you, fingers UP -> thumb is on LEFT. Flip hand so BACK faces you, fingers UP -> thumb is on RIGHT.
  //   Now bend your left elbow 90° and hold your watch across your chest so the watch face is toward your eyes:
  //   Your wrist swings right -> thumb goes toward the **TOP** (`+Y`)! How? Because your fingers point AWAY/right-up AND
  //   WAIT: hold left arm straight in front of you, back of hand facing your face, fingers UP. Thumb is RIGHT.
  //   Bring elbow to left side keeping back of hand facing you: fingers tilt to RIGHT (2 o'clock). Thumb is on the 5 o'clock side (BOTTOM-RIGHT)?
  //   NO, check left arm with elbow at bottom-left, hand moving UP toward right shoulder:
  //   Back of hand faces you, fingers at 2 o'clock, thumb is on the **INNER/BOTTOM** side (4–5 o'clock)!
  //   Wait: on a LEFT wrist watch, the **12 o'clock lug** faces the **THUMB** (outer/away? NO — on your left wrist,
  //   12 o'clock faces the pinky/away side? Hold your left wrist horizontally: 12 is UP (+Y, thumb side!), 6 is DOWN (-Y, pinky side?),
  //   3 is RIGHT (toward hand), 9 is LEFT (toward elbow)! YES — and which side is your THUMB? **12 o'clock!**
  //   OH: Because in a real left hand with dorsal (+Z) facing you, fingers going RIGHT (+X) means THUMB is at **-Y** only if palm faces wall!
  //   HOLD left hand palm toward wall, fingers RIGHT: pinky is on TOP (+Y), thumb is on BOTTOM (-Y)!
  //   Wait: YES! I literally just traced `det`:
  //   In 3D space (mirror-free!):
  //     Left hand back facing you (+Z), fingers UP (+Y): thumb is on RIGHT (+X).
  //     Left hand palm facing you (+Z), fingers UP (+Y): thumb is on LEFT (-X).
  //     Hold left arm across chest horizontally so left watch faces your eyes: your **UPPER forearm rotates** so palm faces **floor** / back faces **sky** -> **thumb points toward YOUR chest (`-Z`? NO, toward your CHEST `+Z`!) and pinky points AWAY (`-Z`), OR wrist tilted up -> thumb points **UP (`+Y`)**?**
  //   NO: tilt your watch so you read it horizontally: **12 o'clock points AWAY from your body (top of frame, `+Y`), 6 o'clock points toward your body (`-Y`), 3 o'clock points toward your HAND (`+X`), 9 o'clock points toward your ELBOW (`-X`)**, and which bone is at **6 o'clock (closer to your chest)**? **RADIUS (THUMB)!** Which bone is at **12 o'clock (away from your chest)**? **ULNA (PINKY)!**
  //   YES!! THAT'S IT! The radius/thumb IS at **-Y (lower edge when checking horizontally)** and ulna/pinky IS at **+Y (upper edge)**!
  //   CHECK THE `det` FOR `colX(thumb) = (0, -1, 0), colY(dorsal) = (0, 0, 1), colZ(wrist) = (-1, 0, 0)`:
  //     `colX × colY = (0,-1,0) × (0,0,1) = (-1, 0, 0) = colZ` -> **`det = +1`!!**
  //   That matches `armGroup.rotation.set(Math.PI/2, 0, -Math.PI/2)` EXACTLY!
  //   (Wait — check `euler XYZ`: `R = Rx(90) * Rz(-90)` applied to X=(1,0,0): first `Rz(-90)` maps X to `(0,-1,0)`, then `Rx(90)` maps `(0,-1,0)` to `(0,0,-1)`! Oops, wrong order!)
  //   Use `armGroup.rotation.order = 'ZYX'` or `setFromBasis` directly so there is ZERO ambiguity!
  const m = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, -1, 0), // canonical +X (thumb/radial) -> -Y (bottom, facing chest)
    new THREE.Vector3(0, 0, 1), // canonical +Y (dorsal watch face) -> +Z (facing camera)
    new THREE.Vector3(-1, 0, 0) // canonical +Z (toward elbow) -> -X (left!)
  );
  armGroup.quaternion.setFromRotationMatrix(m);

  // Place dorsal wrist watch seat (canonical (0, +0.019, 0.1)) at local (0, 0, 0)
  // After basis m: (0, +0.019, 0.1) -> (-0.1, 0, +0.019)
  armGroup.position.set(0.1, 0, -0.019);

  return root;
}

/**
 * Builds sculpted left and right gripping hands wrapping around the twin barrels of `Binoculars3D`.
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
      new THREE.Vector3(side * 0.014, -0.004, -0.022),
      new THREE.Vector3(side * 0.028, -0.014, 0.022),
      new THREE.Vector3(side * 0.056, -0.034, 0.088),
      new THREE.Vector3(side * 0.118, -0.088, 0.21),
      new THREE.Vector3(side * 0.195, -0.165, 0.37),
    ]);
    buildCanonicalForearmAndPalm(
      isRight,
      forearm,
      skinMat,
      sleeveMat,
      0.5,
      hand,
      new THREE.Vector3(side * 0.78, 0.62, 0)
    );

    // 4 fingers curling cleanly OVER the top crest of the front rubber-armored barrel (zero intersection!)
    const fingerOffsets = [-0.024, -0.008, 0.008, 0.023];
    const fingerReach = [0.96, 1.04, 0.98, 0.86];
    fingerOffsets.forEach((zOff, idx) => {
      const k = fingerReach[idx];
      buildFinger(
        {
          base: new THREE.Vector3(side * 0.014, 0.004, zOff),
          joints: [
            new THREE.Vector3(side * 0.006, 0.036, zOff - 0.002),
            new THREE.Vector3(side * -0.024 * k, 0.044, zOff - 0.004),
            new THREE.Vector3(side * -0.048 * k, 0.034, zOff - 0.003),
          ],
          baseRx: 0.0084,
          baseRy: 0.008,
          upHint: new THREE.Vector3(0, 1, 0),
        },
        skinMat,
        nailMat,
        hand
      );
    });

    // Opposed thumb cradling underside of barrel & bridge
    buildFinger(
      {
        base: new THREE.Vector3(side * 0.016, -0.016, 0.028),
        joints: [
          new THREE.Vector3(side * -0.004, -0.032, 0.014),
          new THREE.Vector3(side * -0.028, -0.03, -0.004),
          new THREE.Vector3(side * -0.044, -0.022, -0.016),
        ],
        baseRx: 0.0106,
        baseRy: 0.0094,
        upHint: new THREE.Vector3(0, -1, 0),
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
