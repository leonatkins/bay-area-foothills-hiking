import * as THREE from 'three';
import { ResolvedLandmark, SurfaceKind, TrailDefinition } from '../types';
import { Noise2D } from '../utils/prng';
import { materialLibrary } from './materialLibrary';
import { getLiveBayAreaSeason } from '../weather/season';
import { DISTANCE_RANGE_M, trailDistances } from './trailDistance';

export interface TrailSample {
  t: number;
  x: number;
  z: number;
  rawY: number;
  tx: number;
  tz: number;
  cumDist: number;
}

export interface TrailQueryResult {
  dist: number;
  t: number;
  nearestX: number;
  nearestZ: number;
  rawY: number;
  tx: number;
  tz: number;
}

export interface BridgeFootprint {
  x: number;
  z: number;
  radius: number;
}

export class TrailTerrain {
  public readonly trail: TrailDefinition;
  public readonly worldHalfSize = 235;
  public readonly curve: THREE.CatmullRomCurve3;
  public readonly samples: TrailSample[] = [];
  public readonly totalCurveLength: number;
  public readonly landmarks: ResolvedLandmark[] = [];
  public readonly waterLevels: { x: number; z: number; rx: number; rz: number; rot: number; y: number }[] = [];
  public readonly bridges: BridgeFootprint[] = [];

  private readonly noise: Noise2D;
  private readonly detailNoise: Noise2D;
  private readonly minTrailRawY: number;
  private readonly maxTrailRawY: number;

  private terrainMat: THREE.MeshStandardMaterial | null = null;
  private waterNormalTex: THREE.CanvasTexture | null = null;

  constructor(trail: TrailDefinition) {
    this.trail = trail;
    this.noise = new Noise2D(trail.seed);
    this.detailNoise = new Noise2D(trail.seed ^ 0x5a5a5a);

    const pts = trail.waypoints.map(([x, z]) => new THREE.Vector3(x, 0, z));
    this.curve = new THREE.CatmullRomCurve3(pts, trail.isLoop, 'catmullrom', 0.5);

    const sampleCount = 320;
    let cumDist = 0;
    let prevX = 0;
    let prevZ = 0;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i <= sampleCount; i++) {
      const t = i / sampleCount;
      const p = this.curve.getPointAt(t);
      const tan = this.curve.getTangentAt(t);
      const len = Math.hypot(tan.x, tan.z) || 1;
      if (i > 0) cumDist += Math.hypot(p.x - prevX, p.z - prevZ);
      const ry = this.getRawHeight(p.x, p.z);
      if (ry < minY) minY = ry;
      if (ry > maxY) maxY = ry;
      this.samples.push({
        t,
        x: p.x,
        z: p.z,
        rawY: ry,
        tx: tan.x / len,
        tz: tan.z / len,
        cumDist,
      });
      prevX = p.x;
      prevZ = p.z;
    }
    this.totalCurveLength = cumDist;
    this.minTrailRawY = minY;
    this.maxTrailRawY = maxY;

    if (trail.waterFeatures) {
      for (const wf of trail.waterFeatures) {
        const centerH = this.getRawHeight(wf.x, wf.z);
        this.waterLevels.push({
          x: wf.x,
          z: wf.z,
          rx: wf.radiusX,
          rz: wf.radiusZ,
          rot: wf.rotation ?? 0,
          y: centerH + wf.waterLevelOffset,
        });
      }
    }

    for (const lm of trail.landmarks) {
      const clampedT = Math.max(0, Math.min(0.9999, lm.t));
      const p = this.curve.getPointAt(clampedT);
      const tan = this.curve.getTangentAt(clampedT);
      const tLen = Math.hypot(tan.x, tan.z) || 1;
      const tx = tan.x / tLen;
      const tz = tan.z / tLen;
      const rx = -tz;
      const rz = tx;

      const teleY = this.getHeight(p.x, p.z);
      const offset = lm.propOffset ?? 5;
      const propX = p.x + rx * offset;
      const propZ = p.z + rz * offset;
      const propY = this.getHeight(propX, propZ);

      if (lm.kind === 'bridge') {
        this.bridges.push({ x: propX, z: propZ, radius: 4.2 });
      }

      this.landmarks.push({
        def: lm,
        teleportPos: { x: p.x, y: teleY, z: p.z },
        propPos: { x: propX, y: propY, z: propZ },
        tangent: { x: tx, z: tz },
        mileMarker: clampedT * trail.distanceMiles,
        elevationFt: this.heightToElevationFt(teleY),
      });
    }
  }

  public getRawHeight(x: number, z: number): number {
    const t = this.trail;
    let h = x * t.slopeX + z * t.slopeZ;

    for (const hill of t.hills) {
      const dx = x - hill.x;
      const dz = z - hill.z;
      const d2 = dx * dx + dz * dz;
      const r2 = hill.radius * hill.radius;
      if (d2 < r2 * 4.5) {
        h += hill.height * Math.exp(-d2 / (r2 * 0.65));
      }
    }

    const nx = x * t.noiseScale;
    const nz = z * t.noiseScale;
    h += this.noise.fbm(nx, nz, 4, 2.05, 0.5) * t.noiseAmplitude;
    h += (this.detailNoise.ridged(nx * 0.55, nz * 0.55, 2) - 0.5) * (t.noiseAmplitude * 0.32);
    return h;
  }

  public queryTrail(x: number, z: number): TrailQueryResult {
    let bestDistSq = Infinity;
    let bestX = 0;
    let bestZ = 0;
    let bestT = 0;
    let bestRawY = 0;
    let bestTx = 1;
    let bestTz = 0;

    const samples = this.samples;
    const count = samples.length - 1;
    for (let i = 0; i < count; i++) {
      const a = samples[i];
      const b = samples[i + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const abLenSq = abx * abx + abz * abz;
      let u = 0;
      if (abLenSq > 1e-6) {
        u = ((x - a.x) * abx + (z - a.z) * abz) / abLenSq;
        if (u < 0) u = 0;
        else if (u > 1) u = 1;
      }
      const px = a.x + abx * u;
      const pz = a.z + abz * u;
      const dx = x - px;
      const dz = z - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestX = px;
        bestZ = pz;
        bestT = a.t + (b.t - a.t) * u;
        bestRawY = a.rawY + (b.rawY - a.rawY) * u;
        bestTx = a.tx + (b.tx - a.tx) * u;
        bestTz = a.tz + (b.tz - a.tz) * u;
      }
    }

    const tLen = Math.hypot(bestTx, bestTz) || 1;
    return {
      dist: Math.sqrt(bestDistSq),
      t: bestT,
      nearestX: bestX,
      nearestZ: bestZ,
      rawY: bestRawY,
      tx: bestTx / tLen,
      tz: bestTz / tLen,
    };
  }

  public getHeight(x: number, z: number): number {
    const raw = this.getRawHeight(x, z);
    const q = this.queryTrail(x, z);
    const halfW = this.trail.biome.trailWidth * 0.55;
    const blendOuter = halfW + 4.8;
    if (q.dist >= blendOuter) return raw;
    if (q.dist <= halfW) return q.rawY;
    const u = (q.dist - halfW) / (blendOuter - halfW);
    const smooth = u * u * (3 - 2 * u);
    return q.rawY * (1 - smooth) + raw * smooth;
  }

  public getNormal(x: number, z: number): THREE.Vector3 {
    const eps = 1.2;
    const hL = this.getHeight(x - eps, z);
    const hR = this.getHeight(x + eps, z);
    const hD = this.getHeight(x, z - eps);
    const hU = this.getHeight(x, z + eps);
    return new THREE.Vector3(hL - hR, 2 * eps, hD - hU).normalize();
  }

  public getSurfaceAt(x: number, z: number): SurfaceKind {
    for (const br of this.bridges) {
      if (Math.hypot(x - br.x, z - br.z) <= br.radius) {
        return 'wood';
      }
    }
    const q = this.queryTrail(x, z);
    if (q.dist <= this.trail.biome.trailWidth * 0.72) {
      return this.trail.biome.trailSurface;
    }
    return 'grass';
  }

  public isNearWater(x: number, z: number, dist = 26): boolean {
    for (const w of this.waterLevels) {
      const d = Math.hypot(x - w.x, z - w.z) - Math.max(w.rx, w.rz);
      if (d < dist) return true;
    }
    for (const br of this.bridges) {
      if (Math.hypot(x - br.x, z - br.z) < dist) return true;
    }
    return false;
  }

  public isInsideWater(x: number, z: number, margin = 0): boolean {
    for (const w of this.waterLevels) {
      const dx = x - w.x;
      const dz = z - w.z;
      const c = Math.cos(-w.rot);
      const s = Math.sin(-w.rot);
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      const rx = w.rx + margin;
      const rz = w.rz + margin;
      if ((lx * lx) / (rx * rx) + (lz * lz) / (rz * rz) <= 1.0) return true;
    }
    return false;
  }

  public heightToElevationFt(y: number): number {
    const span = Math.max(4, this.maxTrailRawY - this.minTrailRawY);
    const feetPerUnit = this.trail.elevationGainFt / span;
    return Math.round(this.trail.baseElevationFt + (y - this.minTrailRawY) * feetPerUnit);
  }

  public metersToDisplayMiles(meters: number): number {
    if (this.totalCurveLength <= 0) return 0;
    return (meters / this.totalCurveLength) * this.trail.distanceMiles;
  }

  public updateAtmosphereEffects(dt: number, isWet: boolean): void {
    if (this.terrainMat) {
      const targetRough = isWet ? 0.5 : 0.94;
      this.terrainMat.roughness += (targetRough - this.terrainMat.roughness) * Math.min(1, dt * 1.5);
    }
    if (this.waterNormalTex) {
      this.waterNormalTex.offset.x = (this.waterNormalTex.offset.x + dt * 0.03) % 1;
      this.waterNormalTex.offset.y = (this.waterNormalTex.offset.y + dt * 0.02) % 1;
    }
  }

  public get material(): THREE.MeshStandardMaterial | null {
    return this.terrainMat;
  }

  /**
   * Builds smooth high-res PBR terrain with true multi-surface splatting:
   * - Vertex attribute `aSplat` (r = trail surface mask, g = rock/slope mask, b = grassy hillside mask)
   * - Custom fragment shader blending dedicated 512x512 trail dirt/asphalt/duff, woven grass, and stratified rock!
   */
  public buildMeshes(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'TerrainGroup';

    const size = this.worldHalfSize * 2;
    const segments = 200;
    const geo = new THREE.PlaneGeometry(size, size, segments, segments);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const count = pos.count;
    const colors = new Float32Array(count * 3);
    const splat = new Float32Array(count * 3); // x: trailWeight, y: rockWeight, z: meadowWeight

    const biome = this.trail.biome;
    const cLow = new THREE.Color(biome.groundLow);
    const cMid = new THREE.Color(biome.groundMid);
    const cHigh = new THREE.Color(biome.groundHigh);
    const cRock = new THREE.Color(biome.rockColor);
    const tmp = new THREE.Color();

    let minY = Infinity;
    let maxY = -Infinity;
    const trailDists = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const q = this.queryTrail(x, z);
      trailDists[i] = q.dist;

      const raw = this.getRawHeight(x, z);
      const halfW = biome.trailWidth * 0.55;
      const blendOuter = halfW + 4.8;
      let y = raw;
      if (q.dist <= halfW) y = q.rawY;
      else if (q.dist < blendOuter) {
        const u = (q.dist - halfW) / (blendOuter - halfW);
        const smooth = u * u * (3 - 2 * u);
        y = q.rawY * (1 - smooth) + raw * smooth;
      }

      pos.setY(i, y);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    geo.computeVertexNormals();
    const normals = geo.attributes.normal as THREE.BufferAttribute;
    const spanY = Math.max(1, maxY - minY);

    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const ny = normals.getY(i);
      const tNorm = Math.max(0, Math.min(1, (y - minY) / spanY));
      const patch = this.detailNoise.sample(x * 0.032, z * 0.032) * 0.14;

      if (tNorm < 0.5) {
        tmp.copy(cLow).lerp(cMid, Math.max(0, Math.min(1, tNorm * 2 + patch)));
      } else {
        tmp.copy(cMid).lerp(cHigh, Math.max(0, Math.min(1, (tNorm - 0.5) * 2 + patch)));
      }

      const rockW = Math.max(0, Math.min(1, (0.92 - ny) * 5.6));
      if (rockW > 0.02) {
        tmp.lerp(cRock, rockW * 0.55);
      }

      // Keep vertex colors purely as hillside ground/rock biome tint (NO coarse 2.35 m trail smearing!)
      const shade = 1 + this.detailNoise.sample(x * 0.11, z * 0.11) * 0.09;
      tmp.multiplyScalar(shade);

      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;

      const dist = trailDists[i];
      splat[i * 3] = dist < biome.trailWidth ? 1 : 0;
      splat[i * 3 + 1] = rockW;
      splat[i * 3 + 2] = Math.max(0, 1 - rockW);
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aSplat', new THREE.BufferAttribute(splat, 3));

    // High-res 1024×1024 per-pixel SDF trail distance texture (0.46 m/texel linear SDF -> crisp jagged edges!)
    const trailDistTex = trailDistances(this.samples, size, 1024);

    // Pick authentic trail surface PBR (crisp pebble dirt, cracked asphalt, or dark moist redwood duff!)
    const isRedwoodDuff = biome.trailSurface === 'redwood-duff' || biome.id === 'redwood-canyon';
    const isPaved = biome.trailSurface === 'paved';
    const trailPBR = isPaved
      ? materialLibrary.getAsphalt()
      : isRedwoodDuff
      ? materialLibrary.getRedwoodDuff()
      : materialLibrary.getTrailDirt();
    const grassPBR = materialLibrary.getGrassGround();
    const rockPBR = materialLibrary.getStone();

    this.terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: grassPBR.map,
      normalMap: grassPBR.normalMap,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: grassPBR.roughnessMap,
      roughness: 0.94,
      metalness: 0.02,
      flatShading: false,
    });

    const origDispose = this.terrainMat.dispose.bind(this.terrainMat);
    this.terrainMat.dispose = () => {
      trailDistTex.dispose();
      origDispose();
    };

    const trailHalfW = biome.trailWidth * 0.5;
    const halfSizeM = this.worldHalfSize;

    this.terrainMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTrailMap = { value: trailPBR.map };
      shader.uniforms.uTrailNormal = { value: trailPBR.normalMap };
      shader.uniforms.uGrassMap = { value: grassPBR.map };
      shader.uniforms.uGrassNormal = { value: grassPBR.normalMap };
      shader.uniforms.uRockMap = { value: rockPBR.map };
      shader.uniforms.uRockNormal = { value: rockPBR.normalMap };
      shader.uniforms.uTrailDist = { value: trailDistTex };
      shader.uniforms.uSeasonGreen = { value: getLiveBayAreaSeason().greenness };
      shader.uniforms.uHalfSize = { value: halfSizeM };
      shader.uniforms.uTrailHalfW = { value: trailHalfW };
      shader.uniforms.uIsRedwoodDuff = { value: isRedwoodDuff ? 1.0 : 0.0 };
      shader.uniforms.uIsPaved = { value: isPaved ? 1.0 : 0.0 };

      shader.vertexShader =
        `attribute vec3 aSplat;\nvarying vec3 vSplat;\nvarying vec3 vWorldPos;\n` +
        shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        vSplat = aSplat;
        vec4 wp = modelMatrix * vec4(transformed, 1.0);
        vWorldPos = wp.xyz;
        `
      );

      shader.fragmentShader =
        `
        uniform sampler2D uTrailMap;
        uniform sampler2D uTrailNormal;
        uniform sampler2D uGrassMap;
        uniform sampler2D uGrassNormal;
        uniform sampler2D uRockMap;
        uniform sampler2D uRockNormal;
        uniform sampler2D uTrailDist;
        uniform float uSeasonGreen;
        uniform float uHalfSize;
        uniform float uTrailHalfW;
        uniform float uIsRedwoodDuff;
        uniform float uIsPaved;
        varying vec3 vSplat;
        varying vec3 vWorldPos;

        float trHash(vec2 p) {
          vec3 a = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
          a += dot(a, a.yzx + 33.33);
          return fract((a.x + a.y) * a.z);
        }
        float trNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(trHash(i), trHash(i + vec2(1.0, 0.0)), f.x),
            mix(trHash(i + vec2(0.0, 1.0)), trHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        vec2 trRot37(vec2 p) {
          return vec2(0.8 * p.x - 0.6 * p.y, 0.6 * p.x + 0.8 * p.y);
        }
        ` + shader.fragmentShader;

      // Defer multi-surface splatting until after #include <color_fragment> so vertex colors only tint hillsides
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `// World-space SDF trail & multi-frequency surface splatting applied after color_fragment`
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
        #include <color_fragment>
        vec2 trMuv = clamp((vWorldPos.xz + uHalfSize) / (uHalfSize * 2.0), 0.001, 0.999);
        float trDistM = texture2D(uTrailDist, trMuv).r * ${DISTANCE_RANGE_M.toFixed(1)};

        // Irregular rocky/gravelly dirt-to-grass edge breakup (zero smooth linear border!)
        float trBreakup =
          (trNoise(vWorldPos.xz * 0.92) - 0.5) * 0.54 +
          (trNoise(vWorldPos.xz * 2.85) - 0.5) * 0.28 +
          (trNoise(vWorldPos.xz * 7.6) - 0.5) * 0.14 +
          (trNoise(vWorldPos.xz * 18.0) - 0.5) * 0.06;
        float trClump = trNoise(vWorldPos.xz * 4.4);
        float trSoft = clamp(0.06 + fwidth(trDistM) * 0.45, 0.06, 0.42);
        float trEdgeDist = trDistM + trBreakup;
        float trTrailMask = 1.0 - smoothstep(uTrailHalfW - trSoft, uTrailHalfW + trSoft + 0.12, trEdgeDist);
        // Scattered clumpy dirt/gravel patches spilling organically into outer grass verge
        float trSpillZone =
          smoothstep(uTrailHalfW - 0.28, uTrailHalfW + 0.05, trEdgeDist) *
          (1.0 - smoothstep(uTrailHalfW + 0.18, uTrailHalfW + 1.05, trEdgeDist));
        float trShoulder = trSpillZone * smoothstep(0.28, 0.74, trClump + (1.0 - trSpillZone) * 0.2);

        // 3-octave world-space micro-gravel/pebble/needle detail right underfoot (crisp closeup!)
        vec2 uvT1 = vWorldPos.xz * 0.36;
        vec2 uvT2 = trRot37(vWorldPos.xz) * 1.28;
        vec2 uvT3 = vWorldPos.xz * 2.65;
        vec3 colT1 = texture2D(uTrailMap, uvT1).rgb;
        vec3 colT2 = texture2D(uTrailMap, uvT2).rgb;
        vec3 colT3 = texture2D(uTrailMap, uvT3).rgb;
        float pebbleGrit =
          (trNoise(vWorldPos.xz * 17.0) - 0.5) * 0.22 +
          (trNoise(vWorldPos.xz * 38.0) - 0.5) * 0.15;
        float macroDirt = 0.87 + 0.26 * trNoise(vWorldPos.xz * 0.15);
        vec3 colTrail = mix(colT1, colT1 * (0.44 + colT2 * 1.10), 0.65);
        colTrail = mix(colTrail, colTrail * (0.58 + colT3 * 0.84), 0.42) * (1.0 + pebbleGrit) * macroDirt;

        // Subtle wheel/boot dual-track ruts + rain-erosion rills on fire roads vs damp redwood duff
        float trRNorm = trDistM / max(0.55, uTrailHalfW);
        float trTrackVar = 0.70 + 0.30 * trNoise(vWorldPos.xz * 0.21);
        float trDualRut = exp(-pow((trRNorm - 0.47) / 0.18, 2.0)) * trTrackVar * (1.0 - uIsRedwoodDuff) * (1.0 - uIsPaved);
        float trCenterCrown = exp(-pow(trRNorm / 0.21, 2.0)) * (1.0 - uIsRedwoodDuff) * (1.0 - uIsPaved);
        // Subtle meandering rain-erosion drainage rills on sloped dirt fire roads
        vec2 rillCoord = trRot37(vWorldPos.xz * vec2(0.45, 0.14)) + vec2(trNoise(vWorldPos.xz * 0.7) * 0.55, 0.0);
        float trRainRill = smoothstep(0.08, 0.0, abs(fract(rillCoord.x * 1.15) - 0.5)) * (1.0 - uIsRedwoodDuff) * (1.0 - uIsPaved) * smoothstep(0.35, 0.82, trNoise(vWorldPos.xz * 0.28));
        float trDuffBoot = exp(-pow(trRNorm / 0.48, 2.0)) * uIsRedwoodDuff;
        float trDuffRim = smoothstep(0.36, 0.94, trRNorm) * uIsRedwoodDuff;

        // Dirt/gravel: darker compacted dual tracks + rain-erosion rills + pebble-strewn crown & edges
        colTrail *= mix(1.0, 0.76, trDualRut);
        colTrail *= mix(1.0, 0.78, trRainRill * 0.65);
        colTrail = mix(colTrail, colTrail * vec3(1.08, 1.05, 0.96), trCenterCrown * 0.46);
        // Redwood duff: dark moist packed central earth flanked by deep cinnamon-umber fallen needles
        colTrail *= mix(1.0, 0.74, trDuffBoot);
        colTrail = mix(colTrail, colTrail * vec3(0.92, 0.76, 0.62), trDuffRim * 0.45);
        // Crisp scattered Franciscan gravel cobbles & chert stones along crown and outer edges
        float cobbleA = smoothstep(0.62, 0.80, trNoise(vWorldPos.xz * 12.5)) * (1.0 - uIsPaved);
        float stoneSpeck = smoothstep(0.64, 0.82, trNoise(vWorldPos.xz * 24.0)) * (1.0 - uIsPaved);
        float darkPebble = smoothstep(0.72, 0.88, trNoise(trRot37(vWorldPos.xz) * 28.0)) * (1.0 - uIsPaved);
        float edgeRocky = smoothstep(0.58, 1.05, trRNorm);
        colTrail = mix(colTrail, colTrail * vec3(1.26, 1.21, 1.12), max(stoneSpeck, cobbleA * 0.85) * (0.36 + 0.46 * max(trCenterCrown, edgeRocky)) * (1.0 - uIsRedwoodDuff));
        colTrail = mix(colTrail, colTrail * vec3(0.54, 0.51, 0.46), darkPebble * (0.44 + 0.25 * edgeRocky) * (1.0 - uIsRedwoodDuff));

        // Hillside grass & Franciscan rock vs deep moist reddish-brown redwood needle-duff canyon floor!
        vec2 uvG1 = vWorldPos.xz * 0.15;
        vec2 uvG2 = trRot37(vWorldPos.xz) * 0.48;
        vec3 colGrass = mix(texture2D(uGrassMap, uvG1).rgb, texture2D(uGrassMap, uvG2).rgb, 0.35);
        vec2 uvR1 = vWorldPos.xz * 0.11;
        vec2 uvR2 = trRot37(vWorldPos.xz) * 0.34;
        vec3 colRock = mix(texture2D(uRockMap, uvR1).rgb, texture2D(uRockMap, uvR2).rgb, 0.42);
        float hillMacro = 0.88 + 0.22 * trNoise(vWorldPos.xz * 0.055);
        float rockW = clamp(vSplat.y, 0.0, 1.0);
        vec3 openGrass = mix(colGrass * vec3(1.12, 0.96, 0.68), colGrass * vec3(0.68, 1.08, 0.56), smoothstep(0.18, 0.72, uSeasonGreen));
        vec3 openHillCol = diffuseColor.rgb * mix(openGrass, colRock, rockW) * hillMacro;

        // Deep moist dark reddish-brown redwood needle duff floor (NOT a sunny green lawn!)
        float duffPatch = trNoise(vWorldPos.xz * 0.24);
        float mossPocket = smoothstep(0.64, 0.86, trNoise(vWorldPos.xz * 0.38 + 3.1));
        vec3 redwoodDuffBase = mix(colT1, colT1 * (0.55 + colT2 * 0.92), 0.58) * vec3(0.76, 0.62, 0.52) * (0.82 + 0.28 * duffPatch);
        vec3 redwoodMoss = colGrass * vec3(0.12, 0.22, 0.10);
        vec3 redwoodFloorCol = mix(redwoodDuffBase, redwoodMoss, mossPocket * 0.45);
        redwoodFloorCol = mix(redwoodFloorCol, colRock * vec3(0.44, 0.42, 0.38), rockW * 0.78);
        vec3 hillCol = mix(openHillCol, redwoodFloorCol, uIsRedwoodDuff);

        // Rough rocky/gravelly shoulder breakup where loose cobbles & bare earth encroach into grass
        vec3 gravelRim = mix(colTrail * vec3(0.90, 0.86, 0.79), colRock * vec3(0.86, 0.83, 0.76), max(stoneSpeck, cobbleA) * 0.68);
        vec3 groundCol = mix(hillCol, gravelRim, trShoulder);
        diffuseColor.rgb = mix(groundCol, colTrail, trTrailMask);
        `
      );

      // Crisp 3-octave gravel/pebble/cobble/needle normal micro-bump + dual-track & rain-erosion rut beveling
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `
        vec2 nMuv = clamp((vWorldPos.xz + uHalfSize) / (uHalfSize * 2.0), 0.002, 0.998);
        float nDist = texture2D(uTrailDist, nMuv).r * ${DISTANCE_RANGE_M.toFixed(1)};
        float nMask = 1.0 - smoothstep(uTrailHalfW - 0.15, uTrailHalfW + 0.55, nDist);
        float nRockW = clamp(vSplat.y, 0.0, 1.0);

        vec3 tN1 = texture2D(uTrailNormal, vWorldPos.xz * 0.36).xyz * 2.0 - 1.0;
        vec3 tN2 = texture2D(uTrailNormal, trRot37(vWorldPos.xz) * 1.28).xyz * 2.0 - 1.0;
        vec3 tN3 = texture2D(uTrailNormal, vWorldPos.xz * 2.65).xyz * 2.0 - 1.0;
        vec2 trailN = (tN1.xy * 0.62 + tN2.xy * 0.68 + tN3.xy * 0.62) * normalScale;

        vec3 gN = texture2D(uGrassNormal, vWorldPos.xz * 0.22).xyz * 2.0 - 1.0;
        vec3 rN = texture2D(uRockNormal, vWorldPos.xz * 0.14).xyz * 2.0 - 1.0;
        vec2 hillBaseN = mix(gN.xy * 0.72, tN1.xy * 0.95, uIsRedwoodDuff);
        vec2 hillN = mix(hillBaseN, rN.xy * 1.24, nRockW) * normalScale;

        // Cross-rut bevel tilt along fire-road dual wheel/boot tracks + subtle rain-erosion rill slope
        vec2 rutTilt = vec2(0.0);
        if (nMask > 0.05 && uIsRedwoodDuff < 0.5 && uIsPaved < 0.5) {
          float stepUv = 0.65 / (uHalfSize * 2.0);
          float dR = texture2D(uTrailDist, clamp(nMuv + vec2(stepUv, 0.0), 0.001, 0.999)).r * ${DISTANCE_RANGE_M.toFixed(1)};
          float dU = texture2D(uTrailDist, clamp(nMuv + vec2(0.0, stepUv), 0.001, 0.999)).r * ${DISTANCE_RANGE_M.toFixed(1)};
          vec2 grad = vec2(dR - nDist, dU - nDist);
          float gLen = length(grad);
          if (gLen > 0.001) {
            float rn = nDist / max(0.55, uTrailHalfW);
            float rutSlope = -((rn - 0.47) / 0.036) * exp(-pow((rn - 0.47) / 0.19, 2.0));
            rutTilt = (grad / gLen) * clamp(rutSlope, -1.0, 1.0) * 0.22 * nMask;
          }
          // Subtle rain-erosion cross-rill normal groove
          vec2 rillP = trRot37(vWorldPos.xz * vec2(0.45, 0.14)) + vec2(trNoise(vWorldPos.xz * 0.7) * 0.55, 0.0);
          float rillFrac = fract(rillP.x * 1.15) - 0.5;
          float rillTilt = sign(rillFrac) * smoothstep(0.09, 0.015, abs(rillFrac)) * smoothstep(0.35, 0.82, trNoise(vWorldPos.xz * 0.28));
          rutTilt += vec2(0.8, -0.6) * rillTilt * 0.15 * nMask;
        }

        vec2 finalN = mix(hillN * 0.36, trailN * 0.68, nMask) + rutTilt;
        normal = normalize(normal + (viewMatrix * vec4(finalN.x, 0.0, finalN.y, 0.0)).xyz);
        `
      );
    };

    const terrainMesh = new THREE.Mesh(geo, this.terrainMat);
    terrainMesh.receiveShadow = true;
    group.add(terrainMesh);

    const distant = this.buildDistantHorizon(minY);
    group.add(distant);

    this.waterNormalTex = materialLibrary.getWaterNormal();
    for (const w of this.waterLevels) {
      const waterGeo = new THREE.CircleGeometry(1, 36);
      waterGeo.rotateX(-Math.PI / 2);
      const waterMat = new THREE.MeshStandardMaterial({
        color: 0x2c5c72,
        normalMap: this.waterNormalTex,
        normalScale: new THREE.Vector2(0.32, 0.32),
        roughness: 0.14,
        metalness: 0.35,
        transparent: true,
        opacity: 0.9,
      });
      const waterMesh = new THREE.Mesh(waterGeo, waterMat);
      waterMesh.position.set(w.x, w.y, w.z);
      waterMesh.scale.set(w.rx, 1, w.rz);
      waterMesh.rotation.y = w.rot;
      waterMesh.receiveShadow = true;
      group.add(waterMesh);
    }

    return group;
  }

  private buildDistantHorizon(baseMinY: number): THREE.Mesh {
    const half = this.worldHalfSize - 1.5;
    const outerR = 720;
    const radialSegs = 96;
    const ringSegs = 14;

    const vertices: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    const biome = this.trail.biome;
    const cNear = new THREE.Color(biome.groundMid);
    const cFar = new THREE.Color(biome.fogColor).lerp(new THREE.Color(0x7c92a6), 0.28);
    const tmp = new THREE.Color();

    const bayRad =
      this.trail.bayDirectionDeg !== undefined
        ? THREE.MathUtils.degToRad(this.trail.bayDirectionDeg)
        : null;
    const oceanRad =
      this.trail.oceanDirectionDeg !== undefined
        ? THREE.MathUtils.degToRad(this.trail.oceanDirectionDeg)
        : null;

    for (let r = 0; r <= ringSegs; r++) {
      const f = r / ringSegs;
      const smoothF = f * f * (3 - 2 * f);
      for (let a = 0; a <= radialSegs; a++) {
        const theta = (a / radialSegs) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);

        const sqScale = half / Math.max(Math.abs(cosT), Math.abs(sinT), 1e-4);
        const sx = cosT * sqScale;
        const sz = sinT * sqScale;

        const ox = cosT * outerR;
        const oz = sinT * outerR;

        const x = sx + (ox - sx) * (f * f * 0.45 + f * 0.55);
        const z = sz + (oz - sz) * (f * f * 0.45 + f * 0.55);

        const edgeH = this.getHeight(sx, sz);
        let y: number;
        if (r === 0) {
          y = edgeH - 0.15;
        } else {
          const ridge = this.noise.fbm(x * 0.0036, z * 0.0036, 3) * 58 + 18;
          const bearing = Math.atan2(x, -z);
          let waterBasinDip = 0;
          if (bayRad !== null) {
            const align = Math.cos(bearing - bayRad);
            if (align > 0.45) waterBasinDip -= (align - 0.45) * 95;
          }
          if (oceanRad !== null) {
            const align = Math.cos(bearing - oceanRad);
            if (align > 0.45) waterBasinDip -= (align - 0.45) * 105;
          }

          const farH =
            baseMinY + 6 + (ridge + waterBasinDip) * Math.sin(Math.min(1, f * 1.05) * Math.PI * 0.88);
          y = edgeH * (1 - smoothF) + farH * smoothF;
        }

        vertices.push(x, y, z);
        tmp.copy(cNear).lerp(cFar, Math.min(1, f * 1.15));
        colors.push(tmp.r, tmp.g, tmp.b);
      }
    }

    const row = radialSegs + 1;
    for (let r = 0; r < ringSegs; r++) {
      for (let a = 0; a < radialSegs; a++) {
        const i0 = r * row + a;
        const i1 = i0 + 1;
        const i2 = i0 + row;
        const i3 = i2 + 1;
        indices.push(i0, i1, i2);
        indices.push(i1, i3, i2);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.0,
      flatShading: false,
    });

    return new THREE.Mesh(geo, mat);
  }
}
