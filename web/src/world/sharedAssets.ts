import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GraphicsQuality } from '../types';
import { CollisionWorld } from './colliders';
import { InteractableBench, InteractableBulletin } from './landmarks';
import { getLiveBayAreaSeason } from '../weather/season';
import { featherShadow } from './vision';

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
export async function buildProceduralRealBayBuildings(
  buildingNightUniform: { value: number } = { value: 0 }
): Promise<THREE.Mesh> {
  const res = await fetch(assetUrl('common/vista/bay_buildings.bin'));
  const buf = await res.arrayBuffer();
  const dv = new DataView(buf);
  const count = dv.getUint32(4, true);

  // Upper bound: each building = 4 wall quads (16 verts, 8 tris) + pitched/flat roof (6 verts, 6 tris)
  const maxVerts = count * 22;
  const maxIdx = count * 42;
  const pos = new Float32Array(maxVerts * 3);
  const uvs = new Float32Array(maxVerts * 2);
  const cols = new Float32Array(maxVerts * 3);
  const idx = new Uint32Array(maxIdx);

  let vCur = 0;
  let iCur = 0;
  let curR = 1;
  let curG = 1;
  let curB = 1;

  const pushV = (x: number, y: number, z: number, u: number, v: number): number => {
    const id = vCur++;
    pos[id * 3] = x;
    pos[id * 3 + 1] = y;
    pos[id * 3 + 2] = z;
    uvs[id * 2] = u;
    uvs[id * 2 + 1] = v;
    cols[id * 3] = curR;
    cols[id * 3 + 1] = curG;
    cols[id * 3 + 2] = curB;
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

    // Deterministic per-building stucco/sandstone/warm-grey variation
    const hash = Math.sin(i * 12.9898 + e * 0.013 + n * 0.017) * 43758.5453;
    const frac = hash - Math.floor(hash);
    const warm = 0.84 + frac * 0.28;
    const cool = 0.88 + ((i * 29) % 19) * 0.012;
    curR = Math.min(1.12, warm);
    curG = Math.min(1.08, warm * 0.96 + (cool - 0.95) * 0.35);
    curB = Math.min(1.06, cool * (style === 2 ? 1.05 : 0.92));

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

    // 4 exterior wall quads
    for (let s = 0; s < 4; s++) {
      const s2 = (s + 1) & 3;
      const a = pushV(wx[s], baseY, wz[s], u0, vBot);
      const b = pushV(wx[s2], baseY, wz[s2], u1, vBot);
      const c = pushV(wx[s2], baseY + h, wz[s2], u1, vTop);
      const dd = pushV(wx[s], baseY + h, wz[s], u0, vTop);
      pushT(a, b, c);
      pushT(a, c, dd);
    }

    // Subtle roof tint shift (warmer terracotta / cooler slate)
    const roofTint = roof === 1 || roof === 2 ? 0.95 + (frac - 0.5) * 0.22 : 0.86 + frac * 0.18;
    curR = roofTint * (roof === 1 ? 1.08 : 0.96);
    curG = roofTint * (roof === 1 ? 0.92 : 0.97);
    curB = roofTint * (roof === 1 ? 0.86 : 1.0);

    const ru0 = style * 0.25 + 0.01;
    const ru1 = style * 0.25 + 0.24;
    const rv0 = 0.02;
    const rv1 = 0.48;

    const r0 = pushV(wx[0], baseY + h, wz[0], ru0, rv0);
    const r1 = pushV(wx[1], baseY + h, wz[1], ru1, rv0);
    const r2 = pushV(wx[2], baseY + h, wz[2], ru1, rv1);
    const r3 = pushV(wx[3], baseY + h, wz[3], ru0, rv1);

    if (roof === 1 || roof === 2) {
      const ridgeH = Math.min(4.2, Math.min(w, d) * 0.24);
      let pA: number;
      let pB: number;
      if (w >= d) {
        const ro = Math.max(0, hw - hd * 0.55);
        pA = pushV(e - ro * ca, baseY + h + ridgeH, -(n - ro * sa), ru0 + 0.06, 0.25);
        pB = pushV(e + ro * ca, baseY + h + ridgeH, -(n + ro * sa), ru1 - 0.06, 0.25);
        pushT(r0, r1, pB);
        pushT(r0, pB, pA);
        pushT(r2, r3, pA);
        pushT(r2, pA, pB);
        pushT(r1, r2, pB);
        pushT(r3, r0, pA);
      } else {
        const ro = Math.max(0, hd - hw * 0.55);
        pA = pushV(e + ro * sa, baseY + h + ridgeH, -(n - ro * ca), ru0 + 0.12, rv0 + 0.1);
        pB = pushV(e - ro * sa, baseY + h + ridgeH, -(n + ro * ca), ru0 + 0.12, rv1 - 0.1);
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
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs.subarray(0, vCur * 2), 2));
  geo.setAttribute('color', new THREE.BufferAttribute(cols.subarray(0, vCur * 3), 3));
  geo.setIndex(new THREE.BufferAttribute(idx.subarray(0, iCur), 1));
  geo.computeVertexNormals();

  const atlasTex = getSharedTexture('common/vista/building_atlas.webp', true, 8, false);
  const mat = new THREE.MeshStandardMaterial({
    map: atlasTex,
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  mat.customProgramCacheKey = () => 'bay-osm-buildings-night-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = buildingNightUniform;
    shader.vertexShader = `varying vec3 vBldgWPos;\n` + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      vBldgWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      `
    );
    shader.fragmentShader =
      `uniform float uNight;\nvarying vec3 vBldgWPos;\n` +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `
        #include <emissivemap_fragment>
        if (uNight > 0.04) {
          float isWall = step(0.49, vMapUv.y);
          vec2 winCell = floor(vec2(vBldgWPos.x + vBldgWPos.z, vBldgWPos.y) * vec2(0.14, 0.28));
          float wHash = fract(sin(dot(winCell, vec2(127.1, 311.7))) * 43758.5453);
          float lit = step(0.76, wHash) * isWall;
          vec3 winCol = mix(vec3(1.0, 0.78, 0.45), vec3(0.85, 0.92, 1.0), fract(wHash * 7.3));
          totalEmissiveRadiance += winCol * lit * uNight * 0.75;
        }
        `
      );
  };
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
  update(
    elapsedSeconds: number,
    windMph: number,
    isNightFactor?: number,
    sunDir?: THREE.Vector3,
    sunColor?: THREE.Color
  ): void;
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
      return 1.75;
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
  const buildingNightUniform = { value: 0 };
  const bayWaterSunDir = { value: new THREE.Vector3(-0.6, 0.3, -0.7).normalize() };
  const bayWaterSunColor = { value: new THREE.Color(0xfff1d6) };

  const season = getLiveBayAreaSeason();

  // 1. Load Distant Vista in parallel (40km real USGS DEM + SF Bay + 14,000 real OSM buildings + Hoover Tower/Stadium/Bridges!)
  const vistaGroup = new THREE.Group();
  vistaGroup.name = 'RealBayAreaDistantVista';
  group.add(vistaGroup);

  const [backdropScene, heroScene, buildingsMesh] = await Promise.all([
    loadSharedModel('common/vista/bay_backdrop.glb'),
    loadSharedModel('common/vista/bay_hero_landmarks.glb'),
    buildProceduralRealBayBuildings(buildingNightUniform),
  ]);
  const backdropClone = backdropScene.clone(true);
  backdropClone.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.frustumCulled = false;
      o.receiveShadow = false;
      o.castShadow = false;
      const meshName = o.name.toLowerCase();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const newMats = mats.map((orig) => {
        if (!orig) return orig;
        const m = orig.clone();
        m.side = THREE.DoubleSide;
        const mName = (m.name || '').toLowerCase();
        const isBlueWater =
          m instanceof THREE.MeshStandardMaterial &&
          m.color.b > m.color.r * 1.25 &&
          m.color.b > 0.14;
        if (
          m instanceof THREE.MeshStandardMaterial &&
          (meshName.includes('water') || meshName.includes('bay') || mName.includes('water') || mName.includes('bay') || isBlueWater)
        ) {
          m.roughness = 0.2;
          m.metalness = 0.25;
          m.customProgramCacheKey = () => 'sf-bay-water-anim-v1';
          m.onBeforeCompile = (shader) => {
            shader.uniforms.uTime = windUniforms.uTime;
            shader.uniforms.uNight = buildingNightUniform;
            shader.uniforms.uSunDir = bayWaterSunDir;
            shader.uniforms.uSunColor = bayWaterSunColor;
            shader.vertexShader =
              `varying vec3 vBayWPos;\n` +
              shader.vertexShader.replace(
                '#include <begin_vertex>',
                `
                #include <begin_vertex>
                vBayWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
                `
              );
            shader.fragmentShader =
              `
              uniform float uTime, uNight;
              uniform vec3 uSunDir, uSunColor;
              varying vec3 vBayWPos;
              ` +
              shader.fragmentShader.replace(
                '#include <dithering_fragment>',
                `
                vec3 V = normalize(cameraPosition - vBayWPos);
                vec2 wp = vBayWPos.xz * 0.018;
                float w1 = sin(wp.x * 2.1 + wp.y * 1.4 + uTime * 1.15);
                float w2 = cos(wp.x * -1.7 + wp.y * 2.9 - uTime * 0.85);
                float w3 = sin(wp.x * 4.3 + wp.y * 3.7 + uTime * 1.75);
                vec3 wNorm = normalize(vec3((w1 + w3 * 0.4) * 0.06, 1.0, (w2 + w3 * 0.35) * 0.06));
                float fresnel = pow(1.0 - max(0.0, dot(wNorm, V)), 4.0);
                vec3 H = normalize(normalize(uSunDir) + V);
                float glitter = pow(max(0.0, dot(wNorm, H)), 180.0) * (1.0 - uNight * 0.72);
                vec3 skyRefl = mix(vec3(0.46, 0.62, 0.82), vec3(0.04, 0.07, 0.14), uNight);
                gl_FragColor.rgb = mix(gl_FragColor.rgb, skyRefl, fresnel * 0.52);
                gl_FragColor.rgb += uSunColor * glitter * 1.35;
                #include <dithering_fragment>
                `
              );
          };
        }
        return m;
      });
      o.material = Array.isArray(o.material) ? newMats : newMats[0];
    }
  });
  const heroClone = heroScene.clone(true);
  heroClone.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.frustumCulled = false;
    }
  });

  // Replace stair-stepped sub-pixel-thin distant bridge boxes (3.8-4.5 m tall at 10-21 km)
  // with smooth continuous arched girders and evenly grounded piers extending below Bay water (y=-101.12).
  const bridgeMat = new THREE.MeshStandardMaterial({
    color: 0xc4cbd2,
    roughness: 0.9,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const tmpBox = new THREE.Box3();
  const buildContinuousBridge = (prefix: string, deckHalfH: number, deckHalfW: number, pierW: number) => {
    const decks: { idx: number; center: THREE.Vector3 }[] = [];
    const toHide: THREE.Object3D[] = [];
    heroClone.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (o.name.startsWith(`${prefix}Deck_`)) {
        const idx = parseInt(o.name.slice(`${prefix}Deck_`.length), 10);
        if (!Number.isNaN(idx)) {
          tmpBox.setFromObject(o);
          const center = new THREE.Vector3();
          tmpBox.getCenter(center);
          decks.push({ idx, center });
          toHide.push(o);
        }
      } else if (o.name.startsWith(`${prefix}Pier_`)) {
        toHide.push(o);
      }
    });
    if (decks.length < 2) return;
    decks.sort((a, b) => a.idx - b.idx);
    for (const o of toHide) o.visible = false;

    const centers = decks.map((d) => d.center);
    const startExt = centers[0].clone().sub(centers[1]).multiplyScalar(0.5).add(centers[0]);
    const endExt = centers[centers.length - 1]
      .clone()
      .sub(centers[centers.length - 2])
      .multiplyScalar(0.5)
      .add(centers[centers.length - 1]);
    const stations = [startExt, ...centers, endExt];

    const pos: number[] = [];
    const idxArr: number[] = [];
    const pushQuad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
      const base = pos.length / 3;
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
      idxArr.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    const up = new THREE.Vector3(0, 1, 0);
    const tangent = new THREE.Vector3();
    const right = new THREE.Vector3();
    const ringPts: THREE.Vector3[][] = [];
    for (let i = 0; i < stations.length; i++) {
      const pPrev = stations[Math.max(0, i - 1)];
      const pNext = stations[Math.min(stations.length - 1, i + 1)];
      tangent.subVectors(pNext, pPrev);
      tangent.y = 0;
      if (tangent.lengthSq() < 1e-6) tangent.set(1, 0, 0);
      tangent.normalize();
      right.crossVectors(tangent, up).normalize();
      const s = stations[i];
      ringPts.push([
        s.clone().addScaledVector(right, -deckHalfW).add(new THREE.Vector3(0, deckHalfH, 0)),
        s.clone().addScaledVector(right, deckHalfW).add(new THREE.Vector3(0, deckHalfH, 0)),
        s.clone().addScaledVector(right, deckHalfW).add(new THREE.Vector3(0, -deckHalfH, 0)),
        s.clone().addScaledVector(right, -deckHalfW).add(new THREE.Vector3(0, -deckHalfH, 0)),
      ]);
    }
    for (let i = 0; i < ringPts.length - 1; i++) {
      const r0 = ringPts[i];
      const r1 = ringPts[i + 1];
      for (let k = 0; k < 4; k++) {
        const k2 = (k + 1) & 3;
        pushQuad(r0[k], r0[k2], r1[k2], r1[k]);
      }
    }

    // Grounded concrete piers under every deck station reaching 5 m below SFBayWater (y=-101.12).
    const waterFloorY = -106.5;
    const pHalfT = pierW * 0.5;
    const pHalfR = deckHalfW * 0.85;
    for (let i = 0; i < centers.length; i++) {
      const c = centers[i];
      const pPrev = stations[i];
      const pNext = stations[i + 2];
      tangent.subVectors(pNext, pPrev);
      tangent.y = 0;
      tangent.normalize();
      right.crossVectors(tangent, up).normalize();
      const topY = c.y - deckHalfH * 0.3;
      const mk = (st: number, sr: number, y: number) =>
        new THREE.Vector3(c.x, y, c.z).addScaledVector(tangent, st).addScaledVector(right, sr);
      const b0 = mk(-pHalfT, -pHalfR, waterFloorY);
      const b1 = mk(pHalfT, -pHalfR, waterFloorY);
      const b2 = mk(pHalfT, pHalfR, waterFloorY);
      const b3 = mk(-pHalfT, pHalfR, waterFloorY);
      const t0 = mk(-pHalfT, -pHalfR, topY);
      const t1 = mk(pHalfT, -pHalfR, topY);
      const t2 = mk(pHalfT, pHalfR, topY);
      const t3 = mk(-pHalfT, pHalfR, topY);
      pushQuad(b0, b1, t1, t0);
      pushQuad(b1, b2, t2, t1);
      pushQuad(b2, b3, t3, t2);
      pushQuad(b3, b0, t0, t3);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idxArr);
    geo.computeVertexNormals();
    const bridgeMesh = new THREE.Mesh(geo, bridgeMat);
    bridgeMesh.name = `${prefix}ContinuousSpan`;
    bridgeMesh.frustumCulled = false;
    bridgeMesh.castShadow = false;
    bridgeMesh.receiveShadow = false;
    heroClone.add(bridgeMesh);
  };
  buildContinuousBridge('Dumbarton_', 4.4, 14.0, 12.0);
  buildContinuousBridge('SanMateo_', 5.2, 16.0, 14.0);

  // Geographically grounded Bay valley / US-101 / I-280 / Dumbarton & San Mateo bridge lights at night
  const nlPositions: number[] = [];
  const nlColors: number[] = [];
  const nlSizes: number[] = [];
  let nlSeed = 0x2468ace1;
  const nlRnd = () => {
    nlSeed = (nlSeed * 1664525 + 1013904223) >>> 0;
    return nlSeed / 4294967296;
  };
  const pushLight = (x: number, y: number, z: number, r: number, g: number, b: number, sz: number) => {
    nlPositions.push(x, y, z);
    nlColors.push(r, g, b);
    nlSizes.push(sz);
  };
  const baseValleyY = -bundle.manifest.midElevM + 8;

  // Palo Alto / Stanford / Menlo Park / East Bay plain city grid glow
  for (let i = 0; i < 1050; i++) {
    const eastBay = i >= 700;
    const x = eastBay ? 9500 + nlRnd() * 7500 : 1200 + nlRnd() * 4800;
    const z = (nlRnd() - 0.5) * (eastBay ? 18000 : 13500) - 1800;
    const y = eastBay ? baseValleyY + 6 + nlRnd() * 90 : baseValleyY + nlRnd() * 14;
    const warm = nlRnd();
    if (warm > 0.28) pushLight(x, y, z, 1.0, 0.78, 0.44, 2.0 + nlRnd() * 1.8);
    else pushLight(x, y, z, 0.88, 0.94, 1.0, 1.8 + nlRnd() * 1.4);
  }
  // US-101 corridor & I-280 peninsula ribbon
  for (let i = 0; i < 150; i++) {
    const f = i / 150;
    const z101 = -9500 + f * 18000;
    const x101 = 3850 + Math.sin(f * 3.1) * 900;
    pushLight(x101 + (nlRnd() - 0.5) * 45, baseValleyY + 4, z101, 1.0, 0.84, 0.56, 2.8);
    const z280 = -9000 + f * 17000;
    const x280 = -1650 + Math.cos(f * 2.7) * 550;
    pushLight(x280 + (nlRnd() - 0.5) * 40, baseValleyY + 48, z280, 1.0, 0.86, 0.62, 2.4);
  }
  // Dumbarton Bridge & San Mateo-Hayward Bridge amber deck spans
  for (let i = 0; i < 42; i++) {
    const f = i / 41;
    pushLight(5400 + f * 4200, baseValleyY + 8, -3200 - f * 900, 1.0, 0.72, 0.32, 2.6);
    pushLight(4800 + f * 5200, baseValleyY + 9, -8600 - f * 1200, 1.0, 0.72, 0.32, 2.5);
  }
  // East Bay / Peninsula ridge red aviation beacons
  for (let i = 0; i < 12; i++) {
    pushLight(12500 + nlRnd() * 4500, baseValleyY + 240 + nlRnd() * 340, -8000 + nlRnd() * 14000, 1.0, 0.22, 0.16, 3.6);
  }

  const nlGeo = new THREE.BufferGeometry();
  nlGeo.setAttribute('position', new THREE.Float32BufferAttribute(nlPositions, 3));
  nlGeo.setAttribute('color', new THREE.Float32BufferAttribute(nlColors, 3));
  nlGeo.setAttribute('aSize', new THREE.Float32BufferAttribute(nlSizes, 1));
  const nlMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uOpacity: buildingNightUniform },
    vertexShader: `
      attribute vec3 color;
      attribute float aSize;
      varying vec3 vColor;
      void main() {
        vColor = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize;
      }`,
    fragmentShader: `
      uniform float uOpacity;
      varying vec3 vColor;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float r2 = dot(d, d);
        if (r2 > 0.25) discard;
        float g = exp(-r2 * 14.0);
        gl_FragColor = vec4(vColor * g, uOpacity * g * 0.9);
      }`,
  });
  const nightLights = new THREE.Points(nlGeo, nlMat);
  nightLights.name = 'BayNightLights';
  nightLights.frustumCulled = false;
  nightLights.visible = false;

  vistaGroup.add(backdropClone, heroClone, buildingsMesh, nightLights);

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
            const meshName = (o.name || '').toLowerCase();
            const tuneHeroMat = (m: THREE.Material) => {
              const cm = m.clone();
              if (cm instanceof THREE.MeshStandardMaterial) {
                featherShadow(cm);
                if (name === 'landmark_stanford_dish') {
                  const matName = (cm.name || '').toLowerCase();
                  if (matName.includes('steellight') || meshName.includes('steellight')) {
                    // Prevent unshadowed midday sun specular along the horizontal back-truss spoke
                    // from reading as a neon-white bar across the shadowed Dish back.
                    cm.roughness = 0.82;
                    cm.metalness = 0.16;
                    cm.color.multiplyScalar(0.74);
                  } else if (matName.includes('steeldark') || meshName.includes('steeldark')) {
                    cm.roughness = 0.76;
                    cm.metalness = 0.26;
                  } else if (matName.includes('dishaluminum') || meshName.includes('reflector')) {
                    cm.roughness = 0.72;
                    cm.metalness = 0.14;
                    cm.color.multiplyScalar(0.92);
                  }
                }
              }
              return cm;
            };
            if (Array.isArray(o.material)) {
              o.material = o.material.map(tuneHeroMat);
            } else if (o.material) {
              o.material = tuneHeroMat(o.material as THREE.Material);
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
    update(
      elapsedSeconds: number,
      windMph: number,
      isNightFactor = 0,
      sunDir?: THREE.Vector3,
      sunColor?: THREE.Color
    ) {
      windUniforms.uTime.value = elapsedSeconds;
      windUniforms.uWind.value = THREE.MathUtils.clamp(windMph / 8, 0.45, 2.8);
      buildingNightUniform.value = THREE.MathUtils.smoothstep(isNightFactor, 0.12, 0.85);
      nightLights.visible = isNightFactor > 0.08;
      if (sunDir) bayWaterSunDir.value.copy(sunDir);
      if (sunColor) bayWaterSunColor.value.copy(sunColor);
    },
    dispose() {
      nlGeo.dispose();
      nlMat.dispose();
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
          if (obj instanceof THREE.InstancedMesh) obj.dispose();
          if (obj.name === 'RealOSM_BayAreaBuildings' || obj.name.endsWith('ContinuousSpan')) {
            obj.geometry.dispose();
          }
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material?.dispose();
        }
      });
    },
  };
}
