import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GraphicsQuality } from '../types';
import { CollisionWorld } from './colliders';
import { InteractableBench, InteractableBulletin } from './landmarks';
import { getLiveBayAreaSeason } from '../weather/season';
import { featherShadow } from './vision';
import { materialLibrary } from './materialLibrary';
import { cachedFetch } from './assetCache';

export const SHARED_ASSET_BASE: string =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_ASSET_BASE_URL ||
  '/shared';

// Only the portable build injects this local data URL table. Hosted builds stream normally.
function assetUrl(path: string): string {
  const embedded = (window as Window & { __HIKE_ASSETS__?: Record<string, string> }).__HIKE_ASSETS__;
  if (!embedded) return `${SHARED_ASSET_BASE}/${path}`;
  if (!embedded[path]) throw new Error(`Missing portable asset: ${path}`);
  return embedded[path];
}

export interface VerificationShotSpec {
  id: string;
  label: string;
  east: number;
  north: number;
  z: number;
  lookEast: number;
  lookNorth: number;
  lookZ: number;
  fovDeg: number;
  sunPitchDeg: number;
  sunYawDeg: number;
  pathTraced: boolean;
}

export interface SharedLandmarkSpec {
  id: string;
  name: string;
  kind: string;
  t: number;
  hasBulletin: boolean;
  roadEast: number;
  roadNorth: number;
  roadZ: number;
  propEast: number;
  propNorth: number;
  propZ: number;
  tanEast: number;
  tanNorth: number;
}

export interface DishSharedManifest {
  trailId: string;
  originLat: number;
  originLon: number;
  worldSizeM: number;
  heightGridSize: number;
  minElevM: number;
  maxElevM: number;
  midElevM: number;
  spanM: number;
  assetTypes: string[];
  loopWaypointsEN: [number, number][];
  landmarks: SharedLandmarkSpec[];
  verificationShots: VerificationShotSpec[];
}

export interface ParsedInstance {
  east: number;
  north: number;
  z: number;
  scale: number;
  typeId: number;
  yawRad: number;
}

export interface SharedDishBundleData {
  manifest: DishSharedManifest;
  heightU16: Uint16Array;
  instances: ParsedInstance[];
}

const gltfLoader = new GLTFLoader();
const texLoader = new THREE.TextureLoader();

let cachedDishBundle: Promise<SharedDishBundleData> | null = null;
const cachedModels = new Map<string, Promise<THREE.Group>>();
const cachedTextures = new Map<string, THREE.Texture>();

export function getSharedTexture(
  relPath: string,
  isColor: boolean,
  anisotropy = 8,
  clamp = false
): THREE.Texture {
  const key = `${relPath}|${isColor}|${clamp}`;
  const existing = cachedTextures.get(key);
  if (existing) {
    existing.anisotropy = anisotropy;
    return existing;
  }
  const tex = texLoader.load(assetUrl(relPath));
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  cachedTextures.set(key, tex);
  return tex;
}

export function setAllSharedTextureAnisotropy(anisotropy: number): void {
  for (const tex of cachedTextures.values()) {
    tex.anisotropy = anisotropy;
    tex.needsUpdate = true;
  }
}

export function loadSharedModel(relPath: string): Promise<THREE.Group> {
  const existing = cachedModels.get(relPath);
  if (existing) return existing;
  const p = new Promise<THREE.Group>((resolve, reject) => {
    gltfLoader.load(
      assetUrl(relPath),
      (gltf) => resolve(gltf.scene),
      undefined,
      (err) => reject(err)
    );
  });
  cachedModels.set(relPath, p);
  return p;
}

export function loadDishBundle(): Promise<SharedDishBundleData> {
  if (cachedDishBundle) return cachedDishBundle;
  cachedDishBundle = (async () => {
    const [manifestRes, heightRes, instRes] = await Promise.all([
      cachedFetch(assetUrl('dish/dish_manifest.json')),
      cachedFetch(assetUrl('dish/height_513.bin')),
      cachedFetch(assetUrl('dish/dish_instances.bin')),
    ]);
    if (!manifestRes.ok || !heightRes.ok || !instRes.ok) {
      throw new Error('Failed to load Stanford Dish shared bundle');
    }
    const manifest = (await manifestRes.json()) as DishSharedManifest;
    const heightBuf = await heightRes.arrayBuffer();
    const instBuf = await instRes.arrayBuffer();

    const heightU16 = new Uint16Array(heightBuf);
    const dv = new DataView(instBuf);
    const count = dv.getUint32(4, true);
    const instances: ParsedInstance[] = new Array(count);
    let off = 8;
    for (let i = 0; i < count; i++) {
      const east = dv.getInt16(off, true) * 0.1;
      const north = dv.getInt16(off + 2, true) * 0.1;
      const z = dv.getInt16(off + 4, true) * 0.1;
      const scale = dv.getUint16(off + 6, true) * 0.001;
      const typeId = dv.getUint8(off + 8);
      const yawByte = dv.getUint8(off + 9);
      instances[i] = {
        east,
        north,
        z,
        scale,
        typeId,
        yawRad: (yawByte / 255) * Math.PI * 2,
      };
      off += 12;
    }

    return { manifest, heightU16, instances };
  })();
  return cachedDishBundle;
}

/**
 * Procedurally extrudes real OpenStreetMap Bay Area buildings from compact bay_buildings.bin
 * into a single merged BufferGeometry mesh with muted palette variation and Stanford terracotta roofs.
 */
export async function buildProceduralRealBayBuildings(): Promise<{
  mesh: THREE.Mesh;
  anchors: { e: number; n: number; y: number }[];
}> {
  const res = await cachedFetch(assetUrl('common/vista/bay_buildings.bin'));
  const buf = await res.arrayBuffer();
  const dv = new DataView(buf);
  const count = dv.getUint32(4, true);

  // Upper bound: each building = 4 wall quads (16 verts, 8 tris) + pitched/flat roof (6 verts, 6 tris)
  const maxVerts = count * 22;
  const maxIdx = count * 42;
  const pos = new Float32Array(maxVerts * 3);
  const col = new Float32Array(maxVerts * 3);
  const uvs = new Float32Array(maxVerts * 2);
  const idx = new Uint32Array(maxIdx);

  let vCur = 0;
  let iCur = 0;

  const pushV = (
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    r = 1,
    g = 1,
    b = 1
  ): number => {
    const id = vCur++;
    pos[id * 3] = x;
    pos[id * 3 + 1] = y;
    pos[id * 3 + 2] = z;
    col[id * 3] = r;
    col[id * 3 + 1] = g;
    col[id * 3 + 2] = b;
    uvs[id * 2] = u;
    uvs[id * 2 + 1] = v;
    return id;
  };
  const pushT = (a: number, b: number, c: number) => {
    idx[iCur++] = a;
    idx[iCur++] = b;
    idx[iCur++] = c;
  };

  const anchors: { e: number; n: number; y: number }[] = [];
  let off = 8;
  for (let i = 0; i < count; i++) {
    const e = dv.getInt16(off, true);
    const n = dv.getInt16(off + 2, true);
    const baseY = dv.getInt16(off + 4, true) * 0.1;
    const w = dv.getUint16(off + 6, true) * 0.1;
    const d = dv.getUint16(off + 8, true) * 0.1;
    const h = dv.getUint16(off + 10, true) * 0.1;
    const yaw = (dv.getUint8(off + 12) / 255) * Math.PI;
    const flags = dv.getUint8(off + 13);
    const style = flags & 0x0f;
    const roof = (flags >> 4) & 0x0f;
    off += 16;

    // Skip far buildings near/beyond Bayfront to eliminate pale ghostly silhouettes against water.
    if (Math.hypot(e, n) > 7800) continue;
    if (anchors.length < 3600 && e > -1500 && e < 6500 && n > 800 && n < 6000) {
      anchors.push({ e, n, y: baseY });
    }

    const hw = w * 0.5;
    const hd = d * 0.5;
    const ca = Math.cos(yaw);
    const sa = Math.sin(yaw);

    // Restrict terracotta roofs strictly to Stanford campus; muted slate/charcoal/warm-grey elsewhere.
    const onStanford = Math.hypot(e - 1112, n - 2109) < 1700;
    const hsh = Math.abs(Math.sin(e * 12.9898 + n * 78.233 + style * 37.719) * 43758.5453) % 1;
    const tone = 0.62 + hsh * 0.32;
    const wr = tone * (style === 1 ? 0.90 : style === 2 ? 0.80 : 0.94);
    const wg = tone * (style === 1 ? 0.89 : style === 2 ? 0.83 : 0.91);
    const wb = tone * (style === 1 ? 0.86 : style === 2 ? 0.88 : 0.84);
    const isTerra = onStanford && roof === 1;
    const rr = tone * (isTerra ? 0.88 : 0.58);
    const rg = tone * (isTerra ? 0.62 : 0.59);
    const rb = tone * (isTerra ? 0.52 : 0.60);

    // Local corners in (east, north)
    const corners: [number, number][] = [
      [-hw, -hd],
      [hw, -hd],
      [hw, hd],
      [-hw, hd],
    ];
    const wx: number[] = [0, 0, 0, 0];
    const wz: number[] = [0, 0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const lx = corners[k][0];
      const lz = corners[k][1];
      wx[k] = e + lx * ca - lz * sa;
      wz[k] = -(n + lx * sa + lz * ca);
    }

    const u0 = style * 0.25 + 0.01;
    const u1 = style * 0.25 + 0.24;
    const vBot = 0.5;
    const vTop = 0.5 + Math.min(0.48, (h / 28) * 0.48);

    // 4 exterior wall quads (darkened at ground level to evoke Palo Alto urban tree canopy shade)
    for (let s = 0; s < 4; s++) {
      const s2 = (s + 1) & 3;
      const a = pushV(wx[s], baseY, wz[s], u0, vBot, wr * 0.72, wg * 0.74, wb * 0.72);
      const b = pushV(wx[s2], baseY, wz[s2], u1, vBot, wr * 0.72, wg * 0.74, wb * 0.72);
      const c = pushV(wx[s2], baseY + h, wz[s2], u1, vTop, wr, wg, wb);
      const dd = pushV(wx[s], baseY + h, wz[s], u0, vTop, wr, wg, wb);
      pushT(a, b, c);
      pushT(a, c, dd);
    }

    // Roof (muted terracotta / slate gable / flat commercial)
    const ru0 = style * 0.25 + 0.01;
    const ru1 = style * 0.25 + 0.24;
    const rv0 = 0.02;
    const rv1 = 0.48;

    const r0 = pushV(wx[0], baseY + h, wz[0], ru0, rv0, rr, rg, rb);
    const r1 = pushV(wx[1], baseY + h, wz[1], ru1, rv0, rr, rg, rb);
    const r2 = pushV(wx[2], baseY + h, wz[2], ru1, rv1, rr, rg, rb);
    const r3 = pushV(wx[3], baseY + h, wz[3], ru0, rv1, rr, rg, rb);

    if (roof === 1 || roof === 2) {
      const ridgeH = Math.min(4.2, Math.min(w, d) * 0.24);
      let pA: number;
      let pB: number;
      if (w >= d) {
        const ro = Math.max(0, hw - hd * 0.55);
        pA = pushV(e - ro * ca, baseY + h + ridgeH, -(n - ro * sa), ru0 + 0.06, 0.25, rr, rg, rb);
        pB = pushV(e + ro * ca, baseY + h + ridgeH, -(n + ro * sa), ru1 - 0.06, 0.25, rr, rg, rb);
        pushT(r0, r1, pB);
        pushT(r0, pB, pA);
        pushT(r2, r3, pA);
        pushT(r2, pA, pB);
        pushT(r1, r2, pB);
        pushT(r3, r0, pA);
      } else {
        const ro = Math.max(0, hd - hw * 0.55);
        pA = pushV(e + ro * sa, baseY + h + ridgeH, -(n - ro * ca), ru0 + 0.12, rv0 + 0.1, rr, rg, rb);
        pB = pushV(e - ro * sa, baseY + h + ridgeH, -(n + ro * ca), ru0 + 0.12, rv1 - 0.1, rr, rg, rb);
        pushT(r0, r1, pA);
        pushT(r1, r2, pB);
        pushT(r1, pB, pA);
        pushT(r2, r3, pB);
        pushT(r3, r0, pA);
        pushT(r3, pA, pB);
      }
    } else {
      pushT(r0, r1, r2);
      pushT(r0, r2, r3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, vCur * 3), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col.subarray(0, vCur * 3), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs.subarray(0, vCur * 2), 2));
  geo.setIndex(new THREE.BufferAttribute(idx.subarray(0, iCur), 1));
  geo.computeVertexNormals();

  const atlasTex = getSharedTexture('common/vista/building_atlas.webp', true, 8, false);
  const mat = new THREE.MeshStandardMaterial({
    map: atlasTex,
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.06,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'RealOSM_BayAreaBuildings';
  mesh.frustumCulled = false;
  return { mesh, anchors };
}

/**
 * 3D Bay Area mountain ring (17.2 km .. 46 km) providing authentic multi-ridged East Bay / Diablo Range
 * and prominent West/Southwest Santa Cruz Mountain silhouettes (Mission Peak, Mt. Allison, Monument Peak,
 * Sunol Ridge, Hayward/Oakland Hills, Mt. Diablo, Mt. Hamilton, Kings Mtn, Black Mtn, Skyline Ridge)
 * with Rayleigh aerial-perspective atmospheric haze.
 */
function buildEastBayDiabloRange(midElevM: number): THREE.Mesh {
  const segAz = 360;
  const segR = 26;
  const rInner = 17200;
  const rOuter = 46000;
  const peaks: [number, number, number, number, number][] = [
    // [eastM, northM, peakElevM, sigmaEastM, sigmaNorthM]
    // East Bay / Diablo Range (kept cleanly inside r=42 km so outer rim never clips peaks)
    [25500, 11800, 775, 2500, 2900],  // Mission Peak
    [26800, 9600, 825, 2400, 2700],   // Mt. Allison
    [28000, 7200, 795, 2800, 2800],   // Monument Peak
    [24500, 18200, 610, 3200, 3300],  // Sunol Ridge
    [19200, 26800, 560, 3300, 3600],  // Pleasanton Ridge
    [18600, 22800, 490, 3500, 3800],  // Garin / Hayward Hills
    [15400, 30200, 535, 3600, 3800],  // San Leandro / Oakland Hills
    [11800, 34200, 515, 3800, 3900],  // Grizzly Peak / East Bay Crest NNE
    [20500, 36500, 1173, 4400, 4400], // Mt. Diablo
    [35800, -9600, 1160, 5600, 5200], // Mt. Hamilton
    // Prominent West / Southwest Santa Cruz Mountains behind Stanford Dish (580..980 m)
    [-19800, 4500, 820, 4400, 6800],   // Kings Mountain / Skyline Crest
    [-21000, -4500, 890, 4600, 6400],  // Russian Ridge / Borello Crest
    [-18200, -13500, 960, 4800, 6600], // Black Mountain / Monte Bello
    [-25500, -16500, 980, 5400, 7200], // Castle Rock / Sierra Azul Ridge
    [-27500, -6800, 910, 5200, 6800],  // Butano / Pescadero Back Ridge
    [-18800, 19500, 660, 4200, 5800],  // Montara / Cahill Peninsula Crest
    [-24500, 11500, 740, 4800, 6200],  // Sweeney / Mid-Peninsula Skyline
  ];
  const verts = new Float32Array((segR + 1) * (segAz + 1) * 3);
  const cols = new Float32Array((segR + 1) * (segAz + 1) * 3);
  const indices: number[] = [];

  for (let ir = 0; ir <= segR; ir++) {
    const tr = ir / segR;
    const rad = rInner + (rOuter - rInner) * Math.pow(tr, 1.15);
    const edgeFade = THREE.MathUtils.smoothstep(tr, 0.0, 0.18);
    // Taper far outer back-slope softly so the 46 km boundary never forms a hard horizontal cliff.
    const outerFade = 1.0 - THREE.MathUtils.smoothstep(tr, 0.86, 1.0) * 0.58;
    for (let ia = 0; ia <= segAz; ia++) {
      const a = (ia / segAz) * Math.PI * 2;
      const e = Math.cos(a) * rad;
      const n = Math.sin(a) * rad;
      let elev = 10 * edgeFade;
      let canyon = 0;
      if (e > 5800 || e < -10000) {
        let peakMax = 0;
        let peakSum = 0;
        for (const [pe, pn, ph, se, sn] of peaks) {
          const de = (e - pe) / se;
          const dn = (n - pn) / sn;
          const v = ph * Math.exp(-0.5 * (de * de + dn * dn));
          if (v > peakMax) peakMax = v;
          peakSum += v * 0.18;
        }
        const combinedPeak = Math.min(1190, peakMax + Math.min(140, peakSum * 0.45));
        // Sharp 4-octave eroded mountain canyons, drainage gullies & spur ridgelines
        const r1 = 1.0 - Math.abs(Math.sin(e * 0.00036 + n * 0.00024 + 0.7));
        const r2 = 1.0 - Math.abs(Math.sin(e * 0.00084 - n * 0.00066 + 1.4));
        const r3 = 1.0 - Math.abs(Math.sin(a * 29.0 + rad * 0.00026 + 0.5));
        const r4 = 1.0 - Math.abs(Math.sin(e * 0.00165 + n * 0.00125 - 0.9));
        const ridge = r1 * r1 * 0.44 + r2 * r2 * 0.28 + r3 * r3 * 0.18 + r4 * r4 * 0.10;
        const gully = Math.pow(Math.abs(Math.sin(a * 41.0 + rad * 0.00018)), 1.6);
        const swell = 0.5 + 0.5 * Math.sin(a * 11.0 + 0.8) * Math.cos(a * 19.0 - 0.5);
        canyon = THREE.MathUtils.clamp((1.0 - r2) * 0.65 + (1.0 - gully) * 0.35, 0, 1);

        const isEast = e > 5800;
        const undulEast = isEast
          ? (130 + 185 * swell) * THREE.MathUtils.smoothstep(e, 9500, 21500)
          : 0;
        // Prominent layered Santa Cruz Mountains backbone (580..980 m) to West / Southwest
        const westMask = THREE.MathUtils.smoothstep(-e, 10000, 19500);
        const westTier = Math.exp(-Math.pow((tr - 0.38) / 0.30, 2));
        const undulWest = !isEast ? (580 + 260 * ridge * (0.65 + 0.35 * swell)) * westMask * (0.55 + 0.45 * westTier) : 0;
        const baseRidge = isEast ? undulEast + 175 * ridge : undulWest;

        elev = Math.max(combinedPeak * (0.72 + 0.38 * ridge), baseRidge) * (0.86 + 0.16 * gully) * edgeFade * outerFade;
      }
      elev = Math.max(0.2, elev);
      const y = elev - midElevM;
      const idx = ir * (segAz + 1) + ia;
      verts[idx * 3] = e;
      verts[idx * 3 + 1] = y;
      verts[idx * 3 + 2] = -n;

      const hFrac = THREE.MathUtils.clamp(elev / 980, 0, 1);
      const shade = 0.70 + 0.36 * (1.0 - canyon);
      const westTintR = e < 0 ? 0.76 : 0.96;
      const westTintG = e < 0 ? 0.88 : 0.96;
      // Cool California chaparral/oak slate-blue ridges with shadowed canyon depth
      cols[idx * 3] = THREE.MathUtils.lerp(0.11, 0.21, hFrac) * shade * westTintR;
      cols[idx * 3 + 1] = THREE.MathUtils.lerp(0.145, 0.25, hFrac) * shade * westTintG;
      cols[idx * 3 + 2] = THREE.MathUtils.lerp(0.16, 0.31, hFrac) * shade;
    }
  }
  for (let ir = 0; ir < segR; ir++) {
    for (let ia = 0; ia < segAz; ia++) {
      const a = ir * (segAz + 1) + ia;
      const b = a + 1;
      const c = (ir + 1) * (segAz + 1) + ia;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.98,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  // Multi-octave world-space FBM canyon/ridge albedo + micro-normal relief & Rayleigh aerial haze
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      `varying vec3 vRidgeWPos;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRidgeWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader =
      `varying vec3 vRidgeWPos;
      float rHash(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float rNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(rHash(i), rHash(i + vec2(1.0, 0.0)), f.x),
          mix(rHash(i + vec2(0.0, 1.0)), rHash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float rFbm(vec2 p) {
        float sum = 0.0;
        float amp = 0.5;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          float n = 1.0 - abs(rNoise(p) * 2.0 - 1.0);
          sum += amp * n * n;
          p = rot * p * 2.08 + vec2(11.3, 6.7);
          amp *= 0.5;
        }
        return sum;
      }\n` +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float distKm = length(vRidgeWPos.xz) * 0.001;
          float ridgeDetail = rFbm(vRidgeWPos.xz * 0.00052);
          float gullyDetail = rFbm(vRidgeWPos.xz * 0.00135 + vec2(4.7, -3.1));
          // Rugged sunlit grass spurs vs shadowed oak/chaparral canyon creases
          float creaseShade = 0.78 + 0.34 * ridgeDetail + 0.16 * (gullyDetail - 0.5);
          vec3 chaparralTint = mix(vec3(0.24, 0.31, 0.38), vec3(0.42, 0.48, 0.52), smoothstep(0.32, 0.78, ridgeDetail));
          vec3 ridgeCol = mix(diffuseColor.rgb * 1.45 * creaseShade, chaparralTint * creaseShade, 0.58);
          float aerial = smoothstep(16.0, 42.0, distKm);
          float rimSoft = smoothstep(32.0, 46.0, distKm);
          float valleyMist = exp(-max(0.0, (vRidgeWPos.y + ${midElevM.toFixed(1)}) * 0.0019));
          // Pale California Rayleigh sky-slate aerial perspective (warmly tinted at golden hour by directional sun!)
          vec3 rayleighSky = mix(vec3(0.46, 0.58, 0.72), vec3(0.56, 0.67, 0.80), rimSoft);
          float hazeAmt = clamp(0.38 + aerial * 0.42 + valleyMist * 0.18 + rimSoft * 0.12, 0.38, 0.90);
          diffuseColor.rgb = mix(ridgeCol, rayleighSky, hazeAmt);`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          float eps = 180.0;
          float h0 = rFbm(vRidgeWPos.xz * 0.00068);
          float hx = rFbm((vRidgeWPos.xz + vec2(eps, 0.0)) * 0.00068);
          float hz = rFbm((vRidgeWPos.xz + vec2(0.0, eps)) * 0.00068);
          vec3 rPerturb = vec3((h0 - hx) * 1.15, 0.0, (h0 - hz) * 1.15);
          normal = normalize(normal + (viewMatrix * vec4(rPerturb, 0.0)).xyz);`
        );
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'RealBayArea_DiabloRangeRing';
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Single-draw-call InstancedMesh of ~14,000 tall overlapping crinkled, leaf-textured dark-olive/cypress/oak
 * Palo Alto & Stanford urban forest canopies (r=14..24 m, h=16..28 m) concentrated across the valley
 * so only terracotta roofs and Hoover Tower emerge above a rich continuous dark-green canopy.
 */
function buildPaloAltoUrbanCanopy(anchors: { e: number; n: number; y: number }[]): THREE.InstancedMesh {
  const targetCount = 14000;
  const maxCount = Math.max(1, targetCount);
  // 5 irregular displaced foliage sub-clusters (eliminating smooth gumdrop/sphere silhouettes)
  const lobes: [number, number, number, number, number, number, number][] = [
    [0.0, 0.26, 0.0, 0.54, 0.44, 0.50, 1.3],
    [0.42, 0.02, 0.22, 0.48, 0.36, 0.44, 2.7],
    [-0.40, 0.05, 0.20, 0.46, 0.38, 0.42, 4.1],
    [0.14, -0.02, -0.40, 0.48, 0.35, 0.44, 5.9],
    [-0.28, -0.05, -0.30, 0.44, 0.34, 0.46, 7.4],
  ];
  const posArr: number[] = [];
  const nrmArr: number[] = [];
  const uvArr: number[] = [];
  const tmpN = new THREE.Vector3();
  for (const [ox, oy, oz, sx, sy, sz, seedOff] of lobes) {
    const g = new THREE.IcosahedronGeometry(0.62, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i);
      const vy = p.getY(i);
      const vz = p.getZ(i);
      // Organic angular leaf-crown crinkle (breaks spherical symmetry into rugged leafy clusters)
      const crinkle =
        1.0 +
        0.24 * Math.sin(vx * 7.3 + vz * 5.9 + seedOff) * Math.cos(vy * 6.4 - vx * 4.1) +
        0.14 * Math.sin(vy * 11.2 + vz * 9.7 - seedOff);
      const px = vx * sx * crinkle + ox;
      const py = vy * sy * crinkle + oy;
      const pz = vz * sz * crinkle + oz;
      posArr.push(px, py, pz);
      tmpN.set(vx * (1 + 0.35 * (crinkle - 1)), vy * 1.15 + 0.22, vz * (1 + 0.35 * (crinkle - 1))).normalize();
      nrmArr.push(tmpN.x, tmpN.y, tmpN.z);
      const u = (Math.atan2(pz, px) / (Math.PI * 2) + 0.5) * 2.0;
      const v = (py * 0.75 + 0.5) * 2.0;
      uvArr.push(u, v);
    }
    g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrmArr, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));

  const leafTex = makeSignTexture('palo-alto-canopy-leaf-256', 256, 256, (ctx) => {
    ctx.fillStyle = '#526244';
    ctx.fillRect(0, 0, 256, 256);
    let ls = 0x2468ace;
    const lr = () => {
      ls = (Math.imul(ls, 1664525) + 1013904223) >>> 0;
      return ls / 4294967296;
    };
    // Layered dark-shadow crevices + mid-olive + sunlit leaf dapple clusters
    for (let i = 0; i < 1600; i++) {
      const cx = lr() * 256;
      const cy = lr() * 256;
      const rx = 2.4 + lr() * 6.0;
      const ry = 2.0 + lr() * 4.8;
      const shade = lr();
      ctx.fillStyle =
        shade < 0.42
          ? 'rgba(22, 32, 16, 0.76)'
          : shade < 0.80
            ? 'rgba(72, 90, 52, 0.68)'
            : 'rgba(122, 138, 86, 0.52)';
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, lr() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  if (leafTex) {
    leafTex.wrapS = leafTex.wrapT = THREE.RepeatWrapping;
  }

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: leafTex ?? undefined,
    bumpMap: leafTex ?? undefined,
    bumpScale: 0.48,
    roughness: 0.96,
    metalness: 0.0,
  });
  const imesh = new THREE.InstancedMesh(geo, mat, maxCount);
  imesh.name = 'PaloAltoUrbanTreeCanopy';
  imesh.frustumCulled = false;
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  let s = 0x51a9d1;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  let placed = 0;
  const placeCrown = (e: number, n: number, baseY: number) => {
    if (placed >= maxCount) return;
    // Keep Hoover Tower plaza and Stanford Stadium turf clear so architectural silhouettes pop cleanly
    if (Math.hypot(e - 1112, n - 2109) < 34) return;
    if (Math.hypot(e - 1624, n - 2886) < 112) return;
    const r = 14 + rnd() * 10; // 14..24 m overlapping urban forest crowns
    const h = 16 + rnd() * 12; // 16..28 m tall mature oaks/redwoods/eucalyptus rising above 2-story roofs
    const isTallCypress = rnd() > 0.72;
    dummy.position.set(e, baseY + (isTallCypress ? h * 0.44 : h * 0.36), -n);
    dummy.rotation.set((rnd() - 0.5) * 0.14, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.14);
    dummy.scale.set(
      isTallCypress ? r * 0.74 : r,
      isTallCypress ? h * 1.24 : h,
      (isTallCypress ? r * 0.74 : r) * (0.82 + rnd() * 0.34)
    );
    dummy.updateMatrix();
    imesh.setMatrixAt(placed, dummy.matrix);
    // Deep varied California cypress/coast-live-oak/redwood forest greens
    const shade = 0.74 + rnd() * 0.48;
    col.setRGB(
      THREE.MathUtils.clamp((0.022 + rnd() * 0.032) * shade, 0.016, 0.056),
      THREE.MathUtils.clamp((0.054 + rnd() * 0.048) * shade, 0.044, 0.104),
      THREE.MathUtils.clamp((0.020 + rnd() * 0.022) * shade, 0.016, 0.044)
    );
    imesh.setColorAt(placed, col);
    placed++;
  };

  // Multi-ring dense scatter around every captured Stanford / Palo Alto building anchor
  const perAnchor = anchors.length > 0 ? Math.max(4, Math.min(8, Math.ceil((targetCount * 0.88) / anchors.length))) : 0;
  for (let ai = 0; ai < anchors.length && placed < maxCount; ai++) {
    const a = anchors[ai];
    for (let ring = 0; ring < perAnchor && placed < maxCount; ring++) {
      const ang = (ring / perAnchor) * Math.PI * 2 + rnd() * 0.95;
      const dist = ring < 2 ? 4 + rnd() * 14 : ring < 4 ? 14 + rnd() * 24 : 24 + rnd() * 38;
      placeCrown(a.e + Math.cos(ang) * dist, a.n + Math.sin(ang) * dist, a.y);
    }
  }
  // Fill remaining budget up to ~14,000 across the Stanford / Palo Alto foreground valley floor (in front of Hoover Tower & Campus)
  while (placed < maxCount && anchors.length > 0) {
    const base = anchors[Math.floor(rnd() * anchors.length)];
    const e = base.e + (rnd() - 0.5) * 140;
    const n = base.n + (rnd() - 0.5) * 140;
    if (e < -1500 || e > 6500 || n < 800 || n > 6000) continue;
    placeCrown(e, n, base.y);
  }

  imesh.count = placed;
  imesh.instanceMatrix.needsUpdate = true;
  if (imesh.instanceColor) imesh.instanceColor.needsUpdate = true;
  return imesh;
}

/** Filters out triangles within `maxRadius` of the local Y axis (e.g. removing the GLB Dish pedestal cone while keeping outer perimeter fence posts). */
function stripInnerRadiusTriangles(geo: THREE.BufferGeometry, maxRadius: number): THREE.BufferGeometry {
  const cloned = geo.clone();
  const pos = cloned.attributes.position;
  const r2 = maxRadius * maxRadius;
  const isInner = (vi: number) => {
    const x = pos.getX(vi);
    const z = pos.getZ(vi);
    return x * x + z * z < r2;
  };
  if (cloned.index) {
    const idx = cloned.index.array;
    const kept: number[] = [];
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i];
      const b = idx[i + 1];
      const c = idx[i + 2];
      if (!isInner(a) || !isInner(b) || !isInner(c)) {
        kept.push(a, b, c);
      }
    }
    cloned.setIndex(kept);
  }
  return cloned;
}

/** Merge a list of transformed BufferGeometries (position + normal + optional uv) into 1 single draw-call geometry. */
function mergeSimpleGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIdx = 0;
  const copyUv = parts.length > 0 && parts.every((p) => Boolean(p.attributes.uv));
  for (const p of parts) {
    totalVerts += p.attributes.position.count;
    totalIdx += p.index ? p.index.count : p.attributes.position.count;
  }
  const pos = new Float32Array(totalVerts * 3);
  const nrm = new Float32Array(totalVerts * 3);
  const uvs = copyUv ? new Float32Array(totalVerts * 2) : null;
  const idx = new Uint32Array(totalIdx);
  let vOff = 0;
  let iOff = 0;
  for (const p of parts) {
    const pPos = p.attributes.position;
    if (!p.attributes.normal) p.computeVertexNormals();
    const pNrm = p.attributes.normal;
    const pUv = copyUv ? p.attributes.uv : null;
    for (let i = 0; i < pPos.count; i++) {
      pos[(vOff + i) * 3] = pPos.getX(i);
      pos[(vOff + i) * 3 + 1] = pPos.getY(i);
      pos[(vOff + i) * 3 + 2] = pPos.getZ(i);
      nrm[(vOff + i) * 3] = pNrm.getX(i);
      nrm[(vOff + i) * 3 + 1] = pNrm.getY(i);
      nrm[(vOff + i) * 3 + 2] = pNrm.getZ(i);
      if (uvs && pUv) {
        uvs[(vOff + i) * 2] = pUv.getX(i);
        uvs[(vOff + i) * 2 + 1] = pUv.getY(i);
      }
    }
    if (p.index) {
      for (let i = 0; i < p.index.count; i++) idx[iOff++] = p.index.getX(i) + vOff;
    } else {
      for (let i = 0; i < pPos.count; i++) idx[iOff++] = vOff + i;
    }
    vOff += pPos.count;
    p.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  if (uvs) out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

const _strutUp = new THREE.Vector3(0, 1, 0);
const _strutDir = new THREE.Vector3();
const _strutMid = new THREE.Vector3();
const _strutQuat = new THREE.Quaternion();
const _strutMat = new THREE.Matrix4();
const _strutScale = new THREE.Vector3(1, 1, 1);

function makeStrutGeometry(a: THREE.Vector3, b: THREE.Vector3, radius: number, radialSegs = 6): THREE.BufferGeometry {
  _strutDir.subVectors(b, a);
  const len = _strutDir.length();
  const geo = new THREE.CylinderGeometry(radius, radius, Math.max(0.05, len), radialSegs, 1);
  _strutDir.normalize();
  _strutQuat.setFromUnitVectors(_strutUp, _strutDir);
  _strutMid.addVectors(a, b).multiplyScalar(0.5);
  _strutMat.compose(_strutMid, _strutQuat, _strutScale);
  geo.applyMatrix4(_strutMat);
  return geo;
}

/** Exact bilinear height lookup on the Stanford Dish Uint16 heightmap so extra props are 100% grounded. */
function sampleBundleTerrainHeight(bundle: SharedDishBundleData, x: number, z: number): number {
  const gridN = bundle.manifest.heightGridSize;
  const halfM = bundle.manifest.worldSizeM * 0.5;
  const gx = THREE.MathUtils.clamp(((x + halfM) / (halfM * 2)) * (gridN - 1), 0, gridN - 1.001);
  const gy = THREE.MathUtils.clamp(((z + halfM) / (halfM * 2)) * (gridN - 1), 0, gridN - 1.001);
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  const i00 = iy * gridN + ix;
  const h =
    (bundle.heightU16[i00] * (1 - fx) + bundle.heightU16[i00 + 1] * fx) * (1 - fy) +
    (bundle.heightU16[i00 + gridN] * (1 - fx) + bundle.heightU16[i00 + gridN + 1] * fx) * fy;
  return (h / 65535 - 0.5) * bundle.manifest.spanM;
}

/**
 * Builds the iconic ~38 m slender tapered galvanized steel lattice radio tower standing beside
 * the Stanford Dish compound (matching real 06_golden_hour_dish.jpg) as a single merged draw call.
 */
function buildDishLatticeRadioTower(): THREE.Group {
  const towerGroup = new THREE.Group();
  towerGroup.name = 'StanfordDishLatticeRadioTower';
  const steelParts: THREE.BufferGeometry[] = [];

  const latticeH = 31.0;
  const mastTopH = 38.0;
  const tiers = 9;
  const halfWidthAt = (y: number) => {
    const t = THREE.MathUtils.clamp(y / latticeH, 0, 1);
    return THREE.MathUtils.lerp(2.25, 0.34, Math.pow(t, 0.78));
  };
  const cornerAt = (y: number, ci: number) => {
    const w = halfWidthAt(y);
    const sx = ci === 0 || ci === 3 ? -1 : 1;
    const sz = ci === 0 || ci === 1 ? -1 : 1;
    return new THREE.Vector3(sx * w, y, sz * w);
  };

  // Concrete footing pads embedded -1.6 m into hillside so tower never floats on sloped terrain
  const footing = new THREE.BoxGeometry(5.0, 2.0, 5.0);
  footing.translate(0, -0.65, 0);
  const footingMat = new THREE.MeshStandardMaterial({ color: 0xbcb8ae, roughness: 0.92, metalness: 0.02 });
  featherShadow(footingMat);
  const footingMesh = new THREE.Mesh(footing, footingMat);
  footingMesh.castShadow = true;
  footingMesh.receiveShadow = true;
  towerGroup.add(footingMesh);

  for (let t = 0; t < tiers; t++) {
    const y0 = (t / tiers) * latticeH;
    const y1 = ((t + 1) / tiers) * latticeH;
    // 1.5x thicker lattice struts so tower silhouettes remain crisp & anti-aliased from 120m away
    const legR = THREE.MathUtils.lerp(0.165, 0.085, t / tiers);
    const braceR = THREE.MathUtils.lerp(0.082, 0.048, t / tiers);
    for (let c = 0; c < 4; c++) {
      const cNext = (c + 1) & 3;
      const b0 = cornerAt(y0, c);
      const b1 = cornerAt(y0, cNext);
      const t0 = cornerAt(y1, c);
      const t1 = cornerAt(y1, cNext);
      // 4 inclined corner legs
      steelParts.push(makeStrutGeometry(b0, t0, legR, 6));
      // Horizontal tier cross-bar
      steelParts.push(makeStrutGeometry(t0, t1, braceR * 1.15, 5));
      // Diagonal X-bracing across each bay
      steelParts.push(makeStrutGeometry(b0, t1, braceR, 5));
      steelParts.push(makeStrutGeometry(b1, t0, braceR, 5));
    }
  }
  // Sturdy top lightning/antenna whip needle (31..38 m) + crossbar dipoles
  steelParts.push(makeStrutGeometry(new THREE.Vector3(0, latticeH - 0.5, 0), new THREE.Vector3(0, mastTopH, 0), 0.085, 6));
  steelParts.push(makeStrutGeometry(new THREE.Vector3(-1.05, 32.5, 0), new THREE.Vector3(1.05, 32.5, 0), 0.052, 5));
  steelParts.push(makeStrutGeometry(new THREE.Vector3(0, 34.8, -0.85), new THREE.Vector3(0, 34.8, 0.85), 0.048, 5));

  const towerMat = new THREE.MeshStandardMaterial({
    color: 0xd4dce3,
    roughness: 0.46,
    metalness: 0.46,
  });
  featherShadow(towerMat);
  const latticeMesh = new THREE.Mesh(mergeSimpleGeometries(steelParts), towerMat);
  latticeMesh.castShadow = true;
  latticeMesh.receiveShadow = true;
  towerGroup.add(latticeMesh);

  return towerGroup;
}

export interface SharedDishPropsResult {
  group: THREE.Group;
  bulletins: InteractableBulletin[];
  benches: InteractableBench[];
  beacons: THREE.Mesh[];
  setQuality(q: GraphicsQuality): void;
  update(elapsedSeconds: number, windMph: number): void;
  dispose(): void;
}

export function qualityGrassMultiplier(q: GraphicsQuality): number {
  switch (q) {
    case 'battery':
      return 0.25;
    case 'low':
      return 0.5;
    case 'medium':
      return 0.85;
    case 'high':
      return 1.15;
    case 'ultra':
      return 1.5;
    case 'photorealistic':
      return 1.8;
  }
}

// Project weathered Franciscan sandstone & pale sage lichen across Dish ridge boulder scans.
function applyRockSurface(material: THREE.MeshStandardMaterial) {
  const albedo = getSharedTexture('common/textures/T_FranciscanRock_Albedo.webp', true, 8);
  const normalTex = getSharedTexture('common/textures/T_FranciscanRock_Normal.webp', false, 8);
  material.color.setHex(0x9d9789);
  material.roughness = 0.90;
  material.metalness = 0;
  material.flatShading = false;
  material.onBeforeCompile = shader => {
    shader.uniforms.uRockColor = { value: albedo };
    shader.uniforms.uRockNormal = { value: normalTex };
    const varyings = 'varying vec3 vRockPos; varying vec3 vRockNormal;\n';
    shader.vertexShader = varyings + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vRockPos = (instanceMatrix * vec4(position, 1.0)).xyz;
      vRockNormal = normalize(mat3(instanceMatrix) * normal);
    `);
    shader.fragmentShader = varyings + 'uniform sampler2D uRockColor, uRockNormal;\n' +
      shader.fragmentShader.replace('#include <map_fragment>', `
        vec3 a = abs(normalize(vRockNormal));
        vec3 weights = a * a; weights *= weights;
        weights /= max(0.0001, dot(weights, vec3(1.0)));
        vec3 p = vRockPos * 0.16;
        vec3 rawRock = texture2D(uRockColor, p.yz).rgb * weights.x
                     + texture2D(uRockColor, p.xz).rgb * weights.y
                     + texture2D(uRockColor, p.xy).rgb * weights.z;
        float rLuma = dot(rawRock, vec3(0.299, 0.587, 0.114));
        // Weathered sun-bleached grey-tan Franciscan sandstone (#9d9789) rather than dark brown chert
        vec3 sandstone = vec3(0.36, 0.34, 0.285) * (0.62 + 1.15 * rLuma);
        float lichen = smoothstep(0.48, 0.84, vRockNormal.y);
        diffuseColor.rgb = mix(sandstone, vec3(0.34, 0.38, 0.28), lichen * 0.42);
      `).replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        vec3 na = abs(normalize(vRockNormal));
        vec3 nw = na * na; nw *= nw;
        nw /= max(0.0001, dot(nw, vec3(1.0)));
        vec3 np = vRockPos * 0.16;
        vec3 rn = (texture2D(uRockNormal, np.yz).xyz * nw.x
                 + texture2D(uRockNormal, np.xz).xyz * nw.y
                 + texture2D(uRockNormal, np.xy).xyz * nw.z) * 2.0 - 1.0;
        vec3 rw = vec3(rn.x * 0.55, rn.y * 0.25, rn.x * 0.38);
        normal = normalize(normal + (viewMatrix * vec4(rw, 0.0)).xyz);
      `);
  };
}

// Give static scans local bounds so both the player and the sun can cull whole
// groups. Keep original placement, geometry and shadow casters at every distance.
function staticCells(instances: ParsedInstance[]): ParsedInstance[][] {
  const cells = new Map<string, ParsedInstance[]>();
  for (const instance of instances) {
    const key = Math.floor(instance.east / 128) + ',' + Math.floor(instance.north / 128);
    const cell = cells.get(key);
    if (cell) cell.push(instance);
    else cells.set(key, [instance]);
  }
  return [...cells.values()];
}

const landmarkTexCache = new Map<string, THREE.CanvasTexture>();
function makeSignTexture(key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const hit = landmarkTexCache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  draw(ctx);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  landmarkTexCache.set(key, tex);
  return tex;
}

function enhanceLandmarkMaterial(mat: THREE.MeshStandardMaterial, landmarkName: string): void {
  const m = mat.name;
  if (landmarkName === 'landmark_gate' && m === 'PaperSheet') {
    const tex = makeSignTexture('gate-sign', 512, 256, (ctx) => {
      ctx.fillStyle = '#ddd7c9';
      ctx.fillRect(0, 0, 512, 256);
      ctx.strokeStyle = '#5f6468';
      ctx.lineWidth = 10;
      ctx.strokeRect(14, 14, 484, 228);
      ctx.fillStyle = '#2d3336';
      ctx.font = 'bold 38px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText('STANFORD DISH AREA', 256, 78);
      ctx.fillStyle = '#6c2a24';
      ctx.font = 'bold 26px sans-serif';
      ctx.fillText('OPEN SUNRISE – SUNSET', 256, 132);
      ctx.fillStyle = '#3c4246';
      ctx.font = '22px sans-serif';
      ctx.fillText('STAY ON PAVED TRAIL • NO BIKES OR DOGS', 256, 184);
      ctx.fillStyle = '#5a5f63';
      for (const [bx, by] of [[28, 28], [484, 28], [28, 228], [484, 228]]) {
        ctx.beginPath(); ctx.arc(bx, by, 7, 0, Math.PI * 2); ctx.fill();
      }
    });
    if (tex) mat.map = tex;
    mat.color.setHex(0xffffff);
    mat.roughness = 0.82;
    mat.metalness = 0.05;
    mat.side = THREE.DoubleSide;
  } else if (landmarkName === 'landmark_kiosk' && (m === 'CorkBoard' || m === 'PaperSheet')) {
    const tex = makeSignTexture(`kiosk-${m}`, 512, 384, (ctx) => {
      ctx.fillStyle = m === 'CorkBoard' ? '#8c6b48' : '#e6dcc5';
      ctx.fillRect(0, 0, 512, 384);
      for (let i = 0; i < 600; i++) {
        ctx.fillStyle = i % 2 ? 'rgba(60,40,20,0.08)' : 'rgba(255,240,215,0.06)';
        ctx.fillRect((i * 73) % 512, (i * 137) % 384, 4, 3);
      }
      ctx.strokeStyle = '#3e2d1d';
      ctx.lineWidth = 6;
      ctx.strokeRect(18, 18, 476, 348);
      ctx.fillStyle = '#2c2218';
      ctx.font = 'bold 28px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText('FOOTHILLS TRAIL MAP & NOTICES', 256, 62);
      ctx.fillStyle = '#efe7d2';
      ctx.fillRect(46, 92, 196, 238);
      ctx.fillRect(268, 92, 198, 238);
      ctx.strokeStyle = '#7a2e22';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.ellipse(144, 210, 62, 78, 0.3, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#43362a';
      ctx.font = '18px sans-serif';
      ctx.fillText('3.7 mi Loop Trail', 144, 314);
      ctx.fillText('Weather Forecast', 367, 130);
      ctx.fillStyle = '#6c5c4a';
      for (let y = 160; y < 300; y += 22) ctx.fillRect(290, y, 152, 6);
    });
    if (tex) mat.map = tex;
    mat.color.setHex(0xffffff);
    mat.roughness = 0.9;
  } else if (landmarkName === 'landmark_stanford_dish' && m === 'DishAluminum') {
    // Analytical anti-aliased polar wire-mesh & radial/concentric aluminum rib filigree (zero mipmap waffle bloat!)
    mat.map = null;
    mat.bumpMap = null;
    mat.color.setHex(0xeaf0f6);
    mat.alphaTest = 0;
    mat.transparent = true;
    mat.depthWrite = false;
    mat.side = THREE.DoubleSide;
    mat.roughness = 0.36;
    mat.metalness = 0.44;
    mat.customProgramCacheKey = () => 'dish-analytical-polar-filigree';
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader =
        `varying vec2 vDishUv;\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vDishUv = uv;`
        );
      shader.fragmentShader =
        `varying vec2 vDishUv;\n` +
        shader.fragmentShader.replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec2 d = vDishUv - vec2(0.5);
          float r = length(d) * 2.0;
          float ang = atan(d.y, d.x);
          vec2 unitDir = d / max(length(d), 1e-4);
          float fwR = max(fwidth(r), 0.0012);
          float arcFw = max(length(fwidth(unitDir)) * max(r, 0.06), fwR);
          float hubMask = 1.0 - smoothstep(0.068 - fwR, 0.068 + fwR, r);
          float rimMask = smoothstep(0.968 - fwR, 0.968 + fwR, r) * (1.0 - smoothstep(1.0 - fwR, 1.0 + fwR, r));
          float ringPhase = fract(r * 16.0);
          float ringDist = min(ringPhase, 1.0 - ringPhase) / 16.0;
          float ringW = max(0.0024, fwR * 0.62);
          float ringMask = (1.0 - smoothstep(ringW * 0.35, ringW * 1.15, ringDist)) * step(0.06, r) * step(r, 0.988);
          float s36 = abs(fract(ang * (36.0 / 6.2831853)) - 0.5) * (6.2831853 / 36.0) * max(r, 0.06);
          float radW = max(0.0024, arcFw * 0.58);
          float radMask = (1.0 - smoothstep(radW * 0.35, radW * 1.15, s36)) * step(0.06, r) * step(r, 0.992);
          float s72 = abs(fract(ang * (36.0 / 6.2831853) + 0.5) - 0.5) * (6.2831853 / 36.0) * max(r, 0.06);
          float secMask = (1.0 - smoothstep(radW * 0.25, radW * 0.85, s72)) * smoothstep(0.38, 0.44, r) * step(r, 0.992);
          vec2 meshUV = vDishUv * 128.0;
          vec2 meshF = abs(fract(meshUV) - 0.5);
          vec2 fwM = max(fwidth(meshUV), vec2(0.02));
          vec2 wireXY = 1.0 - smoothstep(vec2(0.41) - fwM, vec2(0.41) + fwM, meshF);
          float closeWire = max(wireXY.x, wireXY.y);
          float distFade = smoothstep(0.28, 0.95, max(fwM.x, fwM.y));
          float wireAlpha = mix(closeWire * 0.70 + 0.12, 0.36, distFade) * (1.0 - smoothstep(0.992, 1.01, r));
          float ribAlpha = max(max(hubMask, rimMask), max(ringMask * 0.94, max(radMask * 0.95, secMask * 0.76)));
          diffuseColor.a = clamp(max(ribAlpha, wireAlpha), 0.0, 0.98);
          diffuseColor.rgb = mix(vec3(0.76, 0.82, 0.87), vec3(0.95, 0.97, 0.99), ribAlpha);`
        );
    };
  } else if (landmarkName === 'landmark_stanford_dish' && m === 'SteelDark') {
    // Inner tapered cone is stripped in favor of DishGantryPowderBlue; keep remaining 27.5m perimeter fence posts crisp galvanized steel
    mat.normalMap = null;
    mat.roughnessMap = null;
    mat.map = null;
    mat.color.setHex(0x8c9da9);
    mat.alphaTest = 0;
    mat.transparent = false;
    mat.roughness = 0.54;
    mat.metalness = 0.42;
  } else if (landmarkName === 'landmark_stanford_dish' && m === 'SteelLight') {
    mat.normalMap = null;
    mat.roughnessMap = null;
    mat.color.setHex(0xe2eaf0);
    mat.roughness = 0.46;
    mat.metalness = 0.34;
  } else if (landmarkName === 'landmark_stanford_dish' && m === 'StanfordCardinal') {
    // Crisp off-white/light galvanized focal receiver housing matching real Stanford Dish
    mat.color.setHex(0xe6ebf0);
    mat.roughness = 0.48;
    mat.metalness = 0.28;
  } else if (landmarkName === 'landmark_stanford_dish' && (m === 'SRIControlHut' || m === 'ControlHut')) {
    mat.normalMap = getSharedTexture('common/textures/T_DishAsphalt_Normal.webp', false, 8);
    mat.normalScale = new THREE.Vector2(0.18, 0.18);
    mat.color.setHex(0xe6e8e3);
    mat.roughness = 0.86;
    mat.metalness = 0.04;
  } else if (landmarkName === 'bay_hero_landmarks' && m === 'StanfordSandstone') {
    const tex = makeSignTexture('hoover-limestone', 512, 512, (ctx) => {
      ctx.fillStyle = '#ddd0b6';
      ctx.fillRect(0, 0, 512, 512);
      for (let x = 0; x < 512; x += 32) {
        ctx.fillStyle = x % 64 === 0 ? 'rgba(95,82,64,0.16)' : 'rgba(255,248,235,0.10)';
        ctx.fillRect(x, 0, 8, 512);
      }
      for (let y = 0; y < 512; y += 64) {
        ctx.fillStyle = 'rgba(85,74,58,0.12)';
        ctx.fillRect(0, y, 512, 2);
      }
      ctx.fillStyle = '#433c34';
      for (let y = 96; y < 440; y += 84) {
        for (let x = 56; x < 480; x += 108) {
          ctx.fillRect(x, y, 16, 36);
        }
      }
    });
    if (tex) { tex.wrapS = tex.wrapT = THREE.RepeatWrapping; mat.map = tex; }
    mat.color.setHex(0xffffff);
    mat.roughness = 0.88;
  } else if (landmarkName === 'bay_hero_landmarks' && m === 'BelfryArch') {
    const tex = makeSignTexture('hoover-belfry', 256, 256, (ctx) => {
      ctx.fillStyle = '#c8baa0';
      ctx.fillRect(0, 0, 256, 256);
      ctx.fillStyle = '#241e1a';
      for (let x = 22; x < 236; x += 62) {
        ctx.beginPath();
        ctx.arc(x + 20, 110, 18, Math.PI, 0);
        ctx.lineTo(x + 38, 224);
        ctx.lineTo(x + 2, 224);
        ctx.closePath();
        ctx.fill();
      }
    });
    if (tex) mat.map = tex;
    mat.color.setHex(0xffffff);
    mat.roughness = 0.9;
  } else if (landmarkName === 'bay_hero_landmarks' && m === 'StanfordTerracotta') {
    const tex = makeSignTexture('hoover-dome', 256, 256, (ctx) => {
      ctx.fillStyle = '#9e533c';
      ctx.fillRect(0, 0, 256, 256);
      ctx.strokeStyle = 'rgba(55,24,14,0.35)';
      ctx.lineWidth = 3;
      for (let x = 0; x < 256; x += 16) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 256); ctx.stroke(); }
      for (let y = 0; y < 256; y += 22) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(256, y); ctx.stroke(); }
    });
    if (tex) { tex.wrapS = tex.wrapT = THREE.RepeatWrapping; mat.map = tex; }
    mat.color.setHex(0xffffff);
    mat.roughness = 0.86;
  } else if (landmarkName === 'bay_hero_landmarks' && m === 'StanfordStadiumConcrete') {
    // Tone Stanford Stadium bowl to warm weathered stone (#bfb5a3) with world-space dark horizontal concrete bowl striping!
    mat.color.setHex(0xbfb5a3);
    mat.roughness = 0.91;
    mat.metalness = 0.02;
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader =
        `varying vec3 vStadPos;\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vStadPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );
      shader.fragmentShader =
        `varying vec3 vStadPos;\n` +
        shader.fragmentShader.replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float tierBand = smoothstep(0.62, 0.94, abs(sin(vStadPos.y * 0.92)));
          float concourse = smoothstep(1.9, 0.35, abs(vStadPos.y + 70.5)) + smoothstep(1.5, 0.3, abs(vStadPos.y + 63.8)) * 0.85;
          float angRib = atan(vStadPos.z + 2886.0, vStadPos.x - 1624.0);
          float pilaster = smoothstep(0.84, 0.98, abs(sin(angRib * 24.0))) * 0.16;
          float shadeMul = clamp(1.0 - tierBand * 0.16 - concourse * 0.34 - pilaster, 0.45, 1.0);
          diffuseColor.rgb *= shadeMul;`
        );
    };
  } else if (m === 'TimberDark' || m === 'Redwood') {
    const tex = makeSignTexture('redwood-kiosk', 256, 256, (ctx) => {
      ctx.fillStyle = '#735742';
      ctx.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 280; i++) {
        const x = (i * 41) % 256;
        ctx.fillStyle = i % 2 ? 'rgba(52,36,24,0.14)' : 'rgba(165,134,106,0.10)';
        ctx.fillRect(x, 0, 2 + (i % 3), 256);
      }
      for (let y = 0; y < 256; y += 48) {
        ctx.fillStyle = 'rgba(42,28,18,0.12)';
        ctx.fillRect(0, y, 256, 2);
      }
    });
    if (tex) { tex.wrapS = tex.wrapT = THREE.RepeatWrapping; mat.map = tex; }
    mat.normalMap = null;
    mat.roughnessMap = null;
    mat.color.setHex(m === 'TimberDark' ? 0xbcae9e : 0xcfbca8);
    mat.roughness = 0.90;
  } else if (m === 'ShingleRoof') {
    const pbr = materialLibrary.getShingleRoof();
    mat.map = pbr.map;
    mat.normalMap = pbr.normalMap;
    mat.roughnessMap = pbr.roughnessMap;
    mat.color.setHex(0x78746d);
    mat.roughness = 0.94;
  } else if (m === 'GateSteel' || m === 'SteelDark' || m === 'SteelLight' || m === 'HutRoof') {
    const pbr = materialLibrary.getCorrugatedMetal();
    mat.normalMap = pbr.normalMap;
    mat.roughnessMap = pbr.roughnessMap;
    if (m === 'SteelLight') {
      mat.color.setHex(0x7fa4be);
      mat.roughness = 0.56;
      mat.metalness = 0.38;
    } else if (m === 'SteelDark') {
      mat.color.setHex(0x3e4b56);
      mat.roughness = 0.62;
      mat.metalness = 0.48;
    } else {
      mat.roughness = 0.62;
      mat.metalness = 0.52;
    }
  } else if (m === 'Concrete' || m === 'SRIControlHut') {
    mat.normalMap = getSharedTexture('common/textures/T_DishAsphalt_Normal.webp', false, 8);
    mat.normalScale = new THREE.Vector2(0.35, 0.35);
    mat.roughness = 0.92;
  }
  mat.needsUpdate = true;
}

/**
 * Populates the real 2km Stanford Dish terrain with the EXACT shared GLB flora, boulders,
 * 46m Stanford Dish telescope, trail furniture, outer ranch perimeter fences, AND
 * Binocular-grade 40km real 3D Distant Vista (USGS DEM + Diablo Range ring + SF Bay + OSM buildings + Hoover Tower/Bridges).
 */
export async function buildSharedDishObjectsAndVista(
  bundle: SharedDishBundleData,
  colliders: CollisionWorld,
  quality: GraphicsQuality
): Promise<SharedDishPropsResult> {
  const group = new THREE.Group();
  group.name = 'SharedDishObjectsAndVista';

  const bulletins: InteractableBulletin[] = [];
  const benches: InteractableBench[] = [];
  const beacons: THREE.Mesh[] = [];
  const scalableGrassMeshes: { mesh: THREE.InstancedMesh; fullCount: number }[] = [];
  const windUniforms = { uTime: { value: 0 }, uWind: { value: 1.0 } };
  let bayWaterNormal: THREE.Texture | null = null;

  const season = getLiveBayAreaSeason();

  // 1. Load Distant Vista in parallel (40km USGS DEM + Diablo Range ring + SF Bay + OSM buildings + Hoover Tower + canopy!)
  const vistaGroup = new THREE.Group();
  vistaGroup.name = 'RealBayAreaDistantVista';
  group.add(vistaGroup);

  const [backdropScene, heroScene, { mesh: buildingsMesh, anchors: buildingAnchors }] = await Promise.all([
    loadSharedModel('common/vista/bay_backdrop.glb'),
    loadSharedModel('common/vista/bay_hero_landmarks.glb'),
    buildProceduralRealBayBuildings(),
  ]);
  const backdropClone = backdropScene.clone(true);
  backdropClone.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.frustumCulled = false;
      o.receiveShadow = false;
      o.castShadow = false;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        m.side = THREE.DoubleSide;
        if (m instanceof THREE.MeshStandardMaterial && m.name === 'SFBayWaterMat') {
          const wNrm = materialLibrary.getWaterNormal();
          wNrm.repeat.set(80, 80);
          wNrm.wrapS = wNrm.wrapT = THREE.RepeatWrapping;
          m.normalMap = wNrm;
          m.normalScale = new THREE.Vector2(0.32, 0.32);
          m.roughness = 0.14;
          m.metalness = 0.24;
          m.color.setHex(0x1e4058);
          bayWaterNormal = wNrm;
        } else if (m instanceof THREE.MeshStandardMaterial && m.name === 'BayAreaBackdropMat') {
          m.onBeforeCompile = (shader) => {
            shader.vertexShader = `varying vec3 vBackWPos;\n` + shader.vertexShader.replace(
              '#include <begin_vertex>',
              `#include <begin_vertex>
              vec4 bwTmp = modelMatrix * vec4(transformed, 1.0);
              // Sink far-East flat shoreline ribbon smoothly into the Bay so hazy blue East Bay hills take over cleanly
              float eastFade = smoothstep(13800.0, 19800.0, length(bwTmp.xz)) * step(5500.0, bwTmp.x);
              transformed.y -= eastFade * 115.0;
              vBackWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
            );
            shader.fragmentShader = `varying vec3 vBackWPos;\n` + shader.fragmentShader.replace(
              '#include <map_fragment>',
              `#include <map_fragment>
              float isValley = step(-99.5, vBackWPos.y) * step(vBackWPos.y, -52.0)
                * step(-1500.0, vBackWPos.x) * step(vBackWPos.x, 8600.0);
              float m1 = sin(vBackWPos.x * 0.017 + sin(vBackWPos.z * 0.013) * 2.2) * cos(vBackWPos.z * 0.019 - vBackWPos.x * 0.011);
              float m2 = sin(vBackWPos.x * 0.053 - vBackWPos.z * 0.047);
              float forestMottle = 0.68 + 0.36 * (0.5 + 0.5 * m1) + 0.14 * m2;
              vec3 darkUrbanForest = vec3(0.068, 0.145, 0.056) * forestMottle;
              diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * vec3(0.18, 0.32, 0.15), darkUrbanForest, 0.65), isValley * 0.90);
              // Soften any remaining far-East Bay mudflats/shoreline beyond 9.2 km into misty pale blue-slate
              float farShore = smoothstep(9200.0, 15200.0, length(vBackWPos.xz)) * step(5000.0, vBackWPos.x);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.52, 0.62), farShore * 0.85);`
            );
          };
        }
      }
    }
  });
  const heroClone = heroScene.clone(true);
  heroClone.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.frustumCulled = false;
      if (o.name === 'Hoover_Dome' || o.name === 'Hoover_Spire') {
        o.visible = false;
        return;
      }
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial) {
          enhanceLandmarkMaterial(m, 'bay_hero_landmarks');
        }
      }
    }
  });
  // Architectural Hoover Tower cap + 4 recessed dark arched belfry windows & vertical sandstone corner pilasters
  const hooverCap = new THREE.Group();
  hooverCap.name = 'HooverTowerArchitecturalCap';
  hooverCap.position.set(1112.2, 1.7, -2109.2);
  const parapetMat = new THREE.MeshStandardMaterial({ color: 0xdccfb4, roughness: 0.88, metalness: 0.0 });
  const pilasterMat = new THREE.MeshStandardMaterial({ color: 0xd2c2a2, roughness: 0.90, metalness: 0.0 });
  const archVoidMat = new THREE.MeshStandardMaterial({ color: 0x1b1512, roughness: 0.96, metalness: 0.0 });
  const domeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84, metalness: 0.02 });
  domeMat.name = 'StanfordTerracotta';
  enhanceLandmarkMaterial(domeMat, 'bay_hero_landmarks');
  const parapet = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 7.6, 1.8, 8), parapetMat);
  parapet.position.y = 0.0;
  const domeProfile = [
    new THREE.Vector2(6.8, 0.9),
    new THREE.Vector2(6.4, 2.8),
    new THREE.Vector2(5.2, 5.1),
    new THREE.Vector2(3.5, 7.0),
    new THREE.Vector2(1.7, 8.5),
  ];
  const dome = new THREE.Mesh(new THREE.LatheGeometry(domeProfile, 16), domeMat);
  const cupola = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.9, 3.2, 8), parapetMat);
  cupola.position.y = 10.0;
  const spire = new THREE.Mesh(new THREE.ConeGeometry(0.45, 5.2, 8), parapetMat);
  spire.position.y = 14.0;

  // 4 recessed dark arched belfry windows (1 per cardinal face) + sandstone reveal frames & corner pilasters
  const archParts: THREE.BufferGeometry[] = [];
  const pilasterParts: THREE.BufferGeometry[] = [];
  const faceDirs: [number, number, number][] = [
    [0, 1, 0],
    [0, -1, Math.PI],
    [1, 0, Math.PI * 0.5],
    [-1, 0, -Math.PI * 0.5],
  ];
  for (const [fx, fz, ry] of faceDirs) {
    // Dark recessed arched window opening (lower bay + semicircular crown)
    const winBody = new THREE.BoxGeometry(5.0, 5.0, 0.5);
    winBody.rotateY(ry);
    winBody.translate(fx * 7.06, -5.8, fz * 7.06);
    archParts.push(winBody);

    const winCrown = new THREE.CylinderGeometry(2.5, 2.5, 0.5, 14);
    winCrown.rotateX(Math.PI * 0.5);
    winCrown.rotateY(ry);
    winCrown.translate(fx * 7.06, -3.3, fz * 7.06);
    archParts.push(winCrown);

    // Subtle dark vertical shaft louver/window flutes down each main face
    for (const sOff of [-3.4, 0, 3.4]) {
      const slit = new THREE.BoxGeometry(0.95, 44.0, 0.35);
      slit.translate(sOff, -36.0, 9.06);
      slit.rotateY(ry);
      archParts.push(slit);
    }

    // Proud sandstone arch reveal piers flanking each belfry arch so windows look genuinely recessed
    for (const jOff of [-3.3, 3.3]) {
      const jamb = new THREE.BoxGeometry(1.5, 8.2, 0.85);
      jamb.translate(jOff, -4.6, 7.22);
      jamb.rotateY(ry);
      pilasterParts.push(jamb);
    }
    const lintel = new THREE.BoxGeometry(8.2, 1.1, 0.85);
    lintel.translate(0, -0.6, 7.22);
    lintel.rotateY(ry);
    pilasterParts.push(lintel);
  }
  // Vertical sandstone corner pilasters along both the belfry and main Hoover shaft
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const belfryPilaster = new THREE.BoxGeometry(1.65, 9.2, 1.65);
      belfryPilaster.translate(sx * 6.95, -4.5, sz * 6.95);
      pilasterParts.push(belfryPilaster);

      const shaftPilaster = new THREE.BoxGeometry(2.1, 55.5, 2.1);
      shaftPilaster.translate(sx * 8.9, -37.2, sz * 8.9);
      pilasterParts.push(shaftPilaster);
    }
  }
  const hooverArches = new THREE.Mesh(mergeSimpleGeometries(archParts), archVoidMat);
  hooverArches.name = 'HooverArchDetail';
  const hooverPilasters = new THREE.Mesh(mergeSimpleGeometries(pilasterParts), pilasterMat);
  hooverPilasters.name = 'HooverArchDetail';
  hooverCap.add(parapet, dome, cupola, spire, hooverArches, hooverPilasters);

  const diabloRing = buildEastBayDiabloRange(bundle.manifest.midElevM);
  const paloAltoCanopy = buildPaloAltoUrbanCanopy(buildingAnchors);
  vistaGroup.add(backdropClone, diabloRing, paloAltoCanopy, heroClone, hooverCap, buildingsMesh);

  // 2. Group instances by asset type and load all required shared GLB models in parallel!
  const { assetTypes, instances } = bundle.manifest ? { assetTypes: bundle.manifest.assetTypes, instances: bundle.instances } : { assetTypes: [], instances: [] };
  const isProceduralFlora = (name: string) =>
    name.startsWith('oak_') ||
    name.startsWith('wild_oat') ||
    name.startsWith('grass_') ||
    name.startsWith('coyote_brush') ||
    name.startsWith('shrub_') ||
    name === 'wildflower_patch';
  const byType = new Map<string, ParsedInstance[]>();
  for (const inst of instances) {
    const name = assetTypes[inst.typeId];
    if (!name) continue;
    if (name.startsWith('oak_')) {
      colliders.addCircle(inst.east, -inst.north, 0.58 * inst.scale);
      continue;
    }
    if (isProceduralFlora(name)) continue;
    let list = byType.get(name);
    if (!list) {
      list = [];
      byType.set(name, list);
    }
    list.push(inst);
  }

  const neededNames = Array.from(byType.keys());
  const loadedEntries = await Promise.all(
    neededNames.map(async (name) => {
      try {
        const scene = await loadSharedModel(`common/models/${name}.glb`);
        return [name, scene] as const;
      } catch (err) {
        console.warn(`[SharedAssets] Failed loading ${name}.glb`, err);
        return [name, null] as const;
      }
    })
  );
  const fenceTemplate = loadedEntries.find(([n]) => n === 'prop_ranch_fence')?.[1] ?? null;

  const dummy = new THREE.Object3D();
  const colorTmp = new THREE.Color();

  // Season-driven oat grass tint: golden straw in summer/fall -> fresh California green in winter/spring!
  const grassSummerCol = new THREE.Color(0xd2bc78);
  const grassWinterCol = new THREE.Color(0x6e9c4a);
  const grassSeasonCol = grassSummerCol.clone().lerp(grassWinterCol, season.greenness);

  for (const [name, template] of loadedEntries) {
    if (!template) continue;
    const list = byType.get(name)!;
    const isHero = name.startsWith('landmark_');
    const isGrass = name.startsWith('wild_oat') || name === 'wildflower_patch';
    const isOak = name.startsWith('oak_');
    const isBoulder = name.startsWith('boulder_');
    const isFence = name === 'prop_ranch_fence';

    if (isHero) {
      for (const inst of list) {
        const clone = template.clone(true);
        // Canonical (east, north, z) -> Three.js (east, z, -north)
        clone.position.set(inst.east, inst.z, -inst.north);
        clone.rotation.y = -inst.yawRad;
        clone.scale.setScalar(inst.scale);
        clone.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.castShadow = true;
            o.receiveShadow = true;
            if (name === 'landmark_stanford_dish') {
              if (o.name === 'Reflector') {
                o.geometry = o.geometry.clone();
                o.geometry.computeVertexNormals();
                // Transparent analytical polar filigree renders cleanly over sky/gantry without shadow-map blockiness
                o.castShadow = false;
                o.receiveShadow = false;
              } else if (o.name === 'Receiver') {
                // Hide blobby GLB receiver cap in favor of our crisp rectangular white focal receiver housing
                o.visible = false;
                return;
              } else if (o.name === 'SteelDark') {
                // Remove narrow tapered dark GLB pedestal cone (r < 14m) while keeping 27.5m perimeter fence posts intact
                o.geometry = stripInnerRadiusTriangles(o.geometry, 14.0);
              }
            }
            if (Array.isArray(o.material)) {
              o.material = o.material.map((m) => {
                const cm = m.clone();
                if (cm instanceof THREE.MeshStandardMaterial) {
                  enhanceLandmarkMaterial(cm, name);
                  featherShadow(cm);
                }
                return cm;
              });
            } else if (o.material) {
              const cm = (o.material as THREE.Material).clone();
              if (cm instanceof THREE.MeshStandardMaterial) {
                enhanceLandmarkMaterial(cm, name);
                featherShadow(cm);
              }
              o.material = cm;
            }
          }
        });
        group.add(clone);

        // Register solid physical collisions & diegetic interactables!
        if (name === 'landmark_stanford_dish') {
          // 0. Cleared gravel/concrete circular summit terrace pad (r=26m, 0.35m top lip + deeply embedded earthen retaining skirt)
          const padParts: THREE.BufferGeometry[] = [];
          const padDeck = new THREE.CylinderGeometry(26.0, 26.4, 0.35, 40);
          padDeck.translate(0, -0.05, 0);
          padParts.push(padDeck);
          const padApron = new THREE.CylinderGeometry(26.3, 29.2, 4.2, 40);
          padApron.translate(0, -2.32, 0);
          padParts.push(padApron);
          const padTex = makeSignTexture('dish-summit-pad-gravel-256', 256, 256, (ctx) => {
            ctx.fillStyle = '#b9b2a1';
            ctx.fillRect(0, 0, 256, 256);
            let ps = 0x77c1d3;
            const pr = () => {
              ps = (Math.imul(ps, 1664525) + 1013904223) >>> 0;
              return ps / 4294967296;
            };
            for (let i = 0; i < 1800; i++) {
              ctx.fillStyle = pr() > 0.5 ? 'rgba(92,84,70,0.22)' : 'rgba(232,226,214,0.20)';
              ctx.fillRect(pr() * 256, pr() * 256, 2 + pr() * 3, 2 + pr() * 3);
            }
          });
          if (padTex) {
            padTex.wrapS = padTex.wrapT = THREE.RepeatWrapping;
            padTex.repeat.set(6, 6);
          }
          const padMat = new THREE.MeshStandardMaterial({
            color: 0xbcb5a4,
            map: padTex ?? undefined,
            roughness: 0.94,
            metalness: 0.02,
          });
          featherShadow(padMat);
          const padMesh = new THREE.Mesh(mergeSimpleGeometries(padParts), padMat);
          padMesh.name = 'DishSummitTerracePad';
          padMesh.castShadow = false;
          padMesh.receiveShadow = true;
          clone.add(padMesh);

          // 1. Wide twin-tower rectangular powder-blue open-truss steel gantry + horizontal cross-walkway (1 merged draw call)
          // Aligned perpendicular to camera sightlines (along dish azimuth axis u, depth axis v) matching real 02_stanford_dish_46m.jpg
          const blueParts: THREE.BufferGeometry[] = [];
          const uAx = new THREE.Vector3(0.525, 0, 0.851).normalize();
          const vAx = new THREE.Vector3(-0.851, 0, 0.525).normalize();
          const uvPt = (u: number, y: number, v: number) =>
            new THREE.Vector3(uAx.x * u + vAx.x * v, y, uAx.z * u + vAx.z * v);

          const addBracedBoxBay = (
            u0: number,
            u1: number,
            v0: number,
            v1: number,
            y0: number,
            y1: number,
            colR: number,
            braceR: number,
            addBottom = false
          ) => {
            const b = [uvPt(u0, y0, v0), uvPt(u1, y0, v0), uvPt(u1, y0, v1), uvPt(u0, y0, v1)];
            const t = [uvPt(u0, y1, v0), uvPt(u1, y1, v0), uvPt(u1, y1, v1), uvPt(u0, y1, v1)];
            for (let c = 0; c < 4; c++) {
              const cn = (c + 1) & 3;
              blueParts.push(makeStrutGeometry(b[c], t[c], colR, 6));
              blueParts.push(makeStrutGeometry(t[c], t[cn], braceR * 1.15, 5));
              if (addBottom) blueParts.push(makeStrutGeometry(b[c], b[cn], braceR * 1.15, 5));
              blueParts.push(makeStrutGeometry(b[c], t[cn], braceR, 5));
              blueParts.push(makeStrutGeometry(b[cn], t[c], braceR, 5));
            }
          };

          // Two parallel braced rectangular steel towers (left tower u=-10.2..-5.4, right tower u=+5.4..+10.2)
          const towerTiers = [-1.4, 3.2, 7.2, 10.8, 14.2];
          for (const side of [-1, 1]) {
            const uMin = side < 0 ? -10.2 : 5.4;
            const uMax = side < 0 ? -5.4 : 10.2;
            for (let ti = 0; ti < towerTiers.length - 1; ti++) {
              addBracedBoxBay(uMin, uMax, -2.8, 2.8, towerTiers[ti], towerTiers[ti + 1], 0.22, 0.125, ti === 0);
            }
            // Subtle outer knee diagonal stabilizing legs at the base of each rectangular tower
            const outerU = side < 0 ? -12.6 : 12.6;
            const innerU = side < 0 ? -10.2 : 10.2;
            for (const vz of [-2.8, 2.8]) {
              blueParts.push(makeStrutGeometry(uvPt(outerU, -1.4, vz), uvPt(innerU, 7.2, vz), 0.20, 6));
              blueParts.push(makeStrutGeometry(uvPt(outerU, -1.4, vz), uvPt(innerU, 3.2, vz), 0.13, 5));
            }
            blueParts.push(makeStrutGeometry(uvPt(outerU, -1.4, -2.8), uvPt(outerU, -1.4, 2.8), 0.14, 5));
          }

          // Wide horizontal overhead cross-walkway bridge truss connecting the twin towers (y=9.8..13.4)
          for (let bi = 0; bi < 3; bi++) {
            const bu0 = -5.4 + (bi * 10.8) / 3;
            const bu1 = -5.4 + ((bi + 1) * 10.8) / 3;
            addBracedBoxBay(bu0, bu1, -2.4, 2.4, 9.8, 13.4, 0.18, 0.115, true);
          }
          // Upper central azimuth/elevation bearing cradle linking cross-bridge to reflector pivot hub (0, 17.8, 0)
          addBracedBoxBay(-3.2, 3.2, -2.2, 2.2, 13.4, 17.0, 0.19, 0.12, false);
          for (const su of [-5.4, 5.4]) {
            for (const sv of [-2.4, 2.4]) {
              blueParts.push(makeStrutGeometry(uvPt(su, 14.2, sv), uvPt(su * 0.55, 17.4, sv * 0.8), 0.18, 6));
            }
          }

          const gantryMat = new THREE.MeshStandardMaterial({
            color: 0x86b4d8,
            roughness: 0.48,
            metalness: 0.36,
          });
          featherShadow(gantryMat);
          const gantryMesh = new THREE.Mesh(mergeSimpleGeometries(blueParts), gantryMat);
          gantryMesh.name = 'DishGantryPowderBlue';
          gantryMesh.castShadow = true;
          gantryMesh.receiveShadow = true;
          clone.add(gantryMesh);

          // 1b. Weathered white base control building nestled visibly between the twin powder-blue gantry legs
          const shedParts: THREE.BufferGeometry[] = [];
          const shedRotY = Math.atan2(uAx.z, uAx.x);
          const shedMain = new THREE.BoxGeometry(10.6, 4.2, 5.0);
          shedMain.translate(0, 1.3, 0);
          shedMain.rotateY(-shedRotY);
          shedParts.push(shedMain);
          const shedRoof = new THREE.BoxGeometry(11.1, 0.32, 5.45);
          shedRoof.translate(0, 3.52, 0);
          shedRoof.rotateY(-shedRotY);
          shedParts.push(shedRoof);
          const shedMat = new THREE.MeshStandardMaterial({
            color: 0xe6e9e4,
            roughness: 0.86,
            metalness: 0.04,
          });
          featherShadow(shedMat);
          const shedMesh = new THREE.Mesh(mergeSimpleGeometries(shedParts), shedMat);
          shedMesh.name = 'DishBaseControlShed';
          shedMesh.castShadow = true;
          shedMesh.receiveShadow = true;
          clone.add(shedMesh);

          // 2. Crisp white cross-walkway handrails + 3 prominent bright white tubular tripod legs (r=0.28, #f4f6f8) + clean rectangular receiver box
          const whiteParts: THREE.BufferGeometry[] = [];
          const focalPos = new THREE.Vector3(5.55, 31.5, 9.0);
          // 3 exact verified anchor points on the parabolic Reflector surface
          const tripodAnchors = [
            new THREE.Vector3(-8.3, 16.12, 14.09),
            new THREE.Vector3(16.3, 16.12, -1.28),
            new THREE.Vector3(-5.64, 30.33, -9.02),
          ];
          for (const anchorPt of tripodAnchors) {
            whiteParts.push(makeStrutGeometry(anchorPt, focalPos, 0.28, 10));
          }
          // Clean rectangular white focal receiver housing (2.3 x 1.9 x 2.5 m) aligned to the dish optical axis
          const dishAxis = new THREE.Vector3(0.321, 0.792, 0.52).normalize();
          const boxQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dishAxis);
          const focalBox = new THREE.BoxGeometry(2.3, 1.9, 2.5);
          focalBox.applyMatrix4(new THREE.Matrix4().compose(focalPos, boxQuat, new THREE.Vector3(1, 1, 1)));
          whiteParts.push(focalBox);

          // White safety handrails along the twin-tower overhead horizontal cross-walkway (y=13.4..14.55)
          for (const sv of [-2.45, 2.45]) {
            for (const railH of [0.56, 1.10]) {
              whiteParts.push(
                makeStrutGeometry(uvPt(-10.1, 13.4 + railH, sv), uvPt(10.1, 13.4 + railH, sv), 0.055, 5)
              );
            }
            for (let pu = -10; pu <= 10; pu += 2.5) {
              whiteParts.push(
                makeStrutGeometry(uvPt(pu, 13.4, sv), uvPt(pu, 14.55, sv), 0.048, 4)
              );
            }
          }
          const whiteDishMat = new THREE.MeshStandardMaterial({
            color: 0xf4f6f8,
            roughness: 0.42,
            metalness: 0.22,
          });
          featherShadow(whiteDishMat);
          const whiteDishMesh = new THREE.Mesh(mergeSimpleGeometries(whiteParts), whiteDishMat);
          whiteDishMesh.name = 'DishWhiteTripodAndCatwalk';
          whiteDishMesh.castShadow = true;
          whiteDishMesh.receiveShadow = true;
          clone.add(whiteDishMesh);

          // 3. Iconic ~38 m slender galvanized steel lattice radio tower standing beside the Dish compound (grounded on LiDAR terrain)
          const cosY = Math.cos(-inst.yawRad);
          const sinY = Math.sin(-inst.yawRad);
          const locX = -26;
          const locZ = -16;
          const towerX = inst.east + locX * cosY + locZ * sinY;
          const towerZ = -inst.north - locX * sinY + locZ * cosY;
          const towerY = sampleBundleTerrainHeight(bundle, towerX, towerZ);
          const radioTower = buildDishLatticeRadioTower();
          radioTower.position.set(towerX, towerY, towerZ);
          group.add(radioTower);
          colliders.addCircle(towerX, towerZ, 2.5);
          // Red aviation tip beacon atop the 38 m radio tower
          const towerBeacon = new THREE.Mesh(
            new THREE.SphereGeometry(0.24, 10, 10),
            new THREE.MeshBasicMaterial({ color: 0xff3b2f })
          );
          towerBeacon.name = 'DishTowerBeacon';
          towerBeacon.position.set(towerX, towerY + 38.15, towerZ);
          group.add(towerBeacon);
          beacons.push(towerBeacon);

          // 27.5m perimeter chain-link fence + SRI control hut collider around the 46m radio telescope!
          colliders.addCircle(inst.east, -inst.north, 27.5);
          colliders.addLocalBox(inst.east, -inst.north, -inst.yawRad, -16, 14, 6.2, 5.0);
          // Subtle blinking aviation beacon atop the Dish focal receiver housing
          const beacon = new THREE.Mesh(
            new THREE.SphereGeometry(0.22, 10, 10),
            new THREE.MeshBasicMaterial({ color: 0xff3b2f })
          );
          beacon.name = 'DishFocalBeacon';
          beacon.position.set(inst.east + 5.55, inst.z + 32.85, -inst.north + 9.0);
          group.add(beacon);
          beacons.push(beacon);
        } else if (name === 'landmark_kiosk') {
          colliders.addOrientedBox(inst.east, -inst.north, 1.45, 0.55, -inst.yawRad);
          // Wire Trail Bulletin forecast paper mesh for [E] Take Updated Forecast
          const paperMesh = new THREE.Mesh(
            new THREE.PlaneGeometry(0.32, 0.42),
            new THREE.MeshStandardMaterial({ color: 0xf0e8d4, roughness: 0.9, side: THREE.DoubleSide })
          );
          paperMesh.position.set(inst.east, inst.z + 1.55, -inst.north);
          paperMesh.rotation.y = -inst.yawRad;
          group.add(paperMesh);
          bulletins.push({
            id: `dish-kiosk-${Math.round(inst.east)}`,
            landmarkName: 'Foothills Orientation Kiosk',
            position: new THREE.Vector3(inst.east, inst.z + 1.55, -inst.north),
            paperStackMesh: paperMesh,
          });
        } else if (name === 'landmark_bench') {
          colliders.addOrientedBox(inst.east, -inst.north, 1.1, 0.35, -inst.yawRad);
          benches.push({
            id: `dish-bench-${Math.round(inst.east)}`,
            landmarkName: 'Trail Overlook Bench',
            seatPosition: new THREE.Vector3(inst.east, inst.z + 0.52, -inst.north),
            lookDirX: Math.sin(-inst.yawRad),
            lookDirZ: Math.cos(-inst.yawRad),
          });
        } else if (name === 'landmark_signpost') {
          colliders.addCircle(inst.east, -inst.north, 0.35);
        } else if (name === 'landmark_gate') {
          colliders.addLocalCircle(inst.east, -inst.north, -inst.yawRad, -2.6, 0, 0.35);
          colliders.addLocalCircle(inst.east, -inst.north, -inst.yawRad, 2.6, 0, 0.35);
          colliders.addLocalBox(inst.east, -inst.north, -inst.yawRad, -3.6, 0, 1.2, 0.25);
          colliders.addLocalBox(inst.east, -inst.north, -inst.yawRad, 3.6, 0, 1.2, 0.25);
          // Flanking weathered ranch wire fencing along both sides of the entry gate
          if (fenceTemplate) {
            const cosY = Math.cos(-inst.yawRad);
            const sinY = Math.sin(-inst.yawRad);
            for (const lx of [-7.8, -17.8, -27.8, 7.8, 17.8, 27.8]) {
              const fClone = fenceTemplate.clone(true);
              const fx = inst.east + lx * cosY;
              const fz = -inst.north - lx * sinY;
              fClone.position.set(fx, inst.z - 0.15, fz);
              fClone.rotation.y = -inst.yawRad;
              fClone.traverse((o) => {
                if (o instanceof THREE.Mesh) {
                  o.receiveShadow = true;
                  if (o.material instanceof THREE.MeshStandardMaterial) {
                    const fm = o.material.clone();
                    featherShadow(fm);
                    o.material = fm;
                  }
                }
              });
              group.add(fClone);
              colliders.addOrientedBox(fx, fz, 5.0, 0.25, -inst.yawRad);
            }
          }
        }
      }
      continue;
    }

    // Collect all submeshes inside this GLB template and spawn one GPU InstancedMesh per submesh!
    template.updateMatrixWorld(true);
    const subMeshes: { geo: THREE.BufferGeometry; mat: THREE.Material; localMat: THREE.Matrix4 }[] = [];
    template.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) {
        const clonedMat = Array.isArray(obj.material)
          ? obj.material[0].clone()
          : (obj.material as THREE.Material).clone();
        if (clonedMat instanceof THREE.MeshStandardMaterial) {
          if (isBoulder && !clonedMat.map) {
            if (!obj.geometry.hasAttribute('normal')) obj.geometry.computeVertexNormals();
            applyRockSurface(clonedMat);
          }
          if (isGrass || name.includes('Leaf') || clonedMat.alphaTest > 0 || clonedMat.transparent) {
            clonedMat.alphaTest = Math.max(clonedMat.alphaTest || 0.35, 0.35);
            clonedMat.transparent = false;
            clonedMat.side = THREE.DoubleSide;
          }
          if (name.startsWith('wild_oat')) {
            clonedMat.color.copy(grassSeasonCol);
          }
          // GPU Vertex-Shader Wind Sway for leaves, shrubs & wild oats!
          if (isGrass || (isOak && clonedMat.name.toLowerCase().includes('leaf')) || name.startsWith('coyote_')) {
            const swayAmp = isGrass ? 0.14 : 0.08;
            clonedMat.onBeforeCompile = (shader) => {
              shader.uniforms.uTime = windUniforms.uTime;
              shader.uniforms.uWind = windUniforms.uWind;
              shader.vertexShader =
                `uniform float uTime;\nuniform float uWind;\n` + shader.vertexShader;
              shader.vertexShader = shader.vertexShader.replace(
                '#include <begin_vertex>',
                `
                #include <begin_vertex>
                float hWeight = clamp(position.y * 0.45, 0.0, 1.5);
                vec4 instW = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
                float phase = uTime * 1.9 + instW.x * 0.17 + instW.z * 0.13;
                transformed.x += sin(phase) * ${swayAmp.toFixed(3)} * uWind * hWeight;
                transformed.z += cos(phase * 0.83) * ${(swayAmp * 0.7).toFixed(3)} * uWind * hWeight;
                `
              );
            };
          }
          if (isBoulder || isFence) {
            featherShadow(clonedMat);
          }
        }
        subMeshes.push({ geo: obj.geometry, mat: clonedMat, localMat: obj.matrixWorld.clone() });
      }
    });

    const staticScan = isBoulder || name.startsWith('shrub_cc0_');
    const batches = staticScan ? staticCells(list) : [list];
    for (const batch of batches) {
      for (const sub of subMeshes) {
        const imesh = new THREE.InstancedMesh(sub.geo, sub.mat, batch.length);
        imesh.castShadow = !isGrass && !isFence;
        imesh.receiveShadow = !isGrass;
        imesh.frustumCulled = staticScan;

        const tmpMat = new THREE.Matrix4();
        for (let i = 0; i < batch.length; i++) {
          const inst = batch[i];
          dummy.position.set(inst.east, inst.z - (isBoulder ? 0.38 * inst.scale : 0), -inst.north);
          dummy.rotation.set(0, -inst.yawRad, 0);
          dummy.scale.setScalar(inst.scale);
          dummy.updateMatrix();
          tmpMat.multiplyMatrices(dummy.matrix, sub.localMat);
          imesh.setMatrixAt(i, tmpMat);

          // Subtle organic per-instance color variation so groves never look identical!
          if (isOak || isGrass || name.startsWith('coyote_')) {
            const jitter = 0.88 + ((i * 73) % 25) * 0.01;
            colorTmp.setRGB(jitter, jitter * (0.98 + ((i * 31) % 7) * 0.006), jitter * 0.96);
            imesh.setColorAt(i, colorTmp);
          }
        }
        imesh.instanceMatrix.needsUpdate = true;
        if (imesh.instanceColor) imesh.instanceColor.needsUpdate = true;
        group.add(imesh);

        if (isGrass) {
          scalableGrassMeshes.push({ mesh: imesh, fullCount: batch.length });
        }
      }
    }

    // Physical collisions for boulders and outer 2km ranch fences!
    if (isBoulder) {
      for (const inst of list) {
        colliders.addCircle(inst.east, -inst.north, 0.95 * inst.scale);
      }
    } else if (isFence) {
      for (const inst of list) {
        colliders.addOrientedBox(inst.east, -inst.north, 5.0, 0.25, -inst.yawRad);
      }
    }
  }

  const applyQuality = (q: GraphicsQuality) => {
    const mult = qualityGrassMultiplier(q);
    for (const entry of scalableGrassMeshes) {
      entry.mesh.count = Math.max(1, Math.min(entry.fullCount, Math.floor(entry.fullCount * mult)));
    }
  };
  applyQuality(quality);

  const proceduralOwnedGeoNames = new Set([
    'RealOSM_BayAreaBuildings',
    'RealBayArea_DiabloRangeRing',
    'PaloAltoUrbanTreeCanopy',
    'DishSummitTerracePad',
    'DishGantryPowderBlue',
    'DishBaseControlShed',
    'DishWhiteTripodAndCatwalk',
    'HooverArchDetail',
    'DishTowerBeacon',
    'DishFocalBeacon',
  ]);

  return {
    group,
    bulletins,
    benches,
    beacons,
    setQuality: applyQuality,
    update(elapsedSeconds: number, windMph: number) {
      windUniforms.uTime.value = elapsedSeconds;
      windUniforms.uWind.value = THREE.MathUtils.clamp(windMph / 8, 0.45, 2.8);
      if (bayWaterNormal) {
        bayWaterNormal.offset.set(elapsedSeconds * 0.004, elapsedSeconds * 0.0025);
      }
    },
    dispose() {
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
          if (obj instanceof THREE.InstancedMesh) obj.dispose();
          if (
            proceduralOwnedGeoNames.has(obj.name) ||
            obj.parent?.name === 'StanfordDishLatticeRadioTower' ||
            obj.parent?.name === 'HooverTowerArchitecturalCap'
          ) {
            obj.geometry.dispose();
          }
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material?.dispose();
        }
      });
    },
  };
}
