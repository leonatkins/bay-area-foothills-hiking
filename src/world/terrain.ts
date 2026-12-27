import * as THREE from 'three';
import { ResolvedLandmark, TrailDefinition } from '../types';
import { Noise2D } from '../utils/prng';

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

export class TrailTerrain {
  public readonly trail: TrailDefinition;
  public readonly worldHalfSize = 235;
  public readonly curve: THREE.CatmullRomCurve3;
  public readonly samples: TrailSample[] = [];
  public readonly totalCurveLength: number;
  public readonly landmarks: ResolvedLandmark[] = [];
  public readonly waterLevels: { x: number; z: number; rx: number; rz: number; rot: number; y: number }[] = [];

  private readonly noise: Noise2D;
  private readonly detailNoise: Noise2D;
  private readonly minTrailRawY: number;
  private readonly maxTrailRawY: number;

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
      if (i > 0) {
        cumDist += Math.hypot(p.x - prevX, p.z - prevZ);
      }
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

    // Resolve water features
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

    // Resolve landmarks
    for (const lm of trail.landmarks) {
      const clampedT = Math.max(0, Math.min(0.9999, lm.t));
      const p = this.curve.getPointAt(clampedT);
      const tan = this.curve.getTangentAt(clampedT);
      const tLen = Math.hypot(tan.x, tan.z) || 1;
      const tx = tan.x / tLen;
      const tz = tan.z / tLen;
      // Right vector perpendicular to tangent
      const rx = -tz;
      const rz = tx;

      const teleY = this.getHeight(p.x, p.z);
      const offset = lm.propOffset ?? 5;
      const propX = p.x + rx * offset;
      const propZ = p.z + rz * offset;
      const propY = this.getHeight(propX, propZ);

      const mileMarker = clampedT * trail.distanceMiles;
      const elevationFt = this.heightToElevationFt(teleY);

      this.landmarks.push({
        def: lm,
        teleportPos: { x: p.x, y: teleY, z: p.z },
        propPos: { x: propX, y: propY, z: propZ },
        tangent: { x: tx, z: tz },
        mileMarker,
        elevationFt,
      });
    }
  }

  /** Analytical base terrain before trail grading */
  public getRawHeight(x: number, z: number): number {
    const t = this.trail;
    let h = x * t.slopeX + z * t.slopeZ;

    // Macro hills & valleys
    for (const hill of t.hills) {
      const dx = x - hill.x;
      const dz = z - hill.z;
      const d2 = dx * dx + dz * dz;
      const r2 = hill.radius * hill.radius;
      if (d2 < r2 * 4.5) {
        h += hill.height * Math.exp(-d2 / (r2 * 0.65));
      }
    }

    // Rolling Bay Area foothill fBm + slight ridge character
    const nx = x * t.noiseScale;
    const nz = z * t.noiseScale;
    h += this.noise.fbm(nx, nz, 4, 2.05, 0.5) * t.noiseAmplitude;
    h += (this.detailNoise.ridged(nx * 0.55, nz * 0.55, 2) - 0.5) * (t.noiseAmplitude * 0.32);

    return h;
  }

  /** Fast nearest-point query against the sampled trail polyline */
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

  /** Final terrain height including smooth trail grading */
  public getHeight(x: number, z: number): number {
    const raw = this.getRawHeight(x, z);
    const q = this.queryTrail(x, z);
    const halfW = this.trail.biome.trailWidth * 0.55;
    const blendOuter = halfW + 4.8;

    if (q.dist >= blendOuter) {
      return raw;
    }
    if (q.dist <= halfW) {
      return q.rawY;
    }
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
      if ((lx * lx) / (rx * rx) + (lz * lz) / (rz * rz) <= 1.0) {
        return true;
      }
    }
    return false;
  }

  public heightToElevationFt(y: number): number {
    // Normalize trail elevation span cleanly to [baseElevationFt .. baseElevationFt + elevationGainFt]
    const span = Math.max(4, this.maxTrailRawY - this.minTrailRawY);
    const feetPerUnit = this.trail.elevationGainFt / span;
    return Math.round(this.trail.baseElevationFt + (y - this.minTrailRawY) * feetPerUnit);
  }

  public metersToDisplayMiles(meters: number): number {
    if (this.totalCurveLength <= 0) return 0;
    return (meters / this.totalCurveLength) * this.trail.distanceMiles;
  }

  /** Builds the vertex-colored terrain mesh + distant horizon hills + water meshes */
  public buildMeshes(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'TerrainGroup';

    const size = this.worldHalfSize * 2;
    const segments = 176;
    const geo = new THREE.PlaneGeometry(size, size, segments, segments);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const count = pos.count;
    const colors = new Float32Array(count * 3);

    const biome = this.trail.biome;
    const cLow = new THREE.Color(biome.groundLow);
    const cMid = new THREE.Color(biome.groundMid);
    const cHigh = new THREE.Color(biome.groundHigh);
    const cRock = new THREE.Color(biome.rockColor);
    const cTrail = new THREE.Color(biome.trailColor);
    const cTrailEdge = new THREE.Color(biome.trailEdgeColor);
    const tmp = new THREE.Color();

    // First pass: set heights and find min/max Y for color ramp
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
      if (q.dist <= halfW) {
        y = q.rawY;
      } else if (q.dist < blendOuter) {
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
    const halfW = biome.trailWidth * 0.52;
    const shoulderW = biome.trailWidth * 0.98;

    // Second pass: vertex colors (grassland elevation ramp + rocky slopes + carved trail ribbon)
    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const ny = normals.getY(i);
      const tNorm = Math.max(0, Math.min(1, (y - minY) / spanY));
      const patch = this.detailNoise.sample(x * 0.032, z * 0.032) * 0.12;

      if (tNorm < 0.5) {
        tmp.copy(cLow).lerp(cMid, Math.max(0, Math.min(1, tNorm * 2 + patch)));
      } else {
        tmp.copy(cMid).lerp(cHigh, Math.max(0, Math.min(1, (tNorm - 0.5) * 2 + patch)));
      }

      // Exposed hillside rock on steeper slopes
      const slopeFactor = Math.max(0, Math.min(1, (0.93 - ny) * 5.0));
      if (slopeFactor > 0.02) {
        tmp.lerp(cRock, slopeFactor * 0.65);
      }

      // Subtle micro-variation
      const shade = 1 + this.detailNoise.sample(x * 0.09, z * 0.09) * 0.07;
      tmp.multiplyScalar(shade);

      // Trail surface coloring
      const dist = trailDists[i];
      if (dist < shoulderW) {
        if (dist <= halfW) {
          const micro = 1 + this.detailNoise.sample(x * 0.18, z * 0.18) * 0.045;
          tmp.copy(cTrail).multiplyScalar(micro);
          // Subtle pale painted center or compacted crown on paved Dish Trail
          if (biome.trailSurface === 'paved' && dist < 0.45) {
            tmp.lerp(new THREE.Color(0x9a9c99), 0.25);
          }
        } else {
          const u = (dist - halfW) / (shoulderW - halfW);
          const edgeCol = cTrail.clone().lerp(cTrailEdge, 0.55);
          tmp.copy(edgeCol).lerp(tmp, u * u * (3 - 2 * u));
        }
      }

      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.02,
      flatShading: true,
    });

    const terrainMesh = new THREE.Mesh(geo, mat);
    terrainMesh.receiveShadow = true;
    terrainMesh.castShadow = false;
    group.add(terrainMesh);

    // Distant Bay Area Foothills Horizon Ring (seamless fade into fog)
    const distant = this.buildDistantHorizon(minY);
    group.add(distant);

    // Water features (lakes/ponds)
    for (const w of this.waterLevels) {
      const waterGeo = new THREE.CircleGeometry(1, 28);
      waterGeo.rotateX(-Math.PI / 2);
      const waterMat = new THREE.MeshStandardMaterial({
        color: 0x3b768f,
        roughness: 0.18,
        metalness: 0.22,
        transparent: true,
        opacity: 0.88,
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
    // Square-to-circle seamless skirt matching the exact terrain square perimeter at r=0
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

    for (let r = 0; r <= ringSegs; r++) {
      const f = r / ringSegs;
      const smoothF = f * f * (3 - 2 * f);
      for (let a = 0; a <= radialSegs; a++) {
        const theta = (a / radialSegs) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);

        // Exact point on the square perimeter of the terrain mesh
        const sqScale = half / Math.max(Math.abs(cosT), Math.abs(sinT), 1e-4);
        const sx = cosT * sqScale;
        const sz = sinT * sqScale;

        // Outer circular horizon point
        const ox = cosT * outerR;
        const oz = sinT * outerR;

        const x = sx + (ox - sx) * (f * f * 0.45 + f * 0.55);
        const z = sz + (oz - sz) * (f * f * 0.45 + f * 0.55);

        const edgeH = this.getHeight(sx, sz);
        let y: number;
        if (r === 0) {
          y = edgeH - 0.15;
        } else {
          const ridge = this.noise.fbm(x * 0.0036, z * 0.0036, 3) * 62 + 22;
          const bayDip = Math.cos(theta - 0.4) > 0.35 ? -24 * Math.cos(theta - 0.4) : 0;
          const farH = baseMinY + 10 + (ridge + bayDip) * Math.sin(Math.min(1, f * 1.05) * Math.PI * 0.85);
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
        // Winding order with upward (+Y) face normals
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
      roughness: 1.0,
      metalness: 0.0,
      flatShading: true,
    });

    return new THREE.Mesh(geo, mat);
  }
}
