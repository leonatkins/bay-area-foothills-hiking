import * as THREE from 'three';
import { Noise2D, SeededRandom } from '../utils/prng';
import { getLiveBayAreaSeason } from '../weather/season';
import type { GraphicsQuality, LiveWeatherSnapshot } from '../types';
import type { RealHeightmapTerrain } from './realTerrain';

const CELL = 8;
const settings = {
  battery: { radius: 9, density: 2 },
  low: { radius: 13, density: 3 },
  medium: { radius: 18, density: 5 },
  high: { radius: 24, density: 7 },
  ultra: { radius: 32, density: 9 },
};

// Curved ribbons narrow to a single point. Darken the crowded base of each
// clump and bend the lighting normals upwards for transmitted sunlight.
function oatTuft(seed: number) {
  const rng = new SeededRandom(seed);
  const vertices: number[] = [], colors: number[] = [], normals: number[] = [], indices: number[] = [];
  for (let i = 0; i < 12; i++) {
    const angle = i * 2.39996 + rng.range(-0.22, 0.22);
    const dx = Math.cos(angle), dz = Math.sin(angle);
    const height = rng.range(0.19, 0.56), reach = rng.range(0.07, 0.27);
    const width = rng.range(0.004, 0.012);
    const root = rng.range(0.01, 0.12);
    const base = vertices.length / 3;
    const shade = rng.range(0.75, 1.2);
    for (const t of [0, 0.55, 1]) {
      for (const side of t === 1 ? [0] : [-1, 1]) {
        const d = root + reach * t * t;
        const w = width * side * (1 - t * 0.65);
        vertices.push(dx * d - dz * w, height * t - 0.045, dz * d + dx * w);
        colors.push(shade * (0.32 + t * 0.96), shade * (0.36 + t * 0.82), shade * (0.29 + t * 0.56));
        normals.push(dx * 0.35, 0.94, dz * 0.35);
      }
    }
    indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3, base + 2, base + 3, base + 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return geometry;
}

// Recreate nearby cells from world coordinates. A cell's first seeds are
// identical at every preset. The radius fade ends before its cell is removed.
export class Meadow {
  readonly group = new THREE.Group();
  private readonly cells = new Map<string, THREE.InstancedMesh>();
  private readonly geometry: THREE.BufferGeometry;
  private readonly material = new THREE.MeshStandardMaterial({
    roughness: 0.93, vertexColors: true, side: THREE.DoubleSide,
  });
  private readonly wind = { value: new THREE.Vector2() };
  private readonly time = { value: 0 };
  private readonly radius = { value: 0 };
  private readonly cover: Noise2D;
  private readonly season = getLiveBayAreaSeason().greenness;
  private lastCell = '';

  constructor(private terrain: RealHeightmapTerrain, private quality: GraphicsQuality) {
    this.cover = new Noise2D(terrain.trail.seed);
    this.geometry = oatTuft(terrain.trail.seed);
    this.radius.value = settings[quality].radius;
    this.material.onBeforeCompile = shader => {
      shader.uniforms.meadowWind = this.wind;
      shader.uniforms.meadowTime = this.time;
      shader.uniforms.meadowRadius = this.radius;
      shader.vertexShader = `
        uniform vec2 meadowWind;
        uniform float meadowTime;
        uniform float meadowRadius;
      ` + shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vec2 root = instanceMatrix[3].xz;
        vec2 delta = root - cameraPosition.xz;
        float dist = length(delta);
        float gust = sin(dot(root, vec2(0.51, 0.31)) - meadowTime * 2.1)
                   + 0.42 * sin(dot(root, vec2(1.4, -0.7)) - meadowTime * 3.2);
        vec2 push = delta / max(dist, 0.001) * (1.0 - smoothstep(0.1, 0.52, dist));
        vec2 bend = meadowWind * (0.48 + 0.35 * gust) + push * 0.62;
        float tip = max(position.y, 0.0);
        vec2 localBend = vec2(dot(bend, instanceMatrix[0].xz), dot(bend, instanceMatrix[2].xz));
        transformed.xz += localBend * tip * tip;
        transformed.y -= dot(push, push) * 0.52 * tip;
        transformed *= 1.0 - smoothstep(meadowRadius * 0.63, meadowRadius, dist);
      `);
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', `
        #include <normal_fragment_begin>
        normal *= faceDirection;
      `);
    };
  }

  private grow(x: number, z: number) {
    const count = settings[this.quality].density * CELL * CELL;
    const rng = new SeededRandom(this.terrain.trail.seed ^ Math.imul(x, 73856093) ^ Math.imul(z, 19349663));
    const tile = new THREE.InstancedMesh(this.geometry, this.material, count);
    const matrix = new THREE.Matrix4(), scale = new THREE.Vector3(), color = new THREE.Color();
    const straw = new THREE.Color(0xd9b568), green = new THREE.Color(0x79923b);
    let n = 0;
    for (let i = 0; i < count; i++) {
      const px = (x + rng.next()) * CELL, pz = (z + rng.next()) * CELL;
      const edge = this.terrain.distanceToPaving(px, pz);
      if (edge < 0.25) continue;
      const patch = this.cover.sample(px / 6, pz / 6);
      if (rng.next() > 0.85 + patch * 0.7) continue;
      const size = rng.range(0.67, 1.22) * (0.92 + patch * 0.45) * Math.min(1, edge * 0.7);
      const y = this.terrain.meshHeight(px, pz);
      matrix.makeRotationY(rng.range(0, Math.PI * 2)).scale(scale.setScalar(size));
      matrix.setPosition(px, y, pz);
      tile.setMatrixAt(n, matrix);
      color.copy(straw).lerp(green, THREE.MathUtils.clamp(this.season + patch * 0.52 + rng.range(-0.16, 0.16), 0, 1));
      tile.setColorAt(n++, color.multiplyScalar(rng.range(0.72, 1.1)));
    }
    tile.count = n;
    tile.receiveShadow = true;
    tile.computeBoundingSphere();
    if (tile.boundingSphere) tile.boundingSphere.radius += 1;
    return tile;
  }

  update(playerX: number, playerZ: number, elapsed: number, weather: LiveWeatherSnapshot) {
    const bearing = THREE.MathUtils.degToRad(weather.windDirectionDeg);
    this.wind.value.set(-Math.sin(bearing), Math.cos(bearing)).multiplyScalar(Math.min(1, weather.windMph / 17));
    this.time.value = elapsed;
    const x = Math.floor(playerX / CELL), z = Math.floor(playerZ / CELL);
    if (this.lastCell === x + ',' + z) return;
    this.lastCell = x + ',' + z;
    const r = Math.ceil(this.radius.value / CELL);
    const keep = new Set<string>();
    for (let i = -r; i <= r; i++) {
      for (let j = -r; j <= r; j++) {
        const key = (x + i) + ',' + (z + j);
        keep.add(key);
        if (this.cells.has(key)) continue;
        const tile = this.grow(x + i, z + j);
        this.cells.set(key, tile);
        this.group.add(tile);
      }
    }
    for (const [key, tile] of this.cells) {
      if (!keep.has(key)) {
        tile.removeFromParent();
        tile.dispose();
        this.cells.delete(key);
      }
    }
  }

  private clear() {
    this.group.clear();
    for (const tile of this.cells.values()) tile.dispose();
    this.cells.clear();
    this.lastCell = '';
  }

  setQuality(quality: GraphicsQuality) {
    if (this.quality === quality) return;
    this.clear();
    this.quality = quality;
    this.radius.value = settings[quality].radius;
  }

  dispose() {
    this.clear();
    this.geometry.dispose();
    this.material.dispose();
  }
}
