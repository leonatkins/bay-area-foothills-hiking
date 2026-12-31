import * as THREE from 'three';
import { SurfaceKind, TrailDefinition } from '../types';
import { DISTANCE_RANGE_M, trailDistances } from './trailDistance';
import { TrailTerrain } from './terrain';
import { SharedDishBundleData, getSharedTexture } from './sharedAssets';
import { getLiveBayAreaSeason } from '../weather/season';

/**
 * RealHeightmapTerrain — Drop-in TrailTerrain backed by Milestone 1/2's REAL eroded USGS 1m LiDAR
 * Stanford Dish heightmap (height_513.bin), 5-layer geological splat (splat_1024.webp),
 * real 1K Poly Haven photogrammetry textures, stochastic anti-tiling GLSL shader,
 * rain wetness darkening, and live Bay Area calendar Season greenness!
 *
 * Canonical metric coordinates:
 *   X = east_m  in [-1008, +1008]
 *   Z = -north_m in [-1008, +1008]
 *   Y = elev_m - midElevM
 */
export class RealHeightmapTerrain extends TrailTerrain {
  private readonly segments = 256;
  private readonly route: THREE.DataTexture;
  private readonly gridN: number;
  private readonly halfM: number;
  private readonly spanM: number;
  private readonly midElevM: number;
  private readonly heightU16: Uint16Array;

  private realMat: THREE.MeshStandardMaterial | null = null;
  private wetnessUniform = { value: 0.0 };

  constructor(trail: TrailDefinition, bundle: SharedDishBundleData) {
    // Build a clone of trail with real surveyed metric waypoints & landmark positions
    const realWaypoints: [number, number][] = bundle.manifest.loopWaypointsEN.map(([e, n]) => [e, -n]);
    const patchedTrail: TrailDefinition = {
      ...trail,
      waypoints: realWaypoints.length > 3 ? realWaypoints : trail.waypoints,
    };
    super(patchedTrail);
    this.gridN = bundle.manifest.heightGridSize; // 513
    this.halfM = bundle.manifest.worldSizeM * 0.5; // 1008.0
    this.spanM = bundle.manifest.spanM;
    this.midElevM = bundle.manifest.midElevM;
    this.heightU16 = bundle.heightU16;
    this.route = trailDistances(this.samples, bundle.manifest.worldSizeM);

    // Override worldHalfSize to exact real 2.016km playable extent (±970m ranch fence border!)
    (this as unknown as { worldHalfSize: number }).worldHalfSize = 968;

    // Recompute trail samples & landmarks using exact REAL eroded elevation!
    for (const s of this.samples) {
      s.rawY = this.getHeight(s.x, s.z);
    }
    this.landmarks.length = 0;
    for (const lm of bundle.manifest.landmarks) {
      const def = trail.landmarks.find((d) => d.id === lm.id) ?? {
        id: lm.id,
        name: lm.name,
        kind: lm.kind as TrailDefinition['landmarks'][number]['kind'],
        t: lm.t,
        description: lm.name,
        hasBulletin: lm.hasBulletin,
      };
      this.landmarks.push({
        def: { ...def, t: lm.t, name: lm.name, hasBulletin: lm.hasBulletin },
        teleportPos: { x: lm.roadEast, y: lm.roadZ, z: -lm.roadNorth },
        propPos: { x: lm.propEast, y: lm.propZ, z: -lm.propNorth },
        tangent: { x: lm.tanEast, z: -lm.tanNorth },
        mileMarker: lm.t * trail.distanceMiles,
        elevationFt: this.heightToElevationFt(lm.roadZ),
      });
    }
  }

  public override getRawHeight(x: number, z: number): number {
    if (!this.heightU16) return 0;
    const gx = THREE.MathUtils.clamp(((x + this.halfM) / (this.halfM * 2)) * (this.gridN - 1), 0, this.gridN - 1.001);
    // Note: gy=0 is North (z = -halfM), gy=gridN-1 is South (z = +halfM)
    const gy = THREE.MathUtils.clamp(((z + this.halfM) / (this.halfM * 2)) * (this.gridN - 1), 0, this.gridN - 1.001);
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const fx = gx - ix;
    const fy = gy - iy;

    const i00 = iy * this.gridN + ix;
    const h00 = this.heightU16[i00];
    const h10 = this.heightU16[i00 + 1];
    const h01 = this.heightU16[i00 + this.gridN];
    const h11 = this.heightU16[i00 + this.gridN + 1];

    const h = (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy;
    return (h / 65535 - 0.5) * this.spanM;
  }

  public override getHeight(x: number, z: number): number {
    return this.getRawHeight(x, z);
  }

  // Interpolate the exact rendered triangles, including the diagonal shared
  // by each pair. The underlying elevation field has finer detail.
  public meshHeight(x: number, z: number): number {
    const step = 2 * this.halfM / this.segments;
    const gx = (x + this.halfM) / step, gz = (z + this.halfM) / step;
    const ix = Math.floor(gx), iz = Math.floor(gz);
    const u = gx - ix, v = gz - iz;
    const x0 = ix * step - this.halfM, z0 = iz * step - this.halfM;
    const right = this.getHeight(x0 + step, z0);
    const bottom = this.getHeight(x0, z0 + step);
    if (u + v < 1) {
      return (1 - u - v) * this.getHeight(x0, z0) + u * right + v * bottom;
    }
    return (u + v - 1) * this.getHeight(x0 + step, z0 + step) + (1 - v) * right + (1 - u) * bottom;
  }

  public distanceToPaving(x: number, z: number): number {
    const { width } = this.route.image;
    const data = this.route.image.data as Uint8Array;
    const scale = width / (2 * this.halfM);
    const u = (x + this.halfM) * scale - 0.5, v = (z + this.halfM) * scale - 0.5;
    const ix = Math.floor(u), iz = Math.floor(v);
    if (ix < 0 || ix >= width - 1 || iz < 0 || iz >= width - 1) return -1;
    const dx = u - ix, dz = v - iz, k = iz * width + ix;
    const top = (1 - dx) * data[k] + dx * data[k + 1];
    const bottom = (1 - dx) * data[k + width] + dx * data[k + width + 1];
    return ((1 - dz) * top + dz * bottom) * DISTANCE_RANGE_M / 255 - this.trail.biome.trailWidth / 2;
  }

  public override getSurfaceAt(x: number, z: number): SurfaceKind {
    const q = this.queryTrail(x, z);
    if (q.dist <= this.trail.biome.trailWidth / 2) return 'paved';
    if (q.dist <= 5.5) return 'dirt';
    return 'grass';
  }

  public override heightToElevationFt(y: number): number {
    const trueMeters = y + this.midElevM;
    return Math.round(trueMeters * 3.28084);
  }

  public get material(): THREE.MeshStandardMaterial | null {
    return this.realMat;
  }

  public override updateAtmosphereEffects(dt: number, isWet: boolean): void {
    const targetWet = isWet ? 0.85 : 0.0;
    this.wetnessUniform.value += (targetWet - this.wetnessUniform.value) * Math.min(1, dt * 1.4);
    if (this.realMat) {
      const targetRough = isWet ? 0.45 : 0.92;
      this.realMat.roughness += (targetRough - this.realMat.roughness) * Math.min(1, dt * 1.4);
    }
  }

  public override buildMeshes(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'RealStanfordDishTerrainGroup';

    const size = this.halfM * 2; // 2016m x 2016m
    const segs = this.segments; // 131k crisp triangles matching real USGS ridges & graded Dish road!
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, this.getHeight(x, z));
    }
    geo.computeVertexNormals();

    // Load 5 REAL 1K Poly Haven WebP photogrammetry packs + 1024x1024 geological splat!
    const splatTex = getSharedTexture('dish/splat_1024.webp', false, 8, true);
    const asphAlb = getSharedTexture('common/textures/T_DishAsphalt_Albedo.webp', true, 8);
    const dirtAlb = getSharedTexture('common/textures/T_FoothillDirt_Albedo.webp', true, 8);
    const meadAlb = getSharedTexture('common/textures/T_GoldenMeadow_Albedo.webp', true, 8);
    const rockAlb = getSharedTexture('common/textures/T_FranciscanRock_Albedo.webp', true, 8);
    const siltAlb = getSharedTexture('common/textures/T_DrainageSilt_Albedo.webp', true, 8);
    const dirtNrm = getSharedTexture('common/textures/T_FoothillDirt_Normal.webp', false, 8);
    const asphNrm = getSharedTexture('common/textures/T_DishAsphalt_Normal.webp', false, 8);

    const season = getLiveBayAreaSeason();

    this.realMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.02,
      flatShading: false,
    });

    // The geological masks are too coarse for the edges of a narrow paved Trail.
    const distances = this.route;
    this.realMat.addEventListener('dispose', () => distances.dispose());
    this.realMat.onBeforeCompile = (shader) => {
      shader.uniforms.uRoute = { value: distances };
      shader.uniforms.uPavedHalfWidth = { value: this.trail.biome.trailWidth / 2 };
      shader.uniforms.uSplat = { value: splatTex };
      shader.uniforms.uAsph = { value: asphAlb };
      shader.uniforms.uDirt = { value: dirtAlb };
      shader.uniforms.uMead = { value: meadAlb };
      shader.uniforms.uRock = { value: rockAlb };
      shader.uniforms.uSilt = { value: siltAlb };
      shader.uniforms.uDirtNrm = { value: dirtNrm };
      shader.uniforms.uAsphNrm = { value: asphNrm };
      shader.uniforms.uWetness = this.wetnessUniform;
      shader.uniforms.uSeasonGreen = { value: season.greenness };
      shader.uniforms.uHalfSize = { value: this.halfM };

      shader.vertexShader =
        `varying vec3 vWorldPos;\nvarying vec3 vWorldNorm;\n` + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        vec4 wp = modelMatrix * vec4(transformed, 1.0);
        vWorldPos = wp.xyz;
        vWorldNorm = normalize(mat3(modelMatrix) * objectNormal);
        `
      );

      shader.fragmentShader =
        `
        uniform sampler2D uSplat;
        uniform sampler2D uRoute;
        uniform float uPavedHalfWidth;
        uniform sampler2D uAsph;
        uniform sampler2D uDirt;
        uniform sampler2D uMead;
        uniform sampler2D uRock;
        uniform sampler2D uSilt;
        uniform sampler2D uDirtNrm;
        uniform sampler2D uAsphNrm;
        uniform float uWetness;
        uniform float uSeasonGreen;
        uniform float uHalfSize;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;

        // 2-tap stochastic anti-tiling lookup (eliminates repeating squares across 2km hills!)
        vec3 sampleStochastic(sampler2D tex, vec2 uv) {
          vec2 cell = floor(uv * 0.45);
          vec2 f = fract(uv * 0.45);
          vec2 h1 = fract(sin(vec2(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)))) * 43758.5453);
          vec2 h2 = fract(sin(vec2(dot(cell + 1.0, vec2(127.1, 311.7)), dot(cell + 1.0, vec2(269.5, 183.3)))) * 43758.5453);
          float w = smoothstep(0.15, 0.85, f.x * 0.5 + f.y * 0.5);
          return mix(texture2D(tex, uv + h1).rgb, texture2D(tex, uv + h2).rgb, w);
        }
        ` + shader.fragmentShader;

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
        vec2 mUV = clamp((vWorldPos.xz + uHalfSize) / (uHalfSize * 2.0), 0.0, 1.0);
        // Flip V because WebP top row (y=0) is North (z = -uHalfSize)
        vec4 sp = texture2D(uSplat, vec2(mUV.x, 1.0 - mUV.y));
        float distToPath = texture2D(uRoute, mUV).r * ${DISTANCE_RANGE_M.toFixed(1)};
        float softEdge = clamp(0.12 + fwidth(distToPath) * 0.5, 0.12, 2.0);
        float paving = 1.0 - smoothstep(-softEdge, softEdge, distToPath - uPavedHalfWidth);
        float wAsph = sp.r;
        float wDirt = sp.g;
        float wBed  = max(sp.b, clamp((0.86 - abs(vWorldNorm.y)) * 4.5, 0.0, 1.0));
        float wSed  = sp.a;
        float wMead = max(0.0, 1.0 - (wAsph + wDirt + wBed + wSed));
        float wSum = max(0.001, wAsph + wDirt + wBed + wSed + wMead);
        wAsph /= wSum; wDirt /= wSum; wBed /= wSum; wSed /= wSum; wMead /= wSum;

        vec2 uvW = vWorldPos.xz * 0.22;
        vec2 uvA = vWorldPos.xz * 0.28;
        vec2 uvR = vWorldPos.xz * 0.14;

        vec3 cAsph = sampleStochastic(uAsph, uvA) * vec3(0.58, 0.59, 0.61);
        vec3 cDirt = sampleStochastic(uDirt, uvW);
        vec3 cRock = sampleStochastic(uRock, uvR) * (0.86 + 0.16 * sin(vWorldPos.y * 2.2));
        vec3 cSilt = sampleStochastic(uSilt, uvW);
        vec3 cMead = sampleStochastic(uMead, uvW);

        // Live Bay Area Calendar Season Meadow Grading (identical curve to UE 5.3 Desktop!)
        float luma = dot(cMead, vec3(0.299, 0.587, 0.114));
        vec3 tintSummer = vec3(1.22, 1.06, 0.68);
        vec3 tintWinter = vec3(0.56, 0.96, 0.40);
        vec3 mulSummer  = vec3(1.58, 1.22, 0.61);
        vec3 mulWinter  = vec3(0.78, 1.34, 0.38);
        vec3 sTint = mix(tintSummer, tintWinter, uSeasonGreen);
        vec3 sMul  = mix(mulSummer, mulWinter, uSeasonGreen);
        cMead = mix(cMead, luma * sTint, 0.62) * sMul;

        float macro = 0.89 + 0.11 * sin(vWorldPos.x * 0.019 + vWorldPos.z * 0.007) * cos(vWorldPos.z * 0.023);
        vec3 col = (cAsph * wAsph + cDirt * wDirt + cRock * wBed + cSilt * wSed + cMead * wMead) * mix(macro, 1.0, wAsph);

        col = mix(col, cAsph, paving);
        float wet = clamp(uWetness + wSed * 0.22, 0.0, 1.0);
        col = mix(col, pow(max(col, vec3(0.001)), vec3(1.55)) * 0.72, wet * 0.82);
        diffuseColor.rgb = col;
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `
        vec2 mUVn = clamp((vWorldPos.xz + uHalfSize) / (uHalfSize * 2.0), 0.0, 1.0);
        float isA = max(paving, texture2D(uSplat, vec2(mUVn.x, 1.0 - mUVn.y)).r);
        vec3 nD = texture2D(uDirtNrm, vWorldPos.xz * 0.22).xyz * 2.0 - 1.0;
        vec3 nA = texture2D(uAsphNrm, vWorldPos.xz * 0.28).xyz * 2.0 - 1.0;
        vec3 nMix = mix(nD, nA, isA);
        normal = normalize(normal + vec3(nMix.x * 0.24, 0.0, nMix.y * 0.24));
        `
      );
    };

    const mesh = new THREE.Mesh(geo, this.realMat);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    group.add(mesh);

    return group;
  }
}
