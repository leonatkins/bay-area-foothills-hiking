import * as THREE from 'three';
import { Noise2D, SeededRandom } from '../utils/prng';
import { TrailDefinition } from '../types';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

function tileNoise(noise: Noise2D, u: number, v: number, freq: number): number {
  const a = u * Math.PI * 2;
  const b = v * Math.PI * 2;
  const n1 = noise.fbm(Math.cos(a) * freq + 10, Math.sin(a) * freq + Math.cos(b) * freq, 4);
  const n2 = noise.fbm(Math.sin(b) * freq - 10, Math.cos(b) * freq + Math.sin(a) * freq, 4);
  return (n1 + n2) * 0.5;
}

function buildTileablePBR(
  size: number,
  seed: number,
  heightFn: (u: number, v: number, noise: Noise2D, rng: SeededRandom) => number,
  colorFn: (h: number, u: number, v: number, noise: Noise2D, rng: SeededRandom) => [number, number, number, number],
  normalStrength = 2.6,
  repeat = 1
): PBRTextureSet {
  const noise = new Noise2D(seed);
  const rng = new SeededRandom(seed ^ 0x9e3779b9);

  const heights = new Float32Array(size * size);
  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = size;
  diffCanvas.height = size;
  const dCtx = diffCanvas.getContext('2d')!;
  const dImg = dCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const h = heightFn(u, v, noise, rng);
      heights[y * size + x] = h;
      const [r, g, b, rough] = colorFn(h, u, v, noise, rng);
      const idx = (y * size + x) * 4;
      dImg.data[idx] = Math.max(0, Math.min(255, Math.round(r)));
      dImg.data[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      dImg.data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      dImg.data[idx + 3] = 255;

      const rv = Math.max(0, Math.min(255, Math.round(rough * 255)));
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }
  dCtx.putImageData(dImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const normCanvas = document.createElement('canvas');
  normCanvas.width = size;
  normCanvas.height = size;
  const nCtx = normCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(size, size);
  const sampleH = (x: number, y: number) =>
    heights[((y + size) % size) * size + ((x + size) % size)];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sampleH(x - 1, y - 1);
      const t = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const l = sampleH(x - 1, y);
      const r = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const b = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * normalStrength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * normalStrength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      nImg.data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const configure = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat, repeat);
    tex.anisotropy = 8;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: configure(diffCanvas, true),
    normalMap: configure(normCanvas, false),
    roughnessMap: configure(roughCanvas, false),
  };
}

class MaterialLibrary {
  private dirtPBR: PBRTextureSet | null = null;
  private asphaltPBR: PBRTextureSet | null = null;
  private duffPBR: PBRTextureSet | null = null;
  private grassGroundPBR: PBRTextureSet | null = null;
  private rockPBR: PBRTextureSet | null = null;
  private oakBark: PBRTextureSet | null = null;
  private redwoodBark: PBRTextureSet | null = null;
  private cedarWood: PBRTextureSet | null = null;
  private shingleRoof: PBRTextureSet | null = null;
  private brickWall: PBRTextureSet | null = null;
  private corrugatedMetal: PBRTextureSet | null = null;
  private paper: PBRTextureSet | null = null;
  private canvasFabric: PBRTextureSet | null = null;
  private leather: PBRTextureSet | null = null;
  private skinPBR: PBRTextureSet | null = null;
  private waterNormal: THREE.CanvasTexture | null = null;

  // Botanical alpha-tested leaf, frond, grass, and flower textures
  private oakLeafCluster: THREE.CanvasTexture | null = null;
  private redwoodFrond: THREE.CanvasTexture | null = null;
  private chaparralSprig: THREE.CanvasTexture | null = null;
  private swordFern: THREE.CanvasTexture | null = null;
  private grassBlades: THREE.CanvasTexture | null = null;
  private wildflowerPoppy: THREE.CanvasTexture | null = null;
  private wildflowerLupine: THREE.CanvasTexture | null = null;

  /** Realistic California packed trail dirt with crisp Franciscan gravel, clods, dusty grit & pebbles */
  public getTrailDirt(): PBRTextureSet {
    if (this.dirtPBR) return this.dirtPBR;
    const pebbleRng = new SeededRandom(1101);
    const gridN = 16;
    type Pebble = { u: number; v: number; r: number; h: number; shade: number };
    const buckets: Pebble[][] = Array.from({ length: gridN * gridN }, () => []);
    for (let i = 0; i < 360; i++) {
      const p: Pebble = {
        u: pebbleRng.next(),
        v: pebbleRng.next(),
        r: pebbleRng.range(0.0028, 0.0115),
        h: pebbleRng.range(0.14, 0.34),
        shade: pebbleRng.range(-18, 22),
      };
      const gx = Math.floor(p.u * gridN) % gridN;
      const gy = Math.floor(p.v * gridN) % gridN;
      buckets[gy * gridN + gx].push(p);
    }

    this.dirtPBR = buildTileablePBR(
      512,
      4101,
      (u, v, n, rng) => {
        const clod = tileNoise(n, u, v, 3.6) * 0.28 + tileNoise(n, u, v, 11.5) * 0.22;
        const micro = tileNoise(n, u + 0.41, v + 0.23, 26.0) * 0.14;
        const crackVal = Math.abs(tileNoise(n, u * 1.25 + 0.18, v * 1.25 + 0.61, 4.8));
        const crack = crackVal < 0.022 ? -(0.022 - crackVal) * 10.5 : 0;
        const grit = (rng.next() - 0.5) * 0.2;
        let pebbleBoost = 0;
        const gx0 = Math.floor(u * gridN) % gridN;
        const gy0 = Math.floor(v * gridN) % gridN;
        for (let oy = -1; oy <= 1; oy++) {
          const by = (gy0 + oy + gridN) % gridN;
          for (let ox = -1; ox <= 1; ox++) {
            const bx = (gx0 + ox + gridN) % gridN;
            const cell = buckets[by * gridN + bx];
            for (let i = 0; i < cell.length; i++) {
              const p = cell[i];
              let du = Math.abs(u - p.u);
              let dv = Math.abs(v - p.v);
              if (du > 0.5) du = 1 - du;
              if (dv > 0.5) dv = 1 - dv;
              const d = Math.hypot(du, dv);
              if (d < p.r) {
                const dome = Math.cos((d / p.r) * Math.PI * 0.5);
                pebbleBoost = Math.max(pebbleBoost, dome * p.h);
              }
            }
          }
        }
        return 0.47 + clod + micro + crack + grit + pebbleBoost;
      },
      (h, u, v, n, rng) => {
        const t = Math.max(0, Math.min(1, h));
        const dust = tileNoise(n, u + 0.3, v + 0.1, 3.8) * 16;
        const fine = (rng.next() - 0.5) * 14;
        // Crisp California hardpack clay-loam & grey-tan chert gravel pebbles (no bright dots)
        const isStone = t > 0.74;
        const isCrevice = t < 0.24;
        let r = (isStone ? 142 : 134) + (t - 0.5) * 58 + dust + fine;
        let g = (isStone ? 131 : 110) + (t - 0.5) * 48 + dust * 0.85 + fine * 0.9;
        let b = (isStone ? 115 : 81) + (t - 0.5) * 38 + dust * 0.7 + fine * 0.8;
        if (isCrevice) {
          r *= 0.76;
          g *= 0.74;
          b *= 0.72;
        }
        return [r, g, b, isStone ? 0.82 : 0.95];
      },
      4.2,
      1
    );
    return this.dirtPBR;
  }

  /** Weathered Stanford Dish asphalt tarmac with fine stone aggregate & hairline cracks */
  public getAsphalt(): PBRTextureSet {
    if (this.asphaltPBR) return this.asphaltPBR;
    this.asphaltPBR = buildTileablePBR(
      512,
      4202,
      (u, v, n, rng) => {
        const tar = tileNoise(n, u, v, 4.5) * 0.18;
        const agg = (rng.next() - 0.5) * 0.32;
        const crackVal = Math.abs(tileNoise(n, u * 1.4, v * 1.4, 2.4));
        const crack = crackVal < 0.014 ? -0.45 : 0;
        return 0.55 + tar + agg + crack;
      },
      (h) => {
        const t = Math.max(0, Math.min(1, h));
        const base = 72 + t * 56;
        return [base, base * 1.01, base * 1.04, 0.86 + (1 - t) * 0.12];
      },
      3.0,
      1
    );
    return this.asphaltPBR;
  }

  /** Dark moist redwood canyon floor duff: matted reddish-brown fallen needles, bark chips & damp humus */
  public getRedwoodDuff(): PBRTextureSet {
    if (this.duffPBR) return this.duffPBR;
    const chipRng = new SeededRandom(4319);
    const gridN = 16;
    type NeedleChip = { u: number; v: number; ca: number; sa: number; len: number; wid: number; h: number };
    const buckets: NeedleChip[][] = Array.from({ length: gridN * gridN }, () => []);
    for (let i = 0; i < 680; i++) {
      const a = chipRng.range(0, Math.PI * 2);
      const isTwig = i % 9 === 0;
      const item: NeedleChip = {
        u: chipRng.next(),
        v: chipRng.next(),
        ca: Math.cos(a),
        sa: Math.sin(a),
        len: isTwig ? chipRng.range(0.018, 0.042) : chipRng.range(0.011, 0.026),
        wid: isTwig ? chipRng.range(0.0026, 0.005) : chipRng.range(0.0014, 0.0028),
        h: isTwig ? chipRng.range(0.22, 0.36) : chipRng.range(0.14, 0.28),
      };
      const gx = Math.floor(item.u * gridN) % gridN;
      const gy = Math.floor(item.v * gridN) % gridN;
      buckets[gy * gridN + gx].push(item);
    }

    this.duffPBR = buildTileablePBR(
      512,
      4303,
      (u, v, n, rng) => {
        const humus = tileNoise(n, u, v, 4.5) * 0.26 + tileNoise(n, u + 0.3, v + 0.7, 13.0) * 0.14;
        // Crisscrossing matted needle bed micro-relief
        const n1 = Math.sin((u * 52 + v * 22) + tileNoise(n, u, v, 7.0) * 5.0) * 0.09;
        const n2 = Math.sin((v * 58 - u * 27) + tileNoise(n, v, u, 8.0) * 5.0) * 0.09;
        let needleH = 0;
        const gx0 = Math.floor(u * gridN) % gridN;
        const gy0 = Math.floor(v * gridN) % gridN;
        for (let oy = -1; oy <= 1; oy++) {
          const by = (gy0 + oy + gridN) % gridN;
          for (let ox = -1; ox <= 1; ox++) {
            const bx = (gx0 + ox + gridN) % gridN;
            const cell = buckets[by * gridN + bx];
            for (let i = 0; i < cell.length; i++) {
              const c = cell[i];
              let du = u - c.u;
              let dv = v - c.v;
              if (du > 0.5) du -= 1;
              else if (du < -0.5) du += 1;
              if (dv > 0.5) dv -= 1;
              else if (dv < -0.5) dv += 1;
              const along = Math.abs(du * c.ca + dv * c.sa);
              if (along > c.len) continue;
              const across = Math.abs(-du * c.sa + dv * c.ca);
              if (across > c.wid) continue;
              const ridge = (1 - across / c.wid) * (1 - 0.65 * (along / c.len));
              needleH = Math.max(needleH, ridge * c.h);
            }
          }
        }
        return 0.42 + humus + n1 + n2 + needleH + (rng.next() - 0.5) * 0.14;
      },
      (h, u, v, n) => {
        const t = Math.max(0, Math.min(1, h));
        const damp = tileNoise(n, u + 0.5, v + 0.2, 3.2);
        const isNeedle = t > 0.62;
        const moistureDark = damp > 0.12 ? 0.84 : 1.0;
        // Deep moist mahogany-umber humus with fallen cinnamon-brown redwood needles & bark chips
        const r = ((isNeedle ? 78 : 42) + t * (isNeedle ? 46 : 36)) * moistureDark;
        const g = ((isNeedle ? 44 : 27) + t * (isNeedle ? 28 : 22)) * moistureDark;
        const b = ((isNeedle ? 27 : 18) + t * (isNeedle ? 18 : 14)) * moistureDark;
        return [r, g, b, damp > 0.15 ? 0.84 : 0.94];
      },
      4.6,
      1
    );
    return this.duffPBR;
  }

  /** Woven dry California golden grass & meadow soil surface */
  public getGrassGround(): PBRTextureSet {
    if (this.grassGroundPBR) return this.grassGroundPBR;
    this.grassGroundPBR = buildTileablePBR(
      512,
      4404,
      (u, v, n, rng) => {
        const clump = tileNoise(n, u, v, 4.0) * 0.3;
        const straw =
          Math.sin(u * 60 + tileNoise(n, u, v, 5.5) * 7.0) * 0.14 +
          Math.sin(v * 52 - tileNoise(n, v, u, 5.0) * 6.0) * 0.14;
        return 0.5 + clump + straw + (rng.next() - 0.5) * 0.22;
      },
      (h) => {
        // Near-neutral warm straw luminance so biome vertex colors tint golden vs green naturally!
        const t = Math.max(0, Math.min(1, h));
        const r = 188 + t * 58;
        const g = 184 + t * 56;
        const b = 166 + t * 50;
        return [r, g, b, 0.9 + (1 - t) * 0.08];
      },
      3.2,
      1
    );
    return this.grassGroundPBR;
  }

  /** Stratified angular Franciscan chert & weathered sandstone with deep fracture crevices, rust-ochre veins & sage lichen */
  public getStone(): PBRTextureSet {
    if (this.rockPBR) return this.rockPBR;
    this.rockPBR = buildTileablePBR(
      512,
      8505,
      (u, v, n, rng) => {
        // Domain-warped oblique Franciscan chert cleavage fractures + angular mineral plates (zero horizontal rings!)
        const wU = u + tileNoise(n, u + 0.11, v + 0.43, 2.6) * 0.14;
        const wV = v + tileNoise(n, u + 0.67, v + 0.19, 2.6) * 0.14;
        // Steep oblique fracture planes & cross-joint crevices
        const crackA = Math.abs(tileNoise(n, wU * 1.35 + wV * 0.58, wV * 1.15 - wU * 0.52, 3.6));
        const crackB = Math.abs(tileNoise(n, wU * 0.72 - wV * 0.96, wV * 0.82 + wU * 0.74, 6.8));
        const obliqueSeam = Math.abs(tileNoise(n, wU * 1.9 + wV * 1.05, wV * 0.7 - wU * 0.4, 4.8));
        const crevice =
          (crackA < 0.062 ? -(0.062 - crackA) * 8.4 : 0) +
          (crackB < 0.044 ? -(0.044 - crackB) * 7.0 : 0) +
          (obliqueSeam < 0.036 ? -(0.036 - obliqueSeam) * 5.2 : 0);
        const plates = tileNoise(n, wU, wV, 4.0) * 0.34;
        const grain = tileNoise(n, u + 0.25, v + 0.71, 14.0) * 0.20 + tileNoise(n, u + 0.6, v + 0.1, 28.0) * 0.10;
        return 0.52 + plates + grain + crevice + (rng.next() - 0.5) * 0.11;
      },
      (h, u, v, n, rng) => {
        const t = Math.max(0, Math.min(1, h));
        const mineral = tileNoise(n, u + 0.33, v + 0.58, 3.4);
        const rustVein = Math.max(0, tileNoise(n, u * 1.4 + v * 0.5 + 0.81, v * 1.2 - u * 0.4 + 0.27, 4.2));
        // Richer, grounded weathered grey-tan Franciscan sandstone & chert (no washed-out pale grey!)
        let r = 68 + t * 72 + mineral * 16 + rustVein * 34;
        let g = 65 + t * 65 + mineral * 12 + rustVein * 14;
        let b = 59 + t * 56 + mineral * 9 - rustVein * 6;

        // Deep shadowed charcoal-umber fracture crevices for bold rocky relief
        if (t < 0.36) {
          const dark = 0.34 + (t / 0.36) * 0.66;
          r *= dark;
          g *= dark;
          b *= dark;
        }

        // Authentic Bay Area olive-sage & pale yellow-sage crustose lichen colonies on upper weathered rock
        const lichenField =
          tileNoise(n, u + 0.57, v + 0.23, 3.8) + tileNoise(n, u + 0.14, v + 0.79, 9.8) * 0.44;
        if (lichenField > 0.22 && t > 0.38) {
          const lw = Math.min(1, (lichenField - 0.22) * 3.0) * 0.76;
          const warm = tileNoise(n, u + 0.8, v + 0.4, 6.0) > 0.05;
          const lr = (warm ? 136 : 118) + (rng.next() - 0.5) * 16;
          const lg = (warm ? 144 : 132) + (rng.next() - 0.5) * 16;
          const lb = (warm ? 94 : 96) + (rng.next() - 0.5) * 14;
          r = r * (1 - lw) + lr * lw;
          g = g * (1 - lw) + lg * lw;
          b = b * (1 - lw) + lb * lw;
        }

        return [r, g, b, 0.86 + (1 - t) * 0.12];
      },
      5.4,
      1
    );
    return this.rockPBR;
  }

  public getTerrainDetail(): PBRTextureSet {
    return this.getGrassGround();
  }

  public getOakBark(): PBRTextureSet {
    if (this.oakBark) return this.oakBark;
    this.oakBark = buildTileablePBR(
      512,
      5202,
      (u, v, n, rng) => {
        const furrow = Math.sin(u * Math.PI * 26 + tileNoise(n, u, v * 0.5, 3.0) * 5.5) * 0.38;
        const plates = tileNoise(n, u * 1.2, v * 0.4, 7.0) * 0.34;
        return 0.5 + furrow + plates + (rng.next() - 0.5) * 0.12;
      },
      (h) => {
        const t = Math.max(0, Math.min(1, h));
        return [58 + t * 60, 48 + t * 48, 38 + t * 34, 0.9 + (1 - t) * 0.08];
      },
      4.5,
      2
    );
    return this.oakBark;
  }

  /** Deep weathered cinnamon-umber fibrous vertical Coast Redwood bark with uneven interlaced ridges & mossy streaks */
  public getRedwoodBark(): PBRTextureSet {
    if (this.redwoodBark) return this.redwoodBark;
    this.redwoodBark = buildTileablePBR(
      512,
      6303,
      (u, v, n, rng) => {
        // Uneven organic splitting/rejoining fibrous redwood bark ridges (zero uniform vertical stripes!)
        const warp = tileNoise(n, u * 1.4, v * 0.22, 2.9) * 0.14 + tileNoise(n, u * 3.1, v * 0.45, 5.4) * 0.04;
        const ridgeA = Math.abs(tileNoise(n, (u + warp) * 1.9, v * 0.17, 4.6));
        const ridgeB = Math.abs(tileNoise(n, (u - warp * 0.8 + 0.41) * 3.6, v * 0.25, 8.2));
        const broadPlate = tileNoise(n, u * 1.3 + 0.2, v * 0.3, 3.2) * 0.22;
        const shapedA = Math.pow(Math.min(1, ridgeA * 1.95), 0.56);
        const shapedB = Math.pow(Math.min(1, ridgeB * 1.85), 0.68);
        const stringy = tileNoise(n, u * 9.0 + warp * 2.4, v * 0.58, 15.0) * 0.18;
        const crossBreak = tileNoise(n, u * 2.2, v * 1.35, 5.2) * 0.11;
        return 0.10 + shapedA * 0.50 + shapedB * 0.24 + broadPlate + stringy + crossBreak + (rng.next() - 0.5) * 0.09;
      },
      (h, u, v, n) => {
        const t = Math.max(0, Math.min(1, h));
        const weather = tileNoise(n, u + 0.29, v * 0.32 + 0.61, 3.4);
        // Deep charcoal-umber crevices (#20130c) -> rich cinnamon-umber -> sun-weathered fibrous crests
        let r = 28 + t * 86 + weather * 10;
        let g = 17 + t * 50 + weather * 7;
        let b = 12 + t * 35 + weather * 7;

        // Weathered cinnamon-grey fiber highlight on outer exposed bark ridges
        if (t > 0.66) {
          const pat = Math.min(1, (t - 0.66) * 2.6) * 0.34;
          r = r * (1 - pat) + 118 * pat;
          g = g * (1 - pat) + 96 * pat;
          b = b * (1 - pat) + 84 * pat;
        }

        // Damp coastal mossy grey-green streaks along shaded crevices
        const moss =
          tileNoise(n, u + 0.44, v * 0.24 + 0.17, 3.5) + tileNoise(n, u * 2.3, v * 0.48, 8.2) * 0.34;
        if (moss > 0.23) {
          const mw = Math.min(1, (moss - 0.23) * 2.7) * (t < 0.68 ? 0.64 : 0.32);
          r = r * (1 - mw) + 64 * mw;
          g = g * (1 - mw) + 80 * mw;
          b = b * (1 - mw) + 56 * mw;
        }

        return [r, g, b, 0.92 + (1 - t) * 0.06];
      },
      6.5,
      1
    );
    return this.redwoodBark;
  }

  public getCedarWood(): PBRTextureSet {
    if (this.cedarWood) return this.cedarWood;
    this.cedarWood = buildTileablePBR(
      512,
      7404,
      (u, v, n, rng) => {
        const plankSeam = Math.abs(((v * 6) % 1) - 0.5) > 0.47 ? -0.45 : 0;
        const grain = Math.sin(v * Math.PI * 52 + tileNoise(n, u * 0.35, v, 3.2) * 5.0) * 0.22;
        return 0.55 + grain + plankSeam + (rng.next() - 0.5) * 0.08;
      },
      (h, _u, v) => {
        const t = Math.max(0, Math.min(1, h));
        const plankTone = ((Math.floor(v * 6) * 37) % 17) - 8;
        return [
          96 + t * 62 + plankTone,
          68 + t * 44 + plankTone * 0.8,
          44 + t * 30 + plankTone * 0.5,
          0.82 + (1 - t) * 0.15,
        ];
      },
      3.2,
      2
    );
    return this.cedarWood;
  }

  /** Weathered cedar wood shingles for barns & park kiosks */
  public getShingleRoof(): PBRTextureSet {
    if (this.shingleRoof) return this.shingleRoof;
    this.shingleRoof = buildTileablePBR(
      512,
      7505,
      (u, v, n, rng) => {
        const row = Math.floor(v * 10);
        const rowFrac = (v * 10) % 1;
        const colU = (u * 12 + (row % 2) * 0.5) % 1;
        const seamH = rowFrac < 0.09 ? -0.42 : 0;
        const seamV = colU < 0.05 ? -0.3 : 0;
        const grain = Math.sin(u * 110 + tileNoise(n, u, v, 4.0) * 3.0) * 0.1;
        return 0.5 + rowFrac * 0.22 + seamH + seamV + grain + (rng.next() - 0.5) * 0.08;
      },
      (h, u, v) => {
        const t = Math.max(0, Math.min(1, h));
        const row = Math.floor(v * 10);
        const col = Math.floor((u * 12 + (row % 2) * 0.5) % 12);
        const vary = (((row * 31 + col * 17) % 23) - 11) * 1.4;
        return [78 + t * 38 + vary, 68 + t * 34 + vary, 58 + t * 28 + vary, 0.9];
      },
      3.6,
      3
    );
    return this.shingleRoof;
  }

  /** Historic weathered brick & mortar for Almaden Quicksilver mine furnace ruins */
  public getBrickWall(): PBRTextureSet {
    if (this.brickWall) return this.brickWall;
    this.brickWall = buildTileablePBR(
      512,
      7606,
      (u, v, n, rng) => {
        const row = Math.floor(v * 12);
        const rf = (v * 12) % 1;
        const cf = (u * 6 + (row % 2) * 0.5) % 1;
        const mortar = rf < 0.11 || cf < 0.06;
        const grit = tileNoise(n, u, v, 8.0) * 0.16 + (rng.next() - 0.5) * 0.12;
        return (mortar ? 0.18 : 0.72) + grit;
      },
      (h, u, v) => {
        const row = Math.floor(v * 12);
        const rf = (v * 12) % 1;
        const cf = (u * 6 + (row % 2) * 0.5) % 1;
        const mortar = rf < 0.11 || cf < 0.06;
        const t = Math.max(0, Math.min(1, h));
        if (mortar) return [158 + t * 24, 148 + t * 22, 132 + t * 20, 0.96];
        const col = Math.floor((u * 6 + (row % 2) * 0.5) % 6);
        const vary = (((row * 19 + col * 29) % 27) - 13) * 1.6;
        return [142 + t * 44 + vary, 68 + t * 26 + vary * 0.5, 50 + t * 20 + vary * 0.4, 0.88];
      },
      4.0,
      3
    );
    return this.brickWall;
  }

  /** Corrugated galvanized siding for summit radio/control huts */
  public getCorrugatedMetal(): PBRTextureSet {
    if (this.corrugatedMetal) return this.corrugatedMetal;
    this.corrugatedMetal = buildTileablePBR(
      256,
      7707,
      (u, v, n) => 0.5 + Math.sin(u * Math.PI * 36) * 0.36 + tileNoise(n, u, v, 5.0) * 0.08,
      (h) => {
        const t = Math.max(0, Math.min(1, h));
        const c = 152 + t * 48;
        return [c, c * 1.01, c * 1.03, 0.45 + (1 - t) * 0.25];
      },
      3.8,
      3
    );
    return this.corrugatedMetal;
  }

  /** Realistic tactile rag paper with linen fibers and authentic fold creases */
  public getPaper(): PBRTextureSet {
    if (this.paper) return this.paper;
    this.paper = buildTileablePBR(
      512,
      9606,
      (u, v, n, rng) => {
        const fiber =
          tileNoise(n, u, v, 14.0) * 0.12 +
          Math.sin(u * 140 + v * 35) * 0.03 +
          (rng.next() - 0.5) * 0.14;
        const fold1 = Math.exp(-Math.pow((u - 0.333) * 34, 2)) * -0.32;
        const fold2 = Math.exp(-Math.pow((u - 0.667) * 34, 2)) * 0.28;
        const foldH = Math.exp(-Math.pow((v - 0.5) * 34, 2)) * -0.3;
        return 0.55 + fiber + fold1 + fold2 + foldH;
      },
      (h) => {
        const t = Math.max(0, Math.min(1, h));
        return [230 + t * 22, 221 + t * 22, 198 + t * 20, 0.94];
      },
      2.1,
      1
    );
    return this.paper;
  }

  /** Realistic woven canvas backpack fabric */
  public getCanvasFabric(): PBRTextureSet {
    if (this.canvasFabric) return this.canvasFabric;
    this.canvasFabric = buildTileablePBR(
      256,
      9707,
      (u, v, _n, rng) => {
        const weave = (Math.sin(u * Math.PI * 96) * Math.sin(v * Math.PI * 96)) * 0.24;
        return 0.5 + weave + (rng.next() - 0.5) * 0.08;
      },
      (h) => {
        const t = Math.max(0, Math.min(1, h));
        return [74 + t * 34, 88 + t * 32, 66 + t * 26, 0.92];
      },
      2.6,
      6
    );
    return this.canvasFabric;
  }

  /** Pebbled saddle leather for Journal cover, pack straps, and watch band */
  public getLeather(): PBRTextureSet {
    if (this.leather) return this.leather;
    this.leather = buildTileablePBR(
      256,
      9808,
      (u, v, n, rng) => 0.5 + tileNoise(n, u, v, 12.0) * 0.32 + (rng.next() - 0.5) * 0.12,
      (h) => {
        const t = Math.max(0, Math.min(1, h));
        return [78 + t * 44, 48 + t * 28, 28 + t * 18, 0.66 + (1 - t) * 0.22];
      },
      2.8,
      3
    );
    return this.leather;
  }

  /** Realistic human skin PBR modeled after sunlit hand/forearm photography (pores, subtle veins, vellus grain, matte dermis) */
  public getSkin(): PBRTextureSet {
    if (this.skinPBR) return this.skinPBR;
    this.skinPBR = buildTileablePBR(
      512,
      9911,
      (u, v, n, rng) => {
        const pores =
          tileNoise(n, u, v, 38.0) * 0.14 +
          tileNoise(n, u + 0.31, v + 0.71, 20.0) * 0.09 +
          tileNoise(n, u * 1.4 + 0.17, v * 1.4 + 0.53, 10.0) * 0.06;
        // Organic non-periodic dermal micro-grain (zero diagonal banding!)
        const hairNoise = tileNoise(n, u * 2.8, v * 0.65, 22.0);
        const vellus = hairNoise > 0.3 ? -0.025 * (hairNoise - 0.3) : 0;
        const micro = (rng.next() - 0.5) * 0.05;
        return 0.52 + pores + vellus + micro;
      },
      (h, u, v, n, rng) => {
        const t = Math.max(0, Math.min(1, h));
        // Mottled blood-flow warmth + subtle underlying cool blue-green vein drift
        const warmMottle = tileNoise(n, u, v, 3.2) * 18;
        const blush = tileNoise(n, u + 0.45, v + 0.25, 6.0) * 10;
        const veinBand = Math.abs(tileNoise(n, u * 1.1 + 0.1, v * 0.7, 4.2));
        const vein = veinBand < 0.028 ? (0.028 - veinBand) / 0.028 : 0;
        const freckleVal = tileNoise(n, u + 0.2, v + 0.5, 20.0);
        const freckle = freckleVal < -0.25 ? -14 * (-0.25 - freckleVal) * 3 : 0;
        // Fine dark-blond/brown forearm hairs (very subtle)
        const hStrand =
          rng.next() < 0.015 ? -18 : 0;

        let r = 204 + (t - 0.5) * 22 + warmMottle + blush * 0.7 + freckle - vein * 18 + hStrand;
        let g = 154 + (t - 0.5) * 19 + warmMottle * 0.62 - blush * 0.08 + freckle * 0.85 - vein * 8 + hStrand * 0.9;
        let b = 122 + (t - 0.5) * 16 + warmMottle * 0.45 - blush * 0.12 + freckle * 0.65 + vein * 6 + hStrand * 0.75;

        const rough = 0.62 + (1 - t) * 0.12 + Math.max(0, warmMottle) * 0.002;
        return [r, g, b, Math.min(0.76, Math.max(0.58, rough))];
      },
      0.85,
      2
    );
    return this.skinPBR;
  }

  public getWaterNormal(): THREE.CanvasTexture {
    if (this.waterNormal) return this.waterNormal;
    const pbr = buildTileablePBR(
      256,
      9909,
      (u, v, n) => 0.5 + tileNoise(n, u, v, 4.5) * 0.4 + tileNoise(n, u, v, 11.0) * 0.2,
      () => [180, 210, 225, 0.12],
      1.8,
      6
    );
    pbr.map.dispose();
    pbr.roughnessMap.dispose();
    this.waterNormal = pbr.normalMap;
    return this.waterNormal;
  }

  /**
   * Alpha-tested Coast Live Oak botanical branch & serrated leaf cluster texture!
   * Individual spiny-edged oval oak leaves radiating from woody twigs with midribs & depth.
   */
  public getOakLeafCluster(): THREE.CanvasTexture {
    if (this.oakLeafCluster) return this.oakLeafCluster;
    const size = 512;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const rng = new SeededRandom(3101);

    // Draw branching woody twigs first
    ctx.strokeStyle = '#473626';
    ctx.lineCap = 'round';
    const drawTwig = (x1: number, y1: number, x2: number, y2: number, w: number) => {
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo((x1 + x2) * 0.5 + rng.range(-18, 18), (y1 + y2) * 0.5 + rng.range(-18, 18), x2, y2);
      ctx.stroke();
    };
    drawTwig(256, 480, 256, 120, 8);
    drawTwig(256, 360, 110, 210, 5);
    drawTwig(256, 340, 405, 195, 5);
    drawTwig(256, 240, 130, 115, 4);
    drawTwig(256, 230, 385, 105, 4);

    // Draw ~95 individual cupped oval serrated Coast Live Oak leaves in 3 depth layers
    const leafColors = ['#2d4726', '#37562e', '#436636', '#527841', '#62884b'];
    for (let i = 0; i < 105; i++) {
      const ang = rng.range(0, Math.PI * 2);
      const rad = Math.sqrt(rng.next()) * 195;
      const lx = 256 + Math.cos(ang) * rad;
      const ly = 248 + Math.sin(ang) * rad * 0.92;
      const rot = ang + rng.range(-0.9, 0.9);
      const len = rng.range(26, 48);
      const wid = len * rng.range(0.52, 0.68);
      const col = leafColors[Math.min(leafColors.length - 1, Math.floor((i / 105) * leafColors.length))];

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rot);

      // Serrated oak leaf silhouette
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(-len * 0.5, 0);
      ctx.bezierCurveTo(-len * 0.2, -wid * 0.65, len * 0.25, -wid * 0.65, len * 0.52, 0);
      ctx.bezierCurveTo(len * 0.25, wid * 0.65, -len * 0.2, wid * 0.65, -len * 0.5, 0);
      ctx.closePath();
      ctx.fill();

      // Subtle leaf edge shadow + pale central midrib vein
      ctx.strokeStyle = 'rgba(20, 34, 16, 0.45)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(155, 186, 118, 0.42)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-len * 0.42, 0);
      ctx.lineTo(len * 0.42, 0);
      ctx.stroke();
      ctx.restore();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.oakLeafCluster = tex;
    return tex;
  }

  /** Alpha-tested Coast Redwood full-bodied feathery bough fan (512×512: ~55% layered needle core + serrated outer tips that survive mipmapping) */
  public getRedwoodFrond(): THREE.CanvasTexture {
    if (this.redwoodFrond) return this.redwoodFrond;
    const size = 512;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const rng = new SeededRandom(3217);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const deepNeedles = ['#152f18', '#1b391e', '#204323'];
    const midNeedles = ['#285229', '#2f5e2e', '#376a34', '#3e7439'];
    const tipNeedles = ['#48803d', '#548c45', '#60964d'];

    // Draw a lush mipmap-resilient distichous pinnate redwood shoot (dense shadowed inner spray + fine outer needles)
    const drawFeatheredShoot = (
      ox: number,
      oy: number,
      angle: number,
      len: number,
      curve: number,
      needleScale: number,
      depthShade: number
    ) => {
      const ex = ox + Math.cos(angle) * len;
      const ey = oy + Math.sin(angle) * len;
      const cpx = (ox + ex) * 0.5 - Math.sin(angle) * curve;
      const cpy = (oy + ey) * 0.5 + Math.cos(angle) * curve;

      // Woody dark-umber central shoot
      ctx.strokeStyle = depthShade < 0.5 ? '#3b2416' : '#4e3320';
      ctx.lineWidth = Math.max(1.8, len * 0.017);
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.quadraticCurveTo(cpx, cpy, ex, ey);
      ctx.stroke();

      // Overlapping flat linear redwood needles (3.0..4.2 px wide so mipmaps NEVER erode the canopy into bare poles!)
      const spacing = 4.0;
      const steps = Math.max(8, Math.floor(len / spacing));
      for (let i = 1; i <= steps; i++) {
        const t = i / (steps + 0.45);
        const inv = 1 - t;
        const px = inv * inv * ox + 2 * inv * t * cpx + t * t * ex;
        const py = inv * inv * oy + 2 * inv * t * cpy + t * t * ey;
        const tx = 2 * inv * (cpx - ox) + 2 * t * (ex - cpx);
        const ty = 2 * inv * (cpy - oy) + 2 * t * (ey - cpy);
        const tang = Math.atan2(ty, tx);

        const env = Math.sin(Math.pow(t, 0.68) * Math.PI * 0.95);
        const baseLen = (9 + 21 * env) * needleScale;

        for (const side of [-1, 1]) {
          const nLen = baseLen * rng.range(0.80, 1.18);
          const nAng = tang + side * rng.range(0.60, 0.94);
          const nx = px + Math.cos(nAng) * nLen;
          const ny = py + Math.sin(nAng) * nLen;
          const w = rng.range(2.6, 3.9) * Math.max(0.76, needleScale);

          const col =
            depthShade < 0.35
              ? rng.pick(deepNeedles)
              : t > 0.72 && rng.next() > 0.38
              ? rng.pick(tipNeedles)
              : t < 0.28
              ? rng.pick(deepNeedles)
              : rng.pick(midNeedles);

          ctx.fillStyle = col;
          ctx.beginPath();
          const pxN = -Math.sin(nAng) * w * 0.5;
          const pyN = Math.cos(nAng) * w * 0.5;
          const mx = (px + nx) * 0.5;
          const my = (py + ny) * 0.5;
          ctx.moveTo(px + pxN, py + pyN);
          ctx.quadraticCurveTo(mx + pxN * 0.9, my + pyN * 0.9, nx, ny);
          ctx.quadraticCurveTo(mx - pxN * 0.9, my - pyN * 0.9, px - pxN, py - pyN);
          ctx.closePath();
          ctx.fill();
        }
      }
    };

    // Main curved woody bough spine from bottom collar (256, 498) to pointed feathered tip (256, 22)
    const spinePoint = (t: number): [number, number, number] => {
      const y = 498 - t * 474;
      const x = 256 + Math.sin(t * Math.PI * 1.12) * 14 - Math.sin(t * Math.PI * 2.2) * 5;
      const dx = (Math.cos(t * Math.PI * 1.12) * 14 * Math.PI * 1.12 - Math.cos(t * Math.PI * 2.2) * 5 * Math.PI * 2.2) / -474;
      return [x, y, -Math.PI * 0.5 + Math.atan(dx)];
    };

    // Pass 1 (deep shaded inner core boughs, ~55% rich canopy heart) + Pass 2 (outer feathery tips w/ open bays)
    for (let pass = 0; pass < 2; pass++) {
      const shootCount = pass === 0 ? 11 : 10;
      for (let i = 0; i < shootCount; i++) {
        const t = 0.08 + (i / (shootCount - 1)) * 0.84;
        const widthEnv = Math.sin(Math.pow(t, 0.58) * Math.PI * 0.95);

        for (const side of [-1, 1]) {
          const st = Math.max(0.06, Math.min(0.94, t + (side > 0 ? 0.025 : -0.015) + rng.range(-0.014, 0.014)));
          const [sx, sy, sAng] = spinePoint(st);
          const splay = (0.46 + (1 - st) * 0.48 + rng.range(-0.10, 0.12)) * side;
          const bAng = sAng + splay;
          const bLen = (58 + 168 * widthEnv) * (pass === 0 ? 0.92 : 1.04) * rng.range(0.84, 1.14);
          const curve = side * rng.range(-16, 20);
          drawFeatheredShoot(sx, sy, bAng, bLen, curve, 0.84 + widthEnv * 0.28, pass === 0 ? 0.25 : 0.78);

          // 3 lush feathery tertiary sprays fanning out with organic serrated gaps between main fingers
          const subCount = bLen > 120 ? 3 : 2;
          for (let k = 0; k < subCount; k++) {
            const frac = 0.26 + (k / subCount) * 0.52;
            const bx = sx + Math.cos(bAng) * bLen * frac;
            const by = sy + Math.sin(bAng) * bLen * frac;
            const subSide = k % 2 === 0 ? side : -side;
            const subAng = bAng + subSide * rng.range(0.42, 0.76);
            const subLen = bLen * (0.46 - frac * 0.16) * rng.range(0.78, 1.12);
            drawFeatheredShoot(bx, by, subAng, subLen, subSide * rng.range(-6, 9), 0.78, pass === 0 ? 0.3 : 0.85);
          }
        }
      }
      // Lush terminal plume along upper spine
      const [tx0, ty0, tAng] = spinePoint(pass === 0 ? 0.32 : 0.56);
      drawFeatheredShoot(tx0, ty0, tAng, pass === 0 ? 290 : 196, rng.range(-5, 5), 0.92, pass === 0 ? 0.3 : 0.88);
    }

    // Tapered woody main branchlet spine
    ctx.strokeStyle = '#472e1c';
    for (let i = 0; i < 16; i++) {
      const t0 = i / 16;
      const t1 = (i + 1) / 16;
      const [x0, y0] = spinePoint(t0);
      const [x1, y1] = spinePoint(t1);
      ctx.lineWidth = Math.max(1.4, (1 - t0 * 0.82) * 6.0);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.redwoodFrond = tex;
    return tex;
  }

  /** Alpha-tested Coyote Brush / California Coastal Chaparral leafy shrub sprig */
  public getChaparralSprig(): THREE.CanvasTexture {
    if (this.chaparralSprig) return this.chaparralSprig;
    const size = 512;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const rng = new SeededRandom(3303);

    // Multi-stemmed woody shrub base
    ctx.strokeStyle = '#5a4a38';
    ctx.lineCap = 'round';
    for (let s = 0; s < 11; s++) {
      const a = -Math.PI * 0.85 + (s / 10) * Math.PI * 0.7;
      const len = rng.range(240, 380);
      const ex = 256 + Math.cos(a) * len;
      const ey = 490 + Math.sin(a) * len;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(256, 498);
      ctx.quadraticCurveTo(256 + Math.cos(a) * len * 0.5, 490 + Math.sin(a) * len * 0.45, ex, ey);
      ctx.stroke();

      // Tiny sage-green chaparral leaves clustered along each woody branch
      for (let l = 0; l < 24; l++) {
        const t = 0.25 + (l / 24) * 0.75;
        const lx = 256 + Math.cos(a) * len * t + rng.range(-24, 24);
        const ly = 490 + Math.sin(a) * len * t + rng.range(-24, 24);
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(rng.range(0, Math.PI * 2));
        ctx.fillStyle = rng.pick(['#4d663a', '#5d7747', '#6c8554', '#7a8f61']);
        ctx.beginPath();
        ctx.ellipse(0, 0, rng.range(10, 18), rng.range(5, 9), 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.chaparralSprig = tex;
    return tex;
  }

  /** Alpha-tested Western Sword Fern frond — delicate finely serrated pinnae with clear open air gaps */
  public getSwordFern(): THREE.CanvasTexture {
    if (this.swordFern) return this.swordFern;
    const size = 512;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Slender dark-brown-to-emerald rachis stem
    const stemGrad = ctx.createLinearGradient(256, 504, 256, 18);
    stemGrad.addColorStop(0, '#3e2d1a');
    stemGrad.addColorStop(0.28, '#2b471e');
    stemGrad.addColorStop(1, '#3d6b29');
    ctx.strokeStyle = stemGrad;
    ctx.lineWidth = 3.8;
    ctx.beginPath();
    ctx.moveTo(256, 504);
    ctx.lineTo(256, 18);
    ctx.stroke();

    // 30 lush, well-separated serrated pinnae (~45% emerald frond coverage that survives mipmapping cleanly!)
    const pinnaCount = 30;
    for (let i = 0; i < pinnaCount; i++) {
      const t = i / (pinnaCount - 1);
      const y = 476 - t * 446;
      const pinnaLen = Math.sin(Math.pow(t, 0.68) * Math.PI * 0.96) * 158 + 16;
      const halfW = 4.6 + Math.sin(t * Math.PI) * 2.5;
      for (const side of [-1, 1]) {
        // Alternate slightly left/right for true botanical Sword Fern attachment
        const yOff = side > 0 ? 0 : 3.6;
        ctx.save();
        ctx.translate(256, y + yOff);
        ctx.rotate(side * (-0.24 + t * 0.22));
        const g = ctx.createLinearGradient(0, 0, side * pinnaLen, 0);
        g.addColorStop(0, i % 2 === 0 ? '#1b3d18' : '#22471d');
        g.addColorStop(0.55, i % 2 === 0 ? '#2b5922' : '#336528');
        g.addColorStop(1, '#498035');
        ctx.fillStyle = g;

        // Serrated lanceolate pinna with basal "sword hilt" auricle & fine toothed margin
        ctx.beginPath();
        ctx.moveTo(0, -halfW * 0.55);
        ctx.lineTo(side * Math.min(13, pinnaLen * 0.16), -halfW * 1.45);
        const teeth = Math.max(4, Math.floor(pinnaLen / 18));
        for (let k = 1; k < teeth; k++) {
          const ft = k / teeth;
          const taper = 1 - ft * 0.72;
          ctx.lineTo(side * pinnaLen * (ft - 0.03), -halfW * taper * 0.78);
          ctx.lineTo(side * pinnaLen * ft, -halfW * taper * 1.12);
        }
        ctx.lineTo(side * pinnaLen, 0);
        for (let k = teeth - 1; k >= 1; k--) {
          const ft = k / teeth;
          const taper = 1 - ft * 0.72;
          ctx.lineTo(side * pinnaLen * ft, halfW * taper * 0.96);
          ctx.lineTo(side * pinnaLen * (ft - 0.03), halfW * taper * 0.65);
        }
        ctx.lineTo(0, halfW * 0.5);
        ctx.closePath();
        ctx.fill();

        // Pale central pinna midvein for close-up botanical crispness
        ctx.strokeStyle = 'rgba(130, 175, 92, 0.36)';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(side * 2, 0);
        ctx.lineTo(side * pinnaLen * 0.88, 0);
        ctx.stroke();
        ctx.restore();
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.swordFern = tex;
    return tex;
  }

  /** Alpha-tested natural California wild-oat grass blades with seed heads */
  public getGrassBlades(): THREE.CanvasTexture {
    if (this.grassBlades) return this.grassBlades;
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const rng = new SeededRandom(3404);

    // 22 graceful arched grass blades (white-neutral so instanceColor tints golden vs green!)
    for (let i = 0; i < 24; i++) {
      const bx = rng.range(26, 230);
      const h = rng.range(120, 235);
      const bend = rng.range(-65, 65);
      const w = rng.range(4, 8);
      const shade = Math.round(rng.range(195, 250));

      ctx.fillStyle = `rgb(${shade}, ${shade}, ${Math.round(shade * 0.94)})`;
      ctx.beginPath();
      ctx.moveTo(bx - w * 0.5, 256);
      ctx.quadraticCurveTo(bx + bend * 0.45, 256 - h * 0.55, bx + bend, 256 - h);
      ctx.quadraticCurveTo(bx + bend * 0.45 + w * 0.5, 256 - h * 0.55, bx + w * 0.5, 256);
      ctx.closePath();
      ctx.fill();

      // Delicate California wild oat seed-head panicle on taller stalks
      if (h > 185 && i % 2 === 0) {
        ctx.fillStyle = `rgb(${Math.min(255, shade + 12)}, ${Math.min(255, shade + 8)}, ${shade - 10})`;
        for (let k = 0; k < 4; k++) {
          ctx.beginPath();
          ctx.ellipse(
            bx + bend * (0.85 + k * 0.04) + rng.range(-7, 7),
            256 - h + k * 11,
            3.5,
            7,
            rng.range(-0.4, 0.4),
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.grassBlades = tex;
    return tex;
  }

  /** Alpha-tested California Poppy (Eschscholzia californica) plant cluster */
  public getWildflowerPoppy(): THREE.CanvasTexture {
    if (this.wildflowerPoppy) return this.wildflowerPoppy;
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;

    // Lacy blue-green stems & foliage at base
    const stems: [number, number, number][] = [
      [128, 128, 70],
      [108, 72, 108],
      [148, 184, 98],
      [118, 152, 134],
    ];
    ctx.strokeStyle = '#537a4b';
    ctx.lineWidth = 4;
    for (const [bx, tx, ty] of stems) {
      ctx.beginPath();
      ctx.moveTo(bx, 254);
      ctx.quadraticCurveTo((bx + tx) * 0.5, (254 + ty) * 0.52, tx, ty);
      ctx.stroke();

      // 4 silky golden-orange cup petals per California poppy
      for (let p = 0; p < 4; p++) {
        const a = (p / 4) * Math.PI * 2 + 0.35;
        ctx.save();
        ctx.translate(tx, ty);
        ctx.rotate(a);
        const grad = ctx.createRadialGradient(0, 0, 2, 14, 0, 22);
        grad.addColorStop(0, '#e35d0e');
        grad.addColorStop(0.55, '#f78e14');
        grad.addColorStop(1, '#ffbe26');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(12, 0, 15, 11, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = '#c43e0c';
      ctx.beginPath();
      ctx.arc(tx, ty, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.wildflowerPoppy = tex;
    return tex;
  }

  /** Alpha-tested California Lupine purple flower spikes */
  public getWildflowerLupine(): THREE.CanvasTexture {
    if (this.wildflowerLupine) return this.wildflowerLupine;
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;

    const spikes: [number, number][] = [
      [128, 42],
      [82, 86],
      [174, 78],
    ];
    for (const [x, topY] of spikes) {
      ctx.strokeStyle = '#486e3b';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(x, 254);
      ctx.lineTo(x, topY);
      ctx.stroke();

      // Tiered purple-blue pea blossoms ascending the spike
      for (let y = topY + 12; y < 185; y += 11) {
        const spread = ((y - topY) / 160) * 16 + 5;
        for (const side of [-1, 0, 1]) {
          ctx.fillStyle = side === 0 ? '#7862d9' : '#5945b8';
          ctx.beginPath();
          ctx.ellipse(x + side * spread, y, 7, 5.5, side * 0.3, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#e8e4ff';
          ctx.beginPath();
          ctx.arc(x + side * spread, y - 1, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.wildflowerLupine = tex;
    return tex;
  }

  /** Crisp wooden/enamel park trailhead sign texture */
  public createTrailheadSignTexture(trail: TrailDefinition): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 320;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#e8dfc9';
    ctx.fillRect(0, 0, 512, 320);

    ctx.fillStyle = 'rgba(90, 72, 48, 0.06)';
    for (let y = 0; y < 320; y += 6) ctx.fillRect(0, y, 512, 2);

    ctx.fillStyle = '#24452e';
    ctx.fillRect(0, 0, 512, 74);

    ctx.fillStyle = '#e8c468';
    ctx.font = 'bold 16px "EB Garamond", Georgia, serif';
    ctx.fillText('BAY AREA FOOTHILLS OPEN SPACE', 22, 29);

    ctx.fillStyle = '#f5f2e8';
    ctx.font = 'bold 28px "EB Garamond", Georgia, serif';
    ctx.fillText(trail.shortName.toUpperCase(), 22, 60);

    ctx.fillStyle = '#2b261e';
    ctx.font = '600 18px "EB Garamond", Georgia, serif';
    ctx.fillText(trail.region, 22, 112);

    ctx.fillStyle = '#4a4337';
    ctx.font = '16px "EB Garamond", Georgia, serif';
    ctx.fillText(
      `Distance: ${trail.distanceMiles.toFixed(1)} mi ${trail.isLoop ? 'Loop' : 'Out & Back'}   •   Gain: +${trail.elevationGainFt} ft`,
      22,
      142
    );
    ctx.fillText(`Trailhead Elevation: ${trail.baseElevationFt} ft   •   ${trail.difficulty}`, 22, 168);

    ctx.strokeStyle = '#9c8e73';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(22, 188);
    ctx.lineTo(490, 188);
    ctx.stroke();

    ctx.fillStyle = '#24452e';
    ctx.font = 'bold 14px "EB Garamond", Georgia, serif';
    ctx.fillText('LANDMARKS ALONG ROUTE:', 22, 212);

    ctx.fillStyle = '#332d24';
    ctx.font = '15px "EB Garamond", Georgia, serif';
    trail.landmarks.slice(1, 6).forEach((lm, idx) => {
      const col = idx < 3 ? 22 : 268;
      const row = 238 + (idx % 3) * 24;
      const mi = (lm.t * trail.distanceMiles).toFixed(1);
      ctx.fillText(`• ${lm.name.slice(0, 22)} (${mi} mi)`, col, row);
    });

    ctx.strokeStyle = '#3b2c1d';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, 502, 310);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  public createSignBladeTexture(label: string, distanceMiles: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 384;
    canvas.height = 84;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#6c4d32';
    ctx.fillRect(0, 0, 384, 84);
    ctx.strokeStyle = '#47301d';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, 378, 78);

    ctx.fillStyle = '#f2e8cf';
    ctx.font = 'bold 26px "EB Garamond", Georgia, serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${label.slice(0, 20)}  ${distanceMiles.toFixed(1)} mi →`, 18, 44);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }
}

export const materialLibrary = new MaterialLibrary();
