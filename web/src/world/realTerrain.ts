import * as THREE from 'three';
import { GraphicsQuality, SurfaceKind, TrailDefinition } from '../types';
import { DISTANCE_RANGE_M, trailDistances } from './trailDistance';
import { TrailTerrain } from './terrain';
import { SharedDishBundleData, getSharedTexture } from './sharedAssets';
import { getLiveBayAreaSeason } from '../weather/season';

/**
 * RealHeightmapTerrain — Drop-in TrailTerrain backed by Milestone 1/2's REAL eroded USGS 1m LiDAR
 * Stanford Dish heightmap (height_513.bin), 5-layer geological splat (splat_1024.webp),
 * PBR photogrammetry textures, 3-tap hex stochastic anti-tiling, triplanar cliffs,
 * rain wetness darkening, and live Bay Area calendar Season greenness!
 *
 * Canonical metric coordinates:
 *   X = east_m  in [-1008, +1008]
 *   Z = -north_m in [-1008, +1008]
 *   Y = elev_m - midElevM
 */
export class RealHeightmapTerrain extends TrailTerrain {
  private readonly segments: number;
  private readonly route: THREE.DataTexture;
  private readonly gridN: number;
  private readonly halfM: number;
  private readonly spanM: number;
  private readonly midElevM: number;
  private readonly heightU16: Uint16Array;

  private realMat: THREE.MeshStandardMaterial | null = null;
  private wetnessUniform = { value: 0.0 };
  private readonly defaultOakCanopy: THREE.DataTexture;
  private oakCanopyUniform: { value: THREE.Texture };

  constructor(trail: TrailDefinition, bundle: SharedDishBundleData, quality: GraphicsQuality = 'high') {
    // Build a clone of trail with real surveyed metric waypoints & landmark positions
    const realWaypoints: [number, number][] = bundle.manifest.loopWaypointsEN.map(([e, n]) => [e, -n]);
    const patchedTrail: TrailDefinition = {
      ...trail,
      waypoints: realWaypoints.length > 3 ? realWaypoints : trail.waypoints,
    };
    super(patchedTrail);
    this.defaultOakCanopy = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    this.defaultOakCanopy.needsUpdate = true;
    this.oakCanopyUniform = { value: this.defaultOakCanopy };
    this.segments = quality === 'battery' || quality === 'low' ? 256 : 512;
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
    const step = (2 * this.halfM) / this.segments;
    const gx = (x + this.halfM) / step,
      gz = (z + this.halfM) / step;
    const ix = Math.floor(gx),
      iz = Math.floor(gz);
    const u = gx - ix,
      v = gz - iz;
    const x0 = ix * step - this.halfM,
      z0 = iz * step - this.halfM;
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
    const u = (x + this.halfM) * scale - 0.5,
      v = (z + this.halfM) * scale - 0.5;
    const ix = Math.floor(u),
      iz = Math.floor(v);
    if (ix < 0 || ix >= width - 1 || iz < 0 || iz >= width - 1) return -1;
    const dx = u - ix,
      dz = v - iz,
      k = iz * width + ix;
    const top = (1 - dx) * data[k] + dx * data[k + 1];
    const bottom = (1 - dx) * data[k + width] + dx * data[k + width + 1];
    return (((1 - dz) * top + dz * bottom) * DISTANCE_RANGE_M) / 255 - this.trail.biome.trailWidth / 2;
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

  public setOakCanopyTexture(tex: THREE.DataTexture): void {
    this.oakCanopyUniform.value = tex;
  }

  public override updateAtmosphereEffects(dt: number, isWet: boolean): void {
    const targetWet = isWet ? 0.85 : 0.0;
    this.wetnessUniform.value += (targetWet - this.wetnessUniform.value) * Math.min(1, dt * 1.4);
  }

  public override buildMeshes(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'RealStanfordDishTerrainGroup';

    const size = this.halfM * 2; // 2016m x 2016m
    const segs = this.segments;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, this.getHeight(x, z));
    }
    geo.computeVertexNormals();

    // Load all 5 photogrammetry albedo, normal & available roughness packs + 1024x1024 geological splat.
    const splatTex = getSharedTexture('dish/splat_1024.webp', false, 8, true);
    const asphAlb = getSharedTexture('common/textures/T_DishAsphalt_Albedo.webp', true, 8);
    const dirtAlb = getSharedTexture('common/textures/T_FoothillDirt_Albedo.webp', true, 8);
    const meadAlb = getSharedTexture('common/textures/T_GoldenMeadow_Albedo.webp', true, 8);
    const rockAlb = getSharedTexture('common/textures/T_FranciscanRock_Albedo.webp', true, 8);
    const siltAlb = getSharedTexture('common/textures/T_DrainageSilt_Albedo.webp', true, 8);
    const asphNrm = getSharedTexture('common/textures/T_DishAsphalt_Normal.webp', false, 8);
    const dirtNrm = getSharedTexture('common/textures/T_FoothillDirt_Normal.webp', false, 8);
    const meadNrm = getSharedTexture('common/textures/T_GoldenMeadow_Normal.webp', false, 8);
    const rockNrm = getSharedTexture('common/textures/T_FranciscanRock_Normal.webp', false, 8);
    const siltNrm = getSharedTexture('common/textures/T_DrainageSilt_Normal.webp', false, 8);
    const asphRough = getSharedTexture('common/textures/T_DishAsphalt_Rough.webp', false, 8);
    const siltRough = getSharedTexture('common/textures/T_DrainageSilt_Rough.webp', false, 8);

    const season = getLiveBayAreaSeason();

    this.realMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 1.0,
      metalness: 0.02,
      flatShading: false,
    });

    const distances = this.route;
    const defaultOakCanopy = this.defaultOakCanopy;
    this.realMat.addEventListener('dispose', () => {
      distances.dispose();
      defaultOakCanopy.dispose();
    });
    this.realMat.onBeforeCompile = (shader) => {
      shader.uniforms.uRoute = { value: distances };
      shader.uniforms.uOakCanopy = this.oakCanopyUniform;
      shader.uniforms.uPavedHalfWidth = { value: this.trail.biome.trailWidth / 2 };
      shader.uniforms.uSplat = { value: splatTex };
      shader.uniforms.uAsph = { value: asphAlb };
      shader.uniforms.uDirt = { value: dirtAlb };
      shader.uniforms.uMead = { value: meadAlb };
      shader.uniforms.uRock = { value: rockAlb };
      shader.uniforms.uSilt = { value: siltAlb };
      shader.uniforms.uAsphNrm = { value: asphNrm };
      shader.uniforms.uDirtNrm = { value: dirtNrm };
      shader.uniforms.uMeadNrm = { value: meadNrm };
      shader.uniforms.uRockNrm = { value: rockNrm };
      shader.uniforms.uSiltNrm = { value: siltNrm };
      shader.uniforms.uAsphRough = { value: asphRough };
      shader.uniforms.uSiltRough = { value: siltRough };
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
        uniform sampler2D uSplat, uRoute, uOakCanopy, uAsph, uDirt, uMead, uRock, uSilt;
        uniform sampler2D uAsphNrm, uDirtNrm, uMeadNrm, uRockNrm, uSiltNrm;
        uniform sampler2D uAsphRough, uSiltRough;
        uniform float uPavedHalfWidth, uWetness, uSeasonGreen, uHalfSize;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;

        vec2 hash22(vec2 p) {
          vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
          q += dot(q, q.yzx + 33.33);
          return fract((q.xx + q.yz) * q.zy);
        }

        // 3-tap triangle-grid stochastic hex-tiling (eliminates repeating squares across 2 km hills).
        vec3 sampleHex(sampler2D tex, vec2 uv) {
          const mat2 skew = mat2(1.0, -0.57735027, 0.0, 1.15470054);
          vec2 s = skew * (uv * 0.42);
          vec2 i = floor(s);
          vec2 f = fract(s);
          vec2 v1, v2, v3;
          vec3 w;
          if (f.x + f.y <= 1.0) {
            v1 = i; v2 = i + vec2(1.0, 0.0); v3 = i + vec2(0.0, 1.0);
            w = vec3(1.0 - f.x - f.y, f.x, f.y);
          } else {
            v1 = i + vec2(1.0, 1.0); v2 = i + vec2(0.0, 1.0); v3 = i + vec2(1.0, 0.0);
            w = vec3(f.x + f.y - 1.0, 1.0 - f.x, 1.0 - f.y);
          }
          w = max(w, vec3(0.0));
          w *= w; w *= w;
          w /= max(0.0001, w.x + w.y + w.z);
          return texture2D(tex, uv + hash22(v1)).rgb * w.x
               + texture2D(tex, uv + hash22(v2)).rgb * w.y
               + texture2D(tex, uv + hash22(v3)).rgb * w.z;
        }

        vec3 sampleTriplanar(sampler2D tex, vec3 p, vec3 n, float scale) {
          vec3 a = abs(n);
          vec3 w = a * a; w *= w;
          w /= max(0.0001, w.x + w.y + w.z);
          vec3 q = p * scale;
          return texture2D(tex, q.yz).rgb * w.x
               + texture2D(tex, q.xz).rgb * w.y
               + texture2D(tex, q.xy).rgb * w.z;
        }
        ` + shader.fragmentShader;

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
        vec2 mUV = clamp((vWorldPos.xz + uHalfSize) / (uHalfSize * 2.0), 0.0, 1.0);
        vec4 sp = texture2D(uSplat, vec2(mUV.x, 1.0 - mUV.y));
        float distToPath = texture2D(uRoute, mUV).r * ${DISTANCE_RANGE_M.toFixed(1)};
        float softEdge = clamp(0.10 + fwidth(distToPath) * 0.5, 0.10, 1.8);
        float edgeWear = (hash22(floor(vWorldPos.xz * 2.5)).x - 0.5) * 0.10;
        float paving = 1.0 - smoothstep(-softEdge, softEdge, distToPath + edgeWear - uPavedHalfWidth);
        float shoulder = smoothstep(uPavedHalfWidth - 0.14, uPavedHalfWidth + 0.12, distToPath)
                       * (1.0 - smoothstep(uPavedHalfWidth + 0.20, uPavedHalfWidth + 0.68, distToPath));

        float wAsph = sp.r;
        float wDirt = sp.g;
        float wBed  = max(sp.b, clamp((0.78 - abs(vWorldNorm.y)) * 6.0, 0.0, 1.0));
        float wSed  = smoothstep(0.76, 0.96, sp.a) * smoothstep(20.0, -5.0, vWorldPos.y);
        float wMead = max(0.0, 1.0 - (wAsph + wDirt + wBed + wSed));
        float wSum = max(0.001, wAsph + wDirt + wBed + wSed + wMead);
        wAsph /= wSum; wDirt /= wSum; wBed /= wSum; wSed /= wSum; wMead /= wSum;

        vec2 uvW = vWorldPos.xz * 0.22;
        vec2 uvA = vWorldPos.xz * 0.34;

        // Weathered aggregate asphalt + subtle wheel tracks + crisp meandering tar seam cracks
        vec3 asphBase = sampleHex(uAsph, uvA);
        vec3 asphMicro = texture2D(uAsph, uvA * 4.6).rgb;
        float seamWave = sin(vWorldPos.x * 0.29 + sin(vWorldPos.z * 0.17) * 2.4) * cos(vWorldPos.z * 0.25 + sin(vWorldPos.x * 0.13) * 1.4);
        float crack = smoothstep(0.92, 0.985, abs(seamWave)) * 0.55;
        float speck = (hash22(floor(vWorldPos.xz * 32.0)).x - 0.5) * 0.20;
        float track = 1.0 - 0.14 * smoothstep(0.95, 0.35, abs(distToPath - 0.72));
        float edgeDust = smoothstep(uPavedHalfWidth - 0.45, uPavedHalfWidth, distToPath) * paving;
        vec3 cAsph = mix(asphBase, asphMicro, 0.52) * vec3(0.46, 0.47, 0.49) * track * (1.0 - crack + speck);

        vec3 cDirt = sampleHex(uDirt, uvW);
        vec3 cGravel = mix(cDirt, texture2D(uRock, vWorldPos.xz * 1.25).rgb * 0.95, 0.52);
        cAsph = mix(cAsph, cGravel * 0.92, edgeDust * 0.42);
        vec3 cRock = wBed > 0.02
          ? sampleTriplanar(uRock, vWorldPos, vWorldNorm, 0.14) * (0.86 + 0.16 * sin(vWorldPos.y * 2.2))
          : vec3(0.0);
        vec3 cSilt = sampleHex(uSilt, uvW);
        vec3 cMeadTex = sampleHex(uMead, uvW);

        // Seamless grassy hillside chromaticity matching 3D grass blades so distant hills never turn bare tan clay.
        float luma = dot(cMeadTex, vec3(0.299, 0.587, 0.114));
        float clump1 = 0.88 + 0.14 * sin(vWorldPos.x * 0.85 + vWorldPos.z * 0.37) * cos(vWorldPos.z * 0.79 - vWorldPos.x * 0.41);
        float clump2 = 0.92 + 0.10 * sin(vWorldPos.x * 2.6 - vWorldPos.z * 2.1);
        float patchVar = 0.88 + 0.16 * sin(vWorldPos.x * 0.055 - vWorldPos.z * 0.044);
        float slopeVar = 0.92 + 0.14 * clamp(vWorldNorm.z, -0.5, 0.5);
        float sGreen = smoothstep(0.18, 0.72, uSeasonGreen);
        vec3 targetMeadow = mix(vec3(0.36, 0.28, 0.10), vec3(0.12, 0.25, 0.048), sGreen);
        vec3 cMead = targetMeadow * (0.65 + 0.75 * luma) * clump1 * clump2 * patchVar * slopeVar;

        float farOff = smoothstep(3.5, 14.0, distToPath);
        cDirt = mix(cDirt, cMead, 0.85 * smoothstep(0.15, 0.65, uSeasonGreen) * farOff);

        float macro = 0.88 + 0.12 * sin(vWorldPos.x * 0.019 + vWorldPos.z * 0.007) * cos(vWorldPos.z * 0.023);
        vec3 col = (cAsph * wAsph + cDirt * wDirt + cRock * wBed + cSilt * wSed + cMead * wMead) * mix(macro, 1.0, wAsph);

        // Authentic dry oak leaf-litter carpet & soft shade under oak canopies
        float oakC = texture2D(uOakCanopy, mUV).r;
        if (oakC > 0.01) {
          vec3 litter = cDirt * vec3(0.26, 0.18, 0.11);
          col = mix(col, litter, smoothstep(0.08, 0.72, oakC) * 0.78 * (1.0 - paving));
          col *= (1.0 - oakC * 0.52 * (1.0 - paving * 0.5));
        }

        col = mix(col, cGravel, shoulder * 0.72);
        col = mix(col, cAsph, paving);
        float wet = clamp(uWetness + wSed * 0.22, 0.0, 1.0);
        col = mix(col, pow(max(col, vec3(0.001)), vec3(1.55)) * 0.72, wet * 0.82);
        diffuseColor.rgb = col;
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `
        #include <roughnessmap_fragment>
        vec2 mUVr = clamp((vWorldPos.xz + uHalfSize) / (uHalfSize * 2.0), 0.0, 1.0);
        vec4 spR = texture2D(uSplat, vec2(mUVr.x, 1.0 - mUVr.y));
        float dPathR = texture2D(uRoute, mUVr).r * ${DISTANCE_RANGE_M.toFixed(1)};
        float pavR = 1.0 - smoothstep(-0.14, 0.14, dPathR - uPavedHalfWidth);
        float rAsph = mix(0.68, 0.94, texture2D(uAsphRough, vWorldPos.xz * 0.34).r);
        rAsph -= 0.08 * smoothstep(0.95, 0.35, abs(dPathR - 0.72));
        float rSilt = mix(0.58, 0.80, texture2D(uSiltRough, vWorldPos.xz * 0.22).r);
        float wBedR = max(spR.b, clamp((0.78 - abs(vWorldNorm.y)) * 6.0, 0.0, 1.0));
        float wSedR = smoothstep(0.76, 0.96, spR.a) * smoothstep(20.0, -5.0, vWorldPos.y);
        float wMeadR = max(0.0, 1.0 - (spR.r + spR.g + wBedR + wSedR));
        float baseR = rAsph * spR.r + 0.93 * spR.g + 0.85 * wBedR + rSilt * wSedR + 0.96 * wMeadR;
        float rOut = mix(baseR, clamp(rAsph, 0.56, 0.96), pavR);
        float wetR = clamp(uWetness + wSedR * 0.22, 0.0, 1.0);
        roughnessFactor = mix(rOut, mix(0.48, 0.28, max(pavR, wSedR)), wetR * 0.85);
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `
        vec2 mUVn = clamp((vWorldPos.xz + uHalfSize) / (uHalfSize * 2.0), 0.0, 1.0);
        vec4 spN = texture2D(uSplat, vec2(mUVn.x, 1.0 - mUVn.y));
        float dPathN = texture2D(uRoute, mUVn).r * ${DISTANCE_RANGE_M.toFixed(1)};
        float isA = max(1.0 - smoothstep(-0.16, 0.16, dPathN - uPavedHalfWidth), spN.r);
        float shN = smoothstep(uPavedHalfWidth - 0.14, uPavedHalfWidth + 0.12, dPathN)
                  * (1.0 - smoothstep(uPavedHalfWidth + 0.20, uPavedHalfWidth + 0.68, dPathN));
        float wBedN = max(spN.b, clamp((0.78 - abs(vWorldNorm.y)) * 6.0, 0.0, 1.0));
        float wSedN = smoothstep(0.76, 0.96, spN.a) * smoothstep(20.0, -5.0, vWorldPos.y);
        float wMeadN = max(0.0, 1.0 - (spN.r + spN.g + wBedN + wSedN));
        vec3 nD = texture2D(uDirtNrm, vWorldPos.xz * 0.22).xyz * 2.0 - 1.0;
        vec3 nM = (texture2D(uMeadNrm, vWorldPos.xz * 0.26).xyz * 2.0 - 1.0) * 1.45;
        vec3 nS = texture2D(uSiltNrm, vWorldPos.xz * 0.22).xyz * 2.0 - 1.0;
        vec3 nR = sampleTriplanar(uRockNrm, vWorldPos, vWorldNorm, 0.14) * 2.0 - 1.0;
        vec3 nA = texture2D(uAsphNrm, vWorldPos.xz * 0.34).xyz * 2.0 - 1.0
                + (texture2D(uAsphNrm, vWorldPos.xz * 1.42).xyz * 2.0 - 1.0) * 0.58;
        vec3 nPeb = texture2D(uRockNrm, vWorldPos.xz * 1.25).xyz * 2.0 - 1.0;
        vec3 nBase = nD * spN.g + nM * wMeadN + nS * wSedN + nR * wBedN + nA * spN.r;
        vec3 nMix = mix(mix(nBase, nPeb, shN * 0.72), nA, isA);
        vec3 wPerturb = vec3(nMix.x * 0.45, 0.0, nMix.y * 0.45);
        normal = normalize(normal + (viewMatrix * vec4(wPerturb, 0.0)).xyz);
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
