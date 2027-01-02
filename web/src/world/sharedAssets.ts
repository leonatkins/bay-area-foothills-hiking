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
    if (anchors.length < 1800 && i % 3 === 0 && e > 400 && e < 4800 && n > 400 && n < 4800) {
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
 * 3D Bay Area mountain ring (17.2 km .. 46 km) providing authentic East Bay / Diablo Range
 * and Santa Cruz Mountain ridge silhouettes (Mission Peak, Mt. Allison, Monument Peak,
 * Sunol Ridge, Hayward/Garin Hills, Mt. Diablo, Mt. Hamilton) instead of a flat horizon line.
 */
function buildEastBayDiabloRange(midElevM: number): THREE.Mesh {
  const segAz = 240;
  const segR = 18;
  const rInner = 17200;
  const rOuter = 46000;
  const peaks: [number, number, number, number, number][] = [
    // [eastM, northM, peakElevM, sigmaEastM, sigmaNorthM]
    [26500, 11500, 767, 2900, 3400],  // Mission Peak
    [27500, 10000, 812, 2600, 3000],  // Mt. Allison
    [28200, 7800, 791, 3100, 3100],   // Monument Peak
    [25500, 18000, 560, 3800, 3800],  // Sunol Ridge
    [18800, 28000, 520, 3800, 4200],  // Pleasanton Ridge
    [19500, 25000, 440, 4200, 4600],  // Garin / Hayward Hills
    [15200, 31500, 480, 4400, 4800],  // San Leandro / Oakland Hills
    [11800, 35500, 420, 4500, 4500],  // East Bay Crest NNE
    [23500, 43500, 1173, 5200, 5200], // Mt. Diablo
    [39000, -9000, 1150, 6800, 6200], // Mt. Hamilton
    [-19500, 4000, 780, 5200, 9500],  // Santa Cruz Mtns (Kings Mtn / Skyline)
    [-16000, -14000, 940, 5500, 8500], // Black Mtn / Loma Prieta ridge
    [-18000, 21000, 640, 4800, 6800], // Montara / Peninsula Crest
  ];
  const verts = new Float32Array((segR + 1) * (segAz + 1) * 3);
  const cols = new Float32Array((segR + 1) * (segAz + 1) * 3);
  const indices: number[] = [];

  for (let ir = 0; ir <= segR; ir++) {
    const tr = ir / segR;
    const rad = rInner + (rOuter - rInner) * Math.pow(tr, 1.15);
    const edgeFade = THREE.MathUtils.smoothstep(tr, 0.0, 0.22);
    for (let ia = 0; ia <= segAz; ia++) {
      const a = (ia / segAz) * Math.PI * 2;
      const e = Math.cos(a) * rad;
      const n = Math.sin(a) * rad;
      let elev = 12 * edgeFade;
      let canyon = 0;
      if (e > 6000 || e < -10000) {
        let peakMax = 0;
        for (const [pe, pn, ph, se, sn] of peaks) {
          const de = (e - pe) / se;
          const dn = (n - pn) / sn;
          const v = ph * Math.exp(-0.5 * (de * de + dn * dn));
          if (v > peakMax) peakMax = v;
        }
        const r1 = 1.0 - Math.abs(Math.sin(e * 0.00034 + n * 0.00022 + 0.7));
        const r2 = 1.0 - Math.abs(Math.sin(e * 0.00079 - n * 0.00061 + 1.4));
        const r3 = 1.0 - Math.abs(Math.sin(a * 23.0 + rad * 0.00021));
        const ridge = (r1 * r1 * 0.55 + r2 * r2 * 0.30 + r3 * 0.15);
        const swell = 0.5 + 0.5 * Math.sin(a * 9.0 + 0.8) * Math.cos(a * 17.0 - 0.5);
        canyon = 1.0 - r2;
        const undulBase = e > 11000 ? (115 + 145 * swell) * THREE.MathUtils.smoothstep(e, 11000, 22500) : 0;
        elev = Math.max(peakMax * (0.76 + 0.34 * ridge), undulBase + 135 * ridge) * edgeFade;
      }
      elev = Math.max(0.2, elev);
      const y = elev - midElevM;
      const idx = ir * (segAz + 1) + ia;
      verts[idx * 3] = e;
      verts[idx * 3 + 1] = y;
      verts[idx * 3 + 2] = -n;

      const hFrac = THREE.MathUtils.clamp(elev / 950, 0, 1);
      const shade = 0.78 + 0.28 * (1.0 - canyon);
      // Deep olive-blue-slate so distant East Bay ridges preserve relief through aerial haze
      cols[idx * 3] = THREE.MathUtils.lerp(0.11, 0.19, hFrac) * shade * (e < 0 ? 0.78 : 1.0);
      cols[idx * 3 + 1] = THREE.MathUtils.lerp(0.14, 0.22, hFrac) * shade * (e < 0 ? 0.90 : 1.0);
      cols[idx * 3 + 2] = THREE.MathUtils.lerp(0.12, 0.26, hFrac) * shade;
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
    roughness: 0.97,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'RealBayArea_DiabloRangeRing';
  mesh.frustumCulled = false;
  return mesh;
}

/** Single-draw-call InstancedMesh of ~1800 true-scale oak/redwood/eucalyptus crowns anchored to Palo Alto building elevations. */
function buildPaloAltoUrbanCanopy(anchors: { e: number; n: number; y: number }[]): THREE.InstancedMesh {
  const count = Math.max(1, anchors.length);
  const lobes: [number, number, number, number, number, number][] = [
    [0, 0.12, 0, 0.72, 0.56, 0.68],
    [0.42, -0.05, 0.24, 0.56, 0.44, 0.52],
    [-0.38, -0.02, -0.22, 0.58, 0.48, 0.54],
  ];
  const posArr: number[] = [];
  const nrmArr: number[] = [];
  for (const [ox, oy, oz, sx, sy, sz] of lobes) {
    const g = new THREE.IcosahedronGeometry(0.65, 1);
    const p = g.attributes.position;
    const n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      posArr.push(p.getX(i) * sx + ox, p.getY(i) * sy + oy, p.getZ(i) * sz + oz);
      nrmArr.push(n.getX(i), n.getY(i), n.getZ(i));
    }
    g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrmArr, 3));
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0.0,
  });
  const imesh = new THREE.InstancedMesh(geo, mat, count);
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
  for (const a of anchors) {
    const ang = rnd() * Math.PI * 2;
    const dist = 10 + rnd() * 18;
    const e = a.e + Math.cos(ang) * dist;
    const n = a.n + Math.sin(ang) * dist;
    if (Math.hypot(e - 1112, n - 2109) < 28) continue;
    const r = 8 + rnd() * 8;
    const h = 10 + rnd() * 10;
    dummy.position.set(e, a.y + h * 0.42, -n);
    dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
    dummy.scale.set(r, h, r * (0.85 + rnd() * 0.3));
    dummy.updateMatrix();
    imesh.setMatrixAt(placed, dummy.matrix);
    col.setRGB(0.03 + rnd() * 0.05, 0.08 + rnd() * 0.07, 0.03 + rnd() * 0.03);
    imesh.setColorAt(placed, col);
    placed++;
  }
  imesh.count = placed;
  imesh.instanceMatrix.needsUpdate = true;
  if (imesh.instanceColor) imesh.instanceColor.needsUpdate = true;
  return imesh;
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

// Project Franciscan rock albedo & view-space normal across boulder scans with subtle upward-facing lichen.
function applyRockSurface(material: THREE.MeshStandardMaterial) {
  const albedo = getSharedTexture('common/textures/T_FranciscanRock_Albedo.webp', true, 8);
  const normalTex = getSharedTexture('common/textures/T_FranciscanRock_Normal.webp', false, 8);
  material.roughness = 0.94;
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
        vec3 p = vRockPos * 0.14;
        vec3 rock = texture2D(uRockColor, p.yz).rgb * weights.x
                  + texture2D(uRockColor, p.xz).rgb * weights.y
                  + texture2D(uRockColor, p.xy).rgb * weights.z;
        rock *= vec3(1.14, 1.10, 1.02);
        float lichen = smoothstep(0.55, 0.85, vRockNormal.y);
        diffuseColor.rgb = mix(rock, vec3(0.36, 0.40, 0.28), lichen * 0.34);
      `).replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        vec3 na = abs(normalize(vRockNormal));
        vec3 nw = na * na; nw *= nw;
        nw /= max(0.0001, dot(nw, vec3(1.0)));
        vec3 np = vRockPos * 0.14;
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
  if (typeof document === 'undefined') return null;
  const hit = landmarkTexCache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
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
    const tex = makeSignTexture('dish-aluminum', 512, 512, (ctx) => {
      ctx.fillStyle = '#e5e9ed';
      ctx.fillRect(0, 0, 512, 512);
      const cx = 256, cy = 256;
      for (let r = 28; r <= 256; r += 28) {
        ctx.strokeStyle = 'rgba(54,62,72,0.52)';
        ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      }
      for (let i = 0; i < 36; i++) {
        const a = (i * Math.PI * 2) / 36;
        ctx.strokeStyle = 'rgba(50,58,68,0.44)';
        ctx.lineWidth = 2.0;
        ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * 24, cy + Math.sin(a) * 24);
        ctx.lineTo(cx + Math.cos(a) * 256, cy + Math.sin(a) * 256); ctx.stroke();
      }
      for (let i = 0; i < 1200; i++) {
        ctx.fillStyle = i % 3 ? 'rgba(72,78,86,0.08)' : 'rgba(255,255,255,0.12)';
        ctx.fillRect((i * 97) % 512, (i * 151) % 512, 5, 4);
      }
    });
    if (tex) {
      mat.map = tex;
      mat.bumpMap = tex;
      mat.bumpScale = 0.14;
    }
    mat.color.setHex(0xeef1f4);
    mat.roughness = 0.44;
    mat.metalness = 0.22;
  } else if (landmarkName === 'landmark_stanford_dish' && m === 'StanfordCardinal') {
    // Real Stanford Dish feed-horn receiver cabin is weathered off-white/galvanized housing, not glossy toy red.
    mat.color.setHex(0xd6dbe0);
    mat.roughness = 0.50;
    mat.metalness = 0.30;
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
              float eastFade = smoothstep(17200.0, 20400.0, length(bwTmp.xz)) * step(6000.0, bwTmp.x);
              transformed.y -= eastFade * 95.0;
              vBackWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
            );
            shader.fragmentShader = `varying vec3 vBackWPos;\n` + shader.fragmentShader.replace(
              '#include <map_fragment>',
              `#include <map_fragment>
              float isValley = step(-99.5, vBackWPos.y) * step(vBackWPos.y, -55.0)
                * step(400.0, vBackWPos.x) * step(vBackWPos.x, 9800.0);
              diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.46, 0.58, 0.42), isValley * 0.65);`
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
  // Architectural Hoover Tower cap replacing the oversized sphere primitive
  const hooverCap = new THREE.Group();
  hooverCap.name = 'HooverTowerArchitecturalCap';
  hooverCap.position.set(1112.2, 1.7, -2109.2);
  const parapetMat = new THREE.MeshStandardMaterial({ color: 0xdccfb4, roughness: 0.88, metalness: 0.0 });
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
  hooverCap.add(parapet, dome, cupola, spire);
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
            if (name === 'landmark_stanford_dish' && o.name === 'Reflector') {
              o.geometry = o.geometry.clone();
              o.geometry.computeVertexNormals();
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
          // Physical tripod collar & sub-reflector shroud at local feedhorn coordinates
          const shroud = new THREE.Mesh(
            new THREE.CylinderGeometry(1.1, 1.55, 1.4, 12),
            new THREE.MeshStandardMaterial({ color: 0xd0d6dc, roughness: 0.52, metalness: 0.36 })
          );
          shroud.position.set(5.55, 31.5, 9.0);
          shroud.rotation.x = 0.45;
          clone.add(shroud);
          const collar = new THREE.Mesh(
            new THREE.TorusGeometry(1.9, 0.16, 8, 16),
            new THREE.MeshStandardMaterial({ color: 0x6b8aa2, roughness: 0.58, metalness: 0.42 })
          );
          collar.position.set(5.55, 30.8, 9.0);
          collar.rotation.x = Math.PI / 2 - 0.45;
          clone.add(collar);
          // 27.5m perimeter chain-link fence + SRI control hut collider around the 46m radio telescope!
          colliders.addCircle(inst.east, -inst.north, 27.5);
          colliders.addLocalBox(inst.east, -inst.north, -inst.yawRad, -16, 14, 6.2, 5.0);
          // Add subtle blinking aviation beacon on top of tripod feed horn
          const beacon = new THREE.Mesh(
            new THREE.SphereGeometry(0.22, 10, 10),
            new THREE.MeshBasicMaterial({ color: 0xff3b2f })
          );
          beacon.position.set(inst.east + 4.2, inst.z + 34.5, -inst.north - 7.5);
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
          dummy.position.set(inst.east, inst.z - (isBoulder ? 0.24 * inst.scale : 0), -inst.north);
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
          if (obj.name === 'RealOSM_BayAreaBuildings') obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material?.dispose();
        }
      });
    },
  };
}
