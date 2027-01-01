import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GraphicsQuality } from '../types';
import { CollisionWorld } from './colliders';
import { InteractableBench, InteractableBulletin } from './landmarks';
import { getLiveBayAreaSeason } from '../weather/season';
import { featherShadow } from './vision';
import { materialLibrary } from './materialLibrary';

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
      fetch(assetUrl('dish/dish_manifest.json')),
      fetch(assetUrl('dish/height_513.bin')),
      fetch(assetUrl('dish/dish_instances.bin')),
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
 * Procedurally extrudes 14,000 REAL OpenStreetMap Bay Area buildings from compact bay_buildings.bin (218 KB)
 * into a single ultra-fast merged BufferGeometry mesh with Stanford terracotta roofs, Palo Alto gables,
 * and crisp architectural window-band UVs — legible clearly when zoomed in with Binoculars!
 */
export async function buildProceduralRealBayBuildings(): Promise<THREE.Mesh> {
  const res = await fetch(assetUrl('common/vista/bay_buildings.bin'));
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

    const hw = w * 0.5;
    const hd = d * 0.5;
    const ca = Math.cos(yaw);
    const sa = Math.sin(yaw);

    // Deterministic muted Bay Area palette tinting (sandstone, stucco, slate, desaturated terracotta)
    const hsh = Math.abs(Math.sin(e * 12.9898 + n * 78.233 + style * 37.719) * 43758.5453) % 1;
    const tone = 0.72 + hsh * 0.34;
    const wr = tone * (style === 1 ? 0.94 : style === 2 ? 0.85 : 0.98);
    const wg = tone * (style === 1 ? 0.92 : style === 2 ? 0.88 : 0.94);
    const wb = tone * (style === 1 ? 0.88 : style === 2 ? 0.93 : 0.86);
    const rr = tone * (roof === 1 ? 0.86 : 0.76);
    const rg = tone * (roof === 1 ? 0.72 : 0.75);
    const rb = tone * (roof === 1 ? 0.65 : 0.73);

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
  return mesh;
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

// The boulder scans contain positions and indices only. Project the same
// Franciscan rock samples as the terrain with continuous scale across instances.
function applyRockSurface(material: THREE.MeshStandardMaterial) {
  const albedo = getSharedTexture('common/textures/T_FranciscanRock_Albedo.webp', true, 8);
  material.roughness = 0.93;
  material.metalness = 0;
  material.flatShading = false;
  material.onBeforeCompile = shader => {
    shader.uniforms.uRockColor = { value: albedo };
    const varyings = 'varying vec3 vRockPos; varying vec3 vRockNormal;\n';
    shader.vertexShader = varyings + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vRockPos = (instanceMatrix * vec4(position, 1.0)).xyz;
      vRockNormal = normalize(mat3(instanceMatrix) * normal);
    `);
    shader.fragmentShader = varyings + 'uniform sampler2D uRockColor;\n' +
      shader.fragmentShader.replace('#include <map_fragment>', `
        vec3 weights = pow(abs(normalize(vRockNormal)), vec3(4.0));
        weights /= max(0.0001, dot(weights, vec3(1.0)));
        vec3 p = vRockPos * 0.14;
        diffuseColor.rgb = texture2D(uRockColor, p.yz).rgb * weights.x
                         + texture2D(uRockColor, p.xz).rgb * weights.y
                         + texture2D(uRockColor, p.xy).rgb * weights.z;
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
      ctx.fillStyle = '#cbd0d4';
      ctx.fillRect(0, 0, 512, 512);
      const cx = 256, cy = 256;
      for (let r = 32; r <= 256; r += 32) {
        ctx.strokeStyle = 'rgba(72,78,84,0.34)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      }
      for (let i = 0; i < 32; i++) {
        const a = (i * Math.PI * 2) / 32;
        ctx.strokeStyle = 'rgba(65,70,76,0.28)';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * 28, cy + Math.sin(a) * 28);
        ctx.lineTo(cx + Math.cos(a) * 256, cy + Math.sin(a) * 256); ctx.stroke();
      }
      for (let i = 0; i < 900; i++) {
        ctx.fillStyle = i % 3 ? 'rgba(92,90,82,0.06)' : 'rgba(245,248,250,0.08)';
        ctx.fillRect((i * 97) % 512, (i * 151) % 512, 5, 4);
      }
    });
    if (tex) mat.map = tex;
    mat.color.setHex(0xe2e6e9);
    mat.roughness = 0.52;
    mat.metalness = 0.38;
  } else if (m === 'TimberDark' || m === 'Redwood') {
    const pbr = materialLibrary.getCedarWood();
    mat.map = pbr.map;
    mat.normalMap = pbr.normalMap;
    mat.roughnessMap = pbr.roughnessMap;
    mat.color.setHex(m === 'TimberDark' ? 0xd2beaa : 0xe8d4be);
    mat.roughness = 0.88;
  } else if (m === 'ShingleRoof') {
    const pbr = materialLibrary.getShingleRoof();
    mat.map = pbr.map;
    mat.normalMap = pbr.normalMap;
    mat.roughnessMap = pbr.roughnessMap;
    mat.color.setHex(0xc8c2b8);
    mat.roughness = 0.92;
  } else if (m === 'GateSteel' || m === 'SteelDark' || m === 'SteelLight' || m === 'HutRoof') {
    const pbr = materialLibrary.getCorrugatedMetal();
    mat.normalMap = pbr.normalMap;
    mat.roughnessMap = pbr.roughnessMap;
    mat.roughness = m === 'SteelLight' ? 0.44 : 0.58;
    mat.metalness = 0.62;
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
 * Binocular-grade 40km real 3D Distant Vista (USGS DEM + SF Bay + 14,000 real OSM buildings + Hoover Tower/Bridges).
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

  // 1. Load Distant Vista in parallel (40km real USGS DEM + SF Bay + 14,000 real OSM buildings + Hoover Tower/Stadium/Bridges!)
  const vistaGroup = new THREE.Group();
  vistaGroup.name = 'RealBayAreaDistantVista';
  group.add(vistaGroup);

  const [backdropScene, heroScene, buildingsMesh] = await Promise.all([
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
          m.roughness = 0.24;
          m.metalness = 0.12;
          m.color.setHex(0x22445a);
          bayWaterNormal = wNrm;
        }
      }
    }
  });
  const heroClone = heroScene.clone(true);
  heroClone.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.frustumCulled = false;
    }
  });
  vistaGroup.add(backdropClone, heroClone, buildingsMesh);

  // 2. Group instances by asset type and load all required shared GLB models in parallel!
  //    Hybrid flora hand-off: procedural 4-LOD oaks, brush, and 3-species meadow replace GLB
  //    flora visually, while oak trunk colliders remain registered from the Dish manifest.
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
          // 27.5m perimeter chain-link fence around the 46m radio telescope!
          colliders.addCircle(inst.east, -inst.north, 27.5);
          // Add blinking aviation beacon on top of tripod feed horn
          const beacon = new THREE.Mesh(
            new THREE.SphereGeometry(0.42, 10, 10),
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
          dummy.position.set(inst.east, inst.z, -inst.north);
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
