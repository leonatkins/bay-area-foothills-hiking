import * as THREE from 'three';
import { GraphicsQuality, SurfaceKind, TrailDefinition } from '../types';
import { DISTANCE_RANGE_M, trailDistances } from './trailDistance';
import { TrailTerrain } from './terrain';
import { SharedDishBundleData, getSharedTexture } from './sharedAssets';
import { getLiveBayAreaSeason } from '../weather/season';

/**
 * RealHeightmapTerrain — Drop-in TrailTerrain backed by Milestone 1/2's REAL eroded USGS 1m LiDAR
 * Stanford Dish heightmap (height_513.bin), 5-layer geological splat (splat_1024.webp),
 * 3-tap rotated stochastic anti-tiling, world-space triplanar cliff projection, boot-level
 * parallax micro-relief, full per-layer PBR roughness & normals, rain-slicked puddle darkening,
 * worn asphalt shoulders/tracks, and live Bay Area calendar Season greenness!
 *
 * Canonical metric coordinates:
 *   X = east_m  in [-1008, +1008]
 *   Z = -north_m in [-1008, +1008]
 *   Y = elev_m - midElevM
 */
export class RealHeightmapTerrain extends TrailTerrain {
  private readonly segments = 384;
  private readonly route: THREE.DataTexture;
  private readonly gridN: number;
  private readonly halfM: number;
  private readonly spanM: number;
  private readonly midElevM: number;
  private readonly heightU16: Uint16Array;

  private realMat: THREE.MeshStandardMaterial | null = null;
  private wetnessUniform = { value: 0.0 };
  private parallaxUniform = { value: 0.014 };

  constructor(trail: TrailDefinition, bundle: SharedDishBundleData) {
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

    // Override worldHalfSize to exact real 2.016km playable extent (±968m ranch fence border)
    (this as unknown as { worldHalfSize: number }).worldHalfSize = 968;

    // Recompute trail samples & landmarks using exact REAL eroded elevation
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

  public setQuality(q: GraphicsQuality): void {
    this.parallaxUniform.value =
      q === 'photorealistic' ? 0.022 : q === 'ultra' ? 0.018 : q === 'high' ? 0.014 : 0.0;
  }

  public override getRawHeight(x: number, z: number): number {
    if (!this.heightU16) return 0;
    const gx = THREE.MathUtils.clamp(((x + this.halfM) / (this.halfM * 2)) * (this.gridN - 1), 0, this.gridN - 1.001);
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
    const gx = (x + this.halfM) / step;
    const gz = (z + this.halfM) / step;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const u = gx - ix;
    const v = gz - iz;
    const x0 = ix * step - this.halfM;
    const z0 = iz * step - this.halfM;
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
    const u = (x + this.halfM) * scale - 0.5;
    const v = (z + this.halfM) * scale - 0.5;
    const ix = Math.floor(u);
    const iz = Math.floor(v);
    if (ix < 0 || ix >= width - 1 || iz < 0 || iz >= width - 1) return -1;
    const dx = u - ix;
    const dz = v - iz;
    const k = iz * width + ix;
    const top = (1 - dx) * data[k] + dx * data[k + 1];
    const bottom = (1 - dx) * data[k + width] + dx * data[k + width + 1];
    return ((1 - dz) * top + dz * bottom) * (DISTANCE_RANGE_M / 255) - this.trail.biome.trailWidth / 2;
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
    const targetWet = isWet ? 0.88 : 0.0;
    this.wetnessUniform.value += (targetWet - this.wetnessUniform.value) * Math.min(1, dt * 1.4);
  }

  public override buildMeshes(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'RealStanfordDishTerrainGroup';

    const size = this.halfM * 2; // 2016m x 2016m
    const segs = this.segments; // 384x384 = 294k crisp triangles (~5.25m spacing)
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, this.getHeight(x, z));
    }
    geo.computeVertexNormals();

    // 12 custom texture samplers (safely under WebGL2 16-unit limit alongside shadowMap + envMap!)
    const splatTex = getSharedTexture('dish/splat_1024.webp', false, 8, true);
    const asphAlb = getSharedTexture('common/textures/T_DishAsphalt_Albedo.webp', true, 8);
    const dirtAlb = getSharedTexture('common/textures/T_FoothillDirt_Albedo.webp', true, 8);
    const meadAlb = getSharedTexture('common/textures/T_GoldenMeadow_Albedo.webp', true, 8);
    const rockAlb = getSharedTexture('common/textures/T_FranciscanRock_Albedo.webp', true, 8);
    const siltAlb = getSharedTexture('common/textures/T_DrainageSilt_Albedo.webp', true, 8);
    const dirtNrm = getSharedTexture('common/textures/T_FoothillDirt_Normal.webp', false, 8);
    const asphNrm = getSharedTexture('common/textures/T_DishAsphalt_Normal.webp', false, 8);
    const rockNrm = getSharedTexture('common/textures/T_FranciscanRock_Normal.webp', false, 8);
    const meadNrm = getSharedTexture('common/textures/T_GoldenMeadow_Normal.webp', false, 8);
    const asphRough = getSharedTexture('common/textures/T_DishAsphalt_Rough.webp', false, 8);

    const season = getLiveBayAreaSeason();

    this.realMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 1.0, // overridden smoothly per-layer in #include <roughnessmap_fragment>
      metalness: 0.02,
      flatShading: false,
    });
    this.realMat.customProgramCacheKey = () => 'real-dish-terrain-v3';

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
      shader.uniforms.uRockNrm = { value: rockNrm };
      shader.uniforms.uMeadNrm = { value: meadNrm };
      shader.uniforms.uAsphRough = { value: asphRough };
      shader.uniforms.uWetness = this.wetnessUniform;
      shader.uniforms.uParallaxStrength = this.parallaxUniform;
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
        uniform sampler2D uRockNrm;
        uniform sampler2D uMeadNrm;
        uniform sampler2D uAsphRough;
        uniform float uWetness;
        uniform float uParallaxStrength;
        uniform float uSeasonGreen;
        uniform float uHalfSize;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;

        vec2 hash22(vec2 p) {
          p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
          return fract(sin(p) * 43758.5453);
        }

        // 3-tap rotated triangular/hex stochastic anti-tiling (zero grid repeats across 2 km hills!)
        vec3 sampleStochastic3(sampler2D tex, vec2 uv) {
          vec2 s = uv * 0.48;
          vec2 skew = vec2(s.x + s.y * 0.5, s.y * 0.8660254);
          vec2 cell = floor(skew);
          vec2 f = fract(skew);
          vec2 c0, c1, c2;
          vec3 w;
          if (f.x > f.y) {
            c0 = cell;
            c1 = cell + vec2(1.0, 0.0);
            c2 = cell + vec2(1.0, 1.0);
            w = vec3(1.0 - f.x, f.x - f.y, f.y);
          } else {
            c0 = cell;
            c1 = cell + vec2(0.0, 1.0);
            c2 = cell + vec2(1.0, 1.0);
            w = vec3(1.0 - f.y, f.y - f.x, f.x);
          }
          vec2 h0 = hash22(c0);
          vec2 h1 = hash22(c1);
          vec2 h2 = hash22(c2);
          float a0 = h0.x * 6.283185;
          float a1 = h1.x * 6.283185;
          float a2 = h2.x * 6.283185;
          mat2 r0 = mat2(cos(a0), -sin(a0), sin(a0), cos(a0));
          mat2 r1 = mat2(cos(a1), -sin(a1), sin(a1), cos(a1));
          mat2 r2 = mat2(cos(a2), -sin(a2), sin(a2), cos(a2));
          vec3 t0 = texture2D(tex, r0 * uv + h0).rgb;
          vec3 t1 = texture2D(tex, r1 * uv + h1).rgb;
          vec3 t2 = texture2D(tex, r2 * uv + h2).rgb;
          w = w * w * w;
          w /= max(0.0001, w.x + w.y + w.z);
          return t0 * w.x + t1 * w.y + t2 * w.z;
        }

        // World-space triplanar projection for steep Franciscan bedrock cliffs (eliminates UV stretch!)
        vec3 sampleTriplanar(sampler2D tex, vec3 p, vec3 n, float scale) {
          vec3 blend = pow(abs(n), vec3(4.0));
          blend /= max(0.0001, blend.x + blend.y + blend.z);
          vec3 ps = p * scale;
          return texture2D(tex, ps.yz).rgb * blend.x
               + texture2D(tex, ps.xz).rgb * blend.y
               + texture2D(tex, ps.xy).rgb * blend.z;
        }
        ` + shader.fragmentShader;

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
        vec2 mUV = clamp((vWorldPos.xz + uHalfSize) / (uHalfSize * 2.0), 0.0, 1.0);
        vec4 sp = texture2D(uSplat, vec2(mUV.x, 1.0 - mUV.y));
        float distToPath = texture2D(uRoute, mUV).r * ${DISTANCE_RANGE_M.toFixed(1)};
        float softEdge = clamp(0.12 + fwidth(distToPath) * 0.5, 0.12, 2.0);
        float paving = 1.0 - smoothstep(-softEdge, softEdge, distToPath - uPavedHalfWidth);
        float shoulder = (1.0 - smoothstep(0.0, 0.85, abs(distToPath - uPavedHalfWidth - 0.35))) * (1.0 - paving);

        vec3 wn = normalize(vWorldNorm);
        float slopeRock = clamp((0.88 - abs(wn.y)) * 5.2, 0.0, 1.0);
        float wAsph = sp.r;
        float wDirt = sp.g + shoulder * 0.65;
        float wBed  = max(sp.b, slopeRock);
        float wSed  = sp.a;
        float wMead = max(0.0, 1.0 - (wAsph + wDirt + wBed + wSed));
        float wSum = max(0.001, wAsph + wDirt + wBed + wSed + wMead);
        wAsph /= wSum; wDirt /= wSum; wBed /= wSum; wSed /= wSum; wMead /= wSum;

        // Subtle boot-level tangent parallax micro-relief on close-up ground (< 18 m)
        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = length(toCam);
        vec2 pOffset = vec2(0.0);
        if (uParallaxStrength > 0.0005 && camDist < 18.0) {
          float pFade = 1.0 - smoothstep(8.0, 18.0, camDist);
          vec3 vDir = toCam / max(0.001, camDist);
          vec3 nPreview = mix(
            texture2D(uDirtNrm, vWorldPos.xz * 0.22).xyz * 2.0 - 1.0,
            texture2D(uAsphNrm, vWorldPos.xz * 0.28).xyz * 2.0 - 1.0,
            max(paving, wAsph)
          );
          pOffset = (vDir.xz / max(0.35, vDir.y)) * (nPreview.z * 0.5) * uParallaxStrength * pFade;
        }

        vec2 uvW = (vWorldPos.xz + pOffset) * 0.22;
        vec2 uvA = (vWorldPos.xz + pOffset) * 0.28;

        vec3 cAsph = sampleStochastic3(uAsph, uvA) * vec3(0.58, 0.59, 0.61);
        // Subtle worn foot/wheel tracks & cracked weathered edge along paved loop
        float trackA = exp(-pow((distToPath - uPavedHalfWidth * 0.42) / 0.38, 2.0));
        float trackB = exp(-pow((distToPath - uPavedHalfWidth * 0.78) / 0.28, 2.0));
        cAsph *= 1.0 - 0.09 * trackA - 0.07 * trackB;
        cAsph = mix(cAsph, cAsph * vec3(1.12, 1.08, 0.98), smoothstep(uPavedHalfWidth - 0.55, uPavedHalfWidth, distToPath));

        vec3 cDirt = sampleStochastic3(uDirt, uvW);
        vec3 cRock = (wBed > 0.08
          ? sampleTriplanar(uRock, vWorldPos, wn, 0.14)
          : sampleStochastic3(uRock, vWorldPos.xz * 0.14)) * (0.86 + 0.16 * sin(vWorldPos.y * 2.2));
        vec3 cSilt = sampleStochastic3(uSilt, uvW);
        vec3 cMead = sampleStochastic3(uMead, uvW);

        // Live Bay Area Calendar Season Meadow Grading
        float luma = dot(cMead, vec3(0.299, 0.587, 0.114));
        vec3 tintSummer = vec3(1.22, 1.06, 0.68);
        vec3 tintWinter = vec3(0.56, 0.96, 0.40);
        vec3 mulSummer  = vec3(1.58, 1.22, 0.61);
        vec3 mulWinter  = vec3(0.78, 1.34, 0.38);
        vec3 sTint = mix(tintSummer, tintWinter, uSeasonGreen);
        vec3 sMul  = mix(mulSummer, mulWinter, uSeasonGreen);
        cMead = mix(cMead, luma * sTint, 0.62) * sMul;

        float macro = 0.88 + 0.12 * sin(vWorldPos.x * 0.019 + vWorldPos.z * 0.007) * cos(vWorldPos.z * 0.023);
        vec3 col = (cAsph * wAsph + cDirt * wDirt + cRock * wBed + cSilt * wSed + cMead * wMead) * mix(macro, 1.0, wAsph);
        col = mix(col, cAsph, paving);

        float puddleMask = smoothstep(0.56, 0.82, sin(vWorldPos.x * 0.17 + vWorldPos.z * 0.11) * 0.5 + 0.5);
        float wetLocal = clamp(uWetness * (0.68 + 0.52 * puddleMask) + wSed * uWetness * 0.35 + wSed * 0.18, 0.0, 1.0);
        col = mix(col, pow(max(col, vec3(0.001)), vec3(1.52)) * 0.7, wetLocal * 0.78);
        diffuseColor.rgb = col;
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `
        #include <roughnessmap_fragment>
        vec2 mUVr = clamp((vWorldPos.xz + uHalfSize) / (uHalfSize * 2.0), 0.0, 1.0);
        vec4 spr = texture2D(uSplat, vec2(mUVr.x, 1.0 - mUVr.y));
        float distR = texture2D(uRoute, mUVr).r * ${DISTANCE_RANGE_M.toFixed(1)};
        float pavR = 1.0 - smoothstep(-0.18, 0.18, distR - uPavedHalfWidth);
        float asphSampleR = texture2D(uAsphRough, vWorldPos.xz * 0.28).r * 0.72 + 0.26;
        float baseRough = mix(0.94, 0.86, spr.b);
        baseRough = mix(baseRough, 0.91, spr.g);
        baseRough = mix(baseRough, asphSampleR, max(pavR, spr.r));
        float puddleR = smoothstep(0.52, 0.8, sin(vWorldPos.x * 0.17 + vWorldPos.z * 0.11) * 0.5 + 0.5);
        float wetAmtR = clamp(uWetness * (0.6 + 0.55 * puddleR) + spr.a * uWetness * 0.35, 0.0, 1.0);
        roughnessFactor = mix(baseRough, mix(0.28, 0.12, puddleR * max(pavR, spr.a)), wetAmtR);
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `
        vec2 mUVn = clamp((vWorldPos.xz + uHalfSize) / (uHalfSize * 2.0), 0.0, 1.0);
        vec4 spn = texture2D(uSplat, vec2(mUVn.x, 1.0 - mUVn.y));
        float distN = texture2D(uRoute, mUVn).r * ${DISTANCE_RANGE_M.toFixed(1)};
        float isA = max(1.0 - smoothstep(-0.18, 0.18, distN - uPavedHalfWidth), spn.r);
        vec3 wnn = normalize(vWorldNorm);
        float isRock = max(spn.b, clamp((0.88 - abs(wnn.y)) * 5.2, 0.0, 1.0));
        vec3 nD = texture2D(uDirtNrm, vWorldPos.xz * 0.22).xyz * 2.0 - 1.0;
        vec3 nM = texture2D(uMeadNrm, vWorldPos.xz * 0.24).xyz * 2.0 - 1.0;
        vec3 nA = texture2D(uAsphNrm, vWorldPos.xz * 0.28).xyz * 2.0 - 1.0;
        vec3 nR = sampleTriplanar(uRockNrm, vWorldPos, wnn, 0.16) * 2.0 - 1.0;
        vec3 nMix = mix(nM, nD, clamp(spn.g + 0.35, 0.0, 1.0));
        nMix = mix(nMix, nR, isRock);
        nMix = mix(nMix, nA, isA);
        // Flatten normal inside standing rain puddles for crisp sky reflection!
        float puddleN = smoothstep(0.62, 0.85, sin(vWorldPos.x * 0.17 + vWorldPos.z * 0.11) * 0.5 + 0.5) * uWetness * max(isA, spn.a);
        float nStrength = mix(0.32, 0.04, puddleN);
        normal = normalize(normal + vec3(nMix.x * nStrength, 0.0, nMix.y * nStrength));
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
