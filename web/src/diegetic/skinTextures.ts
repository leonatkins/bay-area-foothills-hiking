import * as THREE from 'three';

export interface AnatomicalSkinMaterials {
  armMat: THREE.MeshPhysicalMaterial;
  fingerMat: THREE.MeshPhysicalMaterial;
  nailMat: THREE.MeshPhysicalMaterial;
}

interface SkinTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  aoMap?: THREE.CanvasTexture;
}

interface CachedSkinState {
  materials: AnatomicalSkinMaterials;
  textures: THREE.Texture[];
}

interface MicroTile {
  size: number;
  height: Float32Array;
  albedoDelta: Float32Array;
  roughDelta: Float32Array;
  aoMul: Float32Array;
}

interface MacroNoiseTile {
  size: number;
  r: Float32Array;
  g: Float32Array;
}

interface SoftSprites {
  freckles: HTMLCanvasElement[];
  moleAlbedo: HTMLCanvasElement;
  moleHeight: HTMLCanvasElement;
}

let cachedState: CachedSkinState | null = null;

function isCanvasAvailable(): boolean {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

/** Fast deterministic PRNG (Mulberry32) so freckles, moles, veins, creases, and hairs stay consistent. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Shortest signed horizontal distance across a periodic [0, 1) domain. */
function wrapDistU(u: number, center: number): number {
  let d = (u - center) % 1;
  if (d > 0.5) d -= 1;
  if (d < -0.5) d += 1;
  return d;
}

/** Gaussian bump over periodic U with sigma in (0, 0.5]. */
function periodicBell(u: number, center: number, sigma: number): number {
  const d = wrapDistU(u, center) / sigma;
  return Math.exp(-0.5 * d * d);
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  wrapS: THREE.Wrapping,
  wrapT: THREE.Wrapping,
  anisotropy = 8
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  // Explicit flipY = false so canvas y = 0 maps directly to v = 0 and y = H maps to v = 1.
  tex.flipY = false;
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.channel = 0;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/** Replicate drawing across horizontal tile seam (-W, 0, +W) for seamless RepeatWrapping. */
function withWrapX(W: number, drawAt: (offsetX: number) => void): void {
  drawAt(-W);
  drawAt(0);
  drawAt(W);
}

/** Subdivides a sparse UV polyline into a smooth, organically meandering Catmull-Rom curve. */
function sampleOrganicCurve(
  controlPts: ReadonlyArray<readonly [number, number]>,
  stepsPerSeg: number,
  wobbleAmpU: number,
  wobbleAmpV: number,
  seed: number
): Array<[number, number]> {
  if (controlPts.length < 2) return controlPts.map(([u, v]) => [u, v]);
  const out: Array<[number, number]> = [];
  const n = controlPts.length;
  const totalSteps = (n - 1) * stepsPerSeg;
  let k = 0;
  for (let i = 0; i < n - 1; i++) {
    const p0 = controlPts[Math.max(0, i - 1)];
    const p1 = controlPts[i];
    const p2 = controlPts[i + 1];
    const p3 = controlPts[Math.min(n - 1, i + 2)];
    const count = i === n - 2 ? stepsPerSeg + 1 : stepsPerSeg;
    for (let s = 0; s < count; s++) {
      const t = s / stepsPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const u =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const v =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      const frac = k / Math.max(1, totalSteps);
      const env = Math.sin(frac * Math.PI);
      const wu =
        (Math.sin(frac * 15.7 + seed) * 0.65 + Math.sin(frac * 29.1 + seed * 1.9) * 0.35) *
        wobbleAmpU *
        env;
      const wv =
        (Math.sin(frac * 17.3 + seed * 1.4) * 0.65 + Math.cos(frac * 26.7 + seed * 0.7) * 0.35) *
        wobbleAmpV *
        env;
      out.push([u + wu, v + wv]);
      k++;
    }
  }
  return out;
}

function moveSubSpan(
  ctx: CanvasRenderingContext2D,
  ptsPx: ReadonlyArray<readonly [number, number]>,
  startIdx: number,
  endIdx: number
): void {
  if (endIdx <= startIdx) return;
  ctx.moveTo(ptsPx[startIdx][0], ptsPx[startIdx][1]);
  for (let i = startIdx + 1; i <= endIdx; i++) {
    ctx.lineTo(ptsPx[i][0], ptsPx[i][1]);
  }
}

/** Silky bead-free tapered curve rendered in only 3 continuous Canvas2D strokes. */
function strokeSmoothTapered(
  ctx: CanvasRenderingContext2D,
  ptsPx: ReadonlyArray<readonly [number, number]>,
  maxWidth: number,
  maxAlpha: number,
  rgb: readonly [number, number, number],
  taperEnds = true
): void {
  const last = ptsPx.length - 1;
  if (last < 1) return;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (!taperEnds || last < 4) {
    ctx.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${maxAlpha.toFixed(3)})`;
    ctx.lineWidth = Math.max(0.55, maxWidth);
    ctx.beginPath();
    moveSubSpan(ctx, ptsPx, 0, last);
    ctx.stroke();
    return;
  }

  ctx.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(maxAlpha * 0.42).toFixed(3)})`;
  ctx.lineWidth = Math.max(0.5, maxWidth * 0.52);
  ctx.beginPath();
  moveSubSpan(ctx, ptsPx, 0, last);
  ctx.stroke();

  const i1 = Math.max(1, Math.floor(last * 0.1));
  const i2 = Math.min(last - 1, Math.ceil(last * 0.9));
  if (i2 > i1) {
    ctx.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(maxAlpha * 0.52).toFixed(3)})`;
    ctx.lineWidth = Math.max(0.55, maxWidth * 0.78);
    ctx.beginPath();
    moveSubSpan(ctx, ptsPx, i1, i2);
    ctx.stroke();
  }

  const c1 = Math.max(1, Math.floor(last * 0.24));
  const c2 = Math.min(last - 1, Math.ceil(last * 0.76));
  if (c2 > c1) {
    ctx.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(maxAlpha * 0.56).toFixed(3)})`;
    ctx.lineWidth = Math.max(0.6, maxWidth);
    ctx.beginPath();
    moveSubSpan(ctx, ptsPx, c1, c2);
    ctx.stroke();
  }
}

/** Pre-baked irregular organic amber-brown freckle (`#915a35`) & dark-umber mole (`#3d2214`–`#58321e`) stamps. */
function buildSoftSprites(seed: number): SoftSprites | null {
  const rng = mulberry32(seed);
  const freckles: HTMLCanvasElement[] = [];
  const palette: ReadonlyArray<readonly [number, number, number]> = [
    [145, 90, 53], // #915a35 warm amber-brown
    [156, 100, 62],
    [126, 74, 42],
    [138, 84, 48],
  ];

  for (let k = 0; k < 4; k++) {
    const pair = makeCanvas(32, 32);
    if (!pair) return null;
    const [cv, ctx] = pair;
    const rgb = palette[k];
    const lobes = 3 + (k & 1);
    for (let l = 0; l < lobes; l++) {
      const cx = 16 + (l === 0 ? 0 : (rng() - 0.5) * 9.5);
      const cy = 16 + (l === 0 ? 0 : (rng() - 0.5) * 9.5);
      const rad = l === 0 ? 10.2 : 5.8 + rng() * 4.5;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      const a = l === 0 ? 0.96 : 0.72;
      g.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`);
      g.addColorStop(0.52, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(a * 0.62).toFixed(2)})`);
      g.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    freckles.push(cv);
  }

  const maPair = makeCanvas(48, 48);
  const mhPair = makeCanvas(48, 48);
  if (!maPair || !mhPair) return null;
  const [moleAlbedo, maCtx] = maPair;
  const [moleHeight, mhCtx] = mhPair;

  const mg = maCtx.createRadialGradient(24, 24, 2, 24, 24, 22);
  mg.addColorStop(0, 'rgba(61,34,20,0.98)'); // #3d2214
  mg.addColorStop(0.38, 'rgba(88,50,30,0.94)'); // #58321e
  mg.addColorStop(0.62, 'rgba(116,70,44,0.52)');
  mg.addColorStop(0.86, 'rgba(136,88,58,0.16)');
  mg.addColorStop(1, 'rgba(136,88,58,0)');
  maCtx.fillStyle = mg;
  maCtx.beginPath();
  maCtx.ellipse(24, 24, 21.5, 19.5, 0.35, 0, Math.PI * 2);
  maCtx.fill();

  const mhg = mhCtx.createRadialGradient(24, 24, 0, 24, 24, 19);
  mhg.addColorStop(0, 'rgba(176,176,176,0.88)');
  mhg.addColorStop(0.5, 'rgba(154,154,154,0.48)');
  mhg.addColorStop(1, 'rgba(128,128,128,0)');
  mhCtx.fillStyle = mhg;
  mhCtx.beginPath();
  mhCtx.arc(24, 24, 19, 0, Math.PI * 2);
  mhCtx.fill();

  return { freckles, moleAlbedo, moleHeight };
}

/**
 * Tight, ultra-subtle 256×256 seamless human micro-pore & fine dermal rhomboid skin-grain tile.
 * High cell density (64×64 periodic Worley) + gentle amplitude prevents cobblestone/scale artifacts.
 */
function buildMicroSkinTile(seed: number): MicroTile {
  const size = 256;
  const mask = size - 1;
  const rng = mulberry32(seed);

  const cells = 64;
  const cMask = cells - 1;
  const jx = new Float32Array(cells * cells);
  const jy = new Float32Array(cells * cells);
  for (let i = 0; i < cells * cells; i++) {
    jx[i] = 0.18 + rng() * 0.64;
    jy[i] = 0.18 + rng() * 0.64;
  }

  const warpG = 16;
  const warpBuf = new Float32Array(warpG * warpG);
  for (let i = 0; i < warpG * warpG; i++) warpBuf[i] = rng() - 0.5;

  const sampleWarp = (u: number, v: number): number => {
    const fx = u * warpG;
    const fy = v * warpG;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx = fx - ix;
    const ty = fy - iy;
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const x0 = ix & (warpG - 1);
    const x1 = (x0 + 1) & (warpG - 1);
    const y0 = (iy & (warpG - 1)) * warpG;
    const y1 = ((iy + 1) & (warpG - 1)) * warpG;
    const a = warpBuf[y0 + x0] + (warpBuf[y0 + x1] - warpBuf[y0 + x0]) * sx;
    const b = warpBuf[y1 + x0] + (warpBuf[y1 + x1] - warpBuf[y1 + x0]) * sx;
    return a + (b - a) * sy;
  };

  // Fine organic skin pores & follicle pits.
  const total = size * size;
  const poreMask = new Float32Array(total);
  for (let i = 0; i < 320; i++) {
    const px = Math.floor(rng() * size);
    const py = Math.floor(rng() * size);
    const depth = 0.16 + rng() * 0.30;
    const row = py * size;
    const idx = row + px;
    if (depth > poreMask[idx]) poreMask[idx] = depth;
    const rN = row + ((px + 1) & mask);
    const dN = ((py + 1) & mask) * size + px;
    if (depth * 0.45 > poreMask[rN]) poreMask[rN] = depth * 0.45;
    if (depth * 0.45 > poreMask[dN]) poreMask[dN] = depth * 0.45;
  }

  const height = new Float32Array(total);
  const albedoDelta = new Float32Array(total);
  const roughDelta = new Float32Array(total);
  const aoMul = new Float32Array(total);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = y * size;
    const cy = v * cells;
    const iy0 = Math.floor(cy);

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const wp = sampleWarp(u, v) * 0.022;

      const cx = u * cells;
      const ix0 = Math.floor(cx);
      let d1Sq = 9.0;
      let d2Sq = 9.0;
      for (let oy = -1; oy <= 1; oy++) {
        const ny = (iy0 + oy) & cMask;
        const nRow = ny * cells;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = (ix0 + ox) & cMask;
          const dx = ix0 + ox + jx[nRow + nx] - cx;
          const dy = iy0 + oy + jy[nRow + nx] - cy;
          const distSq = dx * dx + dy * dy;
          if (distSq < d1Sq) {
            d2Sq = d1Sq;
            d1Sq = distSq;
          } else if (distSq < d2Sq) {
            d2Sq = distSq;
          }
        }
      }
      const edgeDist = Math.sqrt(d2Sq) - Math.sqrt(d1Sq);
      const facetGroove = 1 - smoothstep(0.02, 0.24, edgeDist);
      const pillow = smoothstep(0.06, 0.56, edgeDist) * 0.14;

      const dA = Math.abs(Math.sin((u * 32 + v * 22 + wp) * Math.PI));
      const dB = Math.abs(Math.sin((u * 32 - v * 22 - wp) * Math.PI));
      const tensionGroove = (1 - smoothstep(0.0, 0.20, dA)) * 0.18 + (1 - smoothstep(0.0, 0.20, dB)) * 0.18;

      const idx = row + x;
      const pore = poreMask[idx];
      const hHash = Math.imul(idx ^ seed, 0x27d4eb2d);
      const grain = (((hHash ^ (hHash >>> 15)) & 255) / 255 - 0.5) * 0.12;

      const hVal = clamp(pillow - facetGroove * 0.24 - tensionGroove * 0.16 - pore * 0.36 + grain, -1, 1);
      height[idx] = hVal;
      albedoDelta[idx] = hVal * 2.8;
      roughDelta[idx] = hVal < 0 ? -hVal * 0.08 : -hVal * 0.03;
      aoMul[idx] = clamp(1 - facetGroove * 0.018 - tensionGroove * 0.012 - pore * 0.045, 0.94, 1.0);
    }
  }

  return { size, height, albedoDelta, roughDelta, aoMul };
}

/** Smooth periodic 2-channel value-noise grid (64×64) for organic capillary & melanin mottling. */
function buildMacroNoiseTile(size: number, seed: number): MacroNoiseTile {
  const rng = mulberry32(seed);
  const grid = 16;
  const coarseA = new Float32Array(grid * grid);
  const coarseB = new Float32Array(grid * grid);
  for (let i = 0; i < grid * grid; i++) {
    coarseA[i] = rng() * 2 - 1;
    coarseB[i] = rng() * 2 - 1;
  }

  const grid2 = 32;
  const midA = new Float32Array(grid2 * grid2);
  const midB = new Float32Array(grid2 * grid2);
  for (let i = 0; i < grid2 * grid2; i++) {
    midA[i] = rng() * 2 - 1;
    midB[i] = rng() * 2 - 1;
  }

  const samplePeriodic = (buf: Float32Array, g: number, u: number, v: number): number => {
    const fx = u * g;
    const fy = v * g;
    const x0 = Math.floor(fx) & (g - 1);
    const y0 = Math.floor(fy) & (g - 1);
    const x1 = (x0 + 1) & (g - 1);
    const y1 = (y0 + 1) & (g - 1);
    const tx = fx - Math.floor(fx);
    const ty = fy - Math.floor(fy);
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const a = buf[y0 * g + x0];
    const b = buf[y0 * g + x1];
    const c = buf[y1 * g + x0];
    const d = buf[y1 * g + x1];
    return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
  };

  const r = new Float32Array(size * size);
  const g = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      r[row + x] =
        samplePeriodic(coarseA, grid, u, v) * 0.65 +
        samplePeriodic(midA, grid2, u, v) * 0.35;
      g[row + x] =
        samplePeriodic(coarseB, grid, u, v) * 0.65 +
        samplePeriodic(midB, grid2, u, v) * 0.35;
    }
  }
  return { size, r, g };
}

/**
 * Fast typed-array 3×3 Sobel height-to-normal pass with Uint32Array little-endian packing.
 * Convention (flipY = false, OpenGL tangent space): +X = +u, +Y = +v.
 */
function buildNormalCanvasFromHeight(
  height: Float32Array,
  W: number,
  H: number,
  strength: number,
  wrapX: boolean
): HTMLCanvasElement | null {
  const pair = makeCanvas(W, H);
  if (!pair) return null;
  const [canvas, ctx] = pair;
  const img = ctx.createImageData(W, H);
  const out = img.data;
  const out32 = new Uint32Array(out.buffer);
  const isLE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

  for (let y = 0; y < H; y++) {
    const yU = y > 0 ? y - 1 : 0;
    const yD = y < H - 1 ? y + 1 : H - 1;
    const rowU = yU * W;
    const rowC = y * W;
    const rowD = yD * W;

    for (let x = 0; x < W; x++) {
      const xL = x > 0 ? x - 1 : wrapX ? W - 1 : 0;
      const xR = x < W - 1 ? x + 1 : wrapX ? 0 : W - 1;

      const tl = height[rowU + xL];
      const tc = height[rowU + x];
      const tr = height[rowU + xR];
      const ml = height[rowC + xL];
      const mr = height[rowC + xR];
      const bl = height[rowD + xL];
      const bc = height[rowD + x];
      const br = height[rowD + xR];

      const gx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * strength;
      const gy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * strength;

      const nx = -gx;
      const ny = -gy;
      const invLen = 127.5 / Math.sqrt(nx * nx + ny * ny + 1.0);

      let rn = (nx * invLen + 128) | 0;
      let gn = (ny * invLen + 128) | 0;
      let bn = (invLen + 128) | 0;
      if (rn < 0) rn = 0; else if (rn > 255) rn = 255;
      if (gn < 0) gn = 0; else if (gn > 255) gn = 255;
      if (bn < 0) bn = 0; else if (bn > 255) bn = 255;

      if (isLE) {
        out32[rowC + x] = 0xff000000 | (bn << 16) | (gn << 8) | rn;
      } else {
        const o = (rowC + x) * 4;
        out[o] = rn;
        out[o + 1] = gn;
        out[o + 2] = bn;
        out[o + 3] = 255;
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

function stampFreckle(
  ctx: CanvasRenderingContext2D,
  sprites: SoftSprites,
  W: number,
  H: number,
  u: number,
  v: number,
  radiusPx: number,
  alpha: number,
  rng: () => number,
  aspectU = 1.0
): void {
  const sp = sprites.freckles[Math.floor(rng() * sprites.freckles.length)];
  const sq = Math.sqrt(aspectU);
  const size = radiusPx * 2.7;
  const sx = size * sq * (0.88 + rng() * 0.26);
  const sy = (size / sq) * (0.88 + rng() * 0.26);
  const cy = v * H;
  ctx.globalAlpha = alpha;
  withWrapX(W, (ox) => {
    const cx = u * W + ox;
    if (cx < -sx || cx > W + sx) return;
    ctx.drawImage(sp, cx - sx * 0.5, cy - sy * 0.5, sx, sy);
  });
}

function stampMole(
  sprites: SoftSprites,
  W: number,
  H: number,
  aCtx: CanvasRenderingContext2D,
  hCtx: CanvasRenderingContext2D,
  aoCtx: CanvasRenderingContext2D,
  rCtx: CanvasRenderingContext2D,
  u: number,
  v: number,
  radiusPx: number,
  darkness: number,
  aspectU = 1.0
): void {
  const cy = v * H;
  const sq = Math.sqrt(aspectU);
  const size = radiusPx * 3.0;
  const sx = size * sq;
  const sy = size / sq;
  const rx = radiusPx * sq;
  const ry = radiusPx / sq;
  withWrapX(W, (ox) => {
    const cx = u * W + ox;
    if (cx < -sx || cx > W + sx) return;

    aCtx.save();
    aCtx.globalAlpha = lerp(0.84, 0.98, darkness);
    aCtx.drawImage(sprites.moleAlbedo, cx - sx * 0.5, cy - sy * 0.5, sx, sy);
    aCtx.restore();

    hCtx.save();
    hCtx.globalAlpha = lerp(0.36, 0.62, darkness);
    hCtx.drawImage(sprites.moleHeight, cx - sx * 0.42, cy - sy * 0.42, sx * 0.84, sy * 0.84);
    hCtx.restore();

    aoCtx.fillStyle = 'rgba(202,202,202,0.18)';
    aoCtx.beginPath();
    aoCtx.ellipse(cx, cy, rx * 1.1, ry * 1.1, 0, 0, Math.PI * 2);
    aoCtx.fill();

    // Slightly smoother dome relative to 204 (~0.80) matte skin.
    rCtx.fillStyle = 'rgba(184,184,184,0.52)';
    rCtx.beginPath();
    rCtx.ellipse(cx, cy, rx * 0.92, ry * 0.92, 0, 0, Math.PI * 2);
    rCtx.fill();
  });
}

/**
 * Generates the 1024×1024 arm + palm + dorsal hand PBR texture set.
 * Roughness authored strictly in [0.58..0.86] for realistic matte-velvet human skin (no plastic!).
 *
 * UV contract (flipY = false):
 *   u = 0.0 ulnar/pinky, 0.25 dorsal top, 0.50 radial/thumb, 0.75 volar/palm (RepeatWrapping)
 *   v = 0.0 MCP knuckles -> 0.20 wrist watch seat -> 1.0 upper forearm/elbow (ClampToEdgeWrapping)
 */
function buildArmTextures(
  micro: MicroTile,
  macro: MacroNoiseTile,
  sprites: SoftSprites
): SkinTextureSet | null {
  const W = 1024;
  const H = 1024;
  const SW = 256;
  const SH = 256;
  const ROUGH_NEUTRAL = 204; // ~0.80 matte-velvet human skin

  const albedoPair = makeCanvas(W, H);
  const heightPair = makeCanvas(W, H);
  const aoPair = makeCanvas(W, H);
  const roughPair = makeCanvas(W, H);
  const softAPair = makeCanvas(SW, SH);
  const softHPair = makeCanvas(SW, SH);
  const softAOPair = makeCanvas(SW, SH);
  if (!albedoPair || !heightPair || !aoPair || !roughPair || !softAPair || !softHPair || !softAOPair) {
    return null;
  }

  const [aCanvas, aCtx] = albedoPair;
  const [, hCtx] = heightPair;
  const [aoCanvas, aoCtx] = aoPair;
  const [rCanvas, rCtx] = roughPair;
  const [softACanvas, saCtx] = softAPair;
  const [softHCanvas, shCtx] = softHPair;
  const [softAOCanvas, saoCtx] = softAOPair;
  const rng = mulberry32(0x7a42c91);

  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, W, H);
  aoCtx.fillStyle = 'rgb(255,255,255)';
  aoCtx.fillRect(0, 0, W, H);
  rCtx.fillStyle = `rgb(${ROUGH_NEUTRAL},${ROUGH_NEUTRAL},${ROUGH_NEUTRAL})`;
  rCtx.fillRect(0, 0, W, H);

  saCtx.clearRect(0, 0, SW, SH);
  shCtx.fillStyle = 'rgb(128,128,128)';
  shCtx.fillRect(0, 0, SW, SH);
  saoCtx.fillStyle = 'rgb(255,255,255)';
  saoCtx.fillRect(0, 0, SW, SH);

  // 1. Richer sun-warmed golden-olive-peach-tan base (calibrated against image_6 & image_7 under AgX).
  const aImg = aCtx.createImageData(W, H);
  const aData = aImg.data;
  const baseRough = new Float32Array(W * H);

  const dorsalMaskU = new Float32Array(W);
  const palmMaskU = new Float32Array(W);
  const radialMaskU = new Float32Array(W);
  const ulnarMaskU = new Float32Array(W);
  const centerHollowU = new Float32Array(W);
  const thenarU = new Float32Array(W);
  const hypoU = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const u = x / W;
    dorsalMaskU[x] = periodicBell(u, 0.25, 0.23);
    palmMaskU[x] = periodicBell(u, 0.75, 0.17);
    radialMaskU[x] = periodicBell(u, 0.50, 0.11);
    ulnarMaskU[x] = periodicBell(u, 0.0, 0.11);
    centerHollowU[x] = periodicBell(u, 0.745, 0.056);
    thenarU[x] = periodicBell(u, 0.62, 0.055);
    hypoU[x] = periodicBell(u, 0.88, 0.052);
  }

  const mSize = micro.size;
  const nSize = macro.size;
  const nMask = nSize - 1;
  const macroX0 = new Int32Array(W);
  const macroX1 = new Int32Array(W);
  const macroTX = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const fx = (x / W) * nSize;
    const ix = Math.floor(fx);
    macroX0[x] = ix & nMask;
    macroX1[x] = (ix + 1) & nMask;
    macroTX[x] = fx - ix;
  }

  for (let y = 0; y < H; y++) {
    const v = y / H;
    const isPalmZoneV = 1 - smoothstep(0.16, 0.25, v);
    const isHandV = 1 - smoothstep(0.14, 0.24, v);
    const isForearmOuterV = smoothstep(0.20, 0.45, v);
    const elbowWarmth = smoothstep(0.75, 1.0, v) * 0.48;
    const wristPink = Math.exp(-0.5 * ((v - 0.205) / 0.032) * ((v - 0.205) / 0.032));
    const knuckleWarmth = (1 - smoothstep(0.0, 0.088, v)) * 0.92;
    const webWarmth = 1 - smoothstep(0.0, 0.045, v);
    const chV = Math.exp(-0.5 * ((v - 0.105) / 0.044) * ((v - 0.105) / 0.044));
    const thV = Math.exp(-0.5 * ((v - 0.132) / 0.058) * ((v - 0.132) / 0.058));
    const hyV = Math.exp(-0.5 * ((v - 0.132) / 0.062) * ((v - 0.132) / 0.062));
    const row = y * W;
    const mRow = (y & (mSize - 1)) * mSize;
    const fy = v * nSize;
    const iy = Math.floor(fy);
    const ty = fy - iy;
    const nRow0 = (iy & nMask) * nSize;
    const nRow1 = ((iy + 1) & nMask) * nSize;

    for (let x = 0; x < W; x++) {
      const dm = dorsalMaskU[x];
      const pm = palmMaskU[x];
      const rm = radialMaskU[x];
      const um = ulnarMaskU[x];

      const tan = clamp(dm * (0.72 + 0.28 * isForearmOuterV) + rm * 0.28 + um * 0.28, 0, 1);
      const volar = clamp(pm * (0.78 + 0.22 * isPalmZoneV), 0, 1);

      // Rich warm olive-peach base fading to golden-olive sun-tan on outer forearm & dorsum.
      let r = lerp(204, 174, tan);
      let g = lerp(152, 122, tan);
      let b = lerp(118, 86, tan);

      // Paler warm peach-pink palm & inner volar wrist.
      r = lerp(r, 214, volar * 0.68);
      g = lerp(g, 160, volar * 0.60);
      b = lerp(b, 134, volar * 0.58);

      if (isPalmZoneV > 0.01 && pm > 0.1) {
        const centerHollow = centerHollowU[x] * chV;
        const padBlush = clamp(thenarU[x] * thV + hypoU[x] * hyV * 0.92, 0, 1) * isPalmZoneV;
        r += padBlush * 13 + centerHollow * 4;
        g -= padBlush * 12 - centerHollow * 3;
        b -= padBlush * 10 - centerHollow * 4;
      }

      // Natural vascular capillary warmth at knuckles, interdigital webs, radial edge, wrist, elbow.
      const blush =
        dm * knuckleWarmth * 0.85 +
        webWarmth * 0.35 +
        rm * 0.32 * isHandV +
        wristPink * pm * 0.26 +
        elbowWarmth * (dm * 0.85 + um * 0.45);
      r += blush * 13;
      g -= blush * 13;
      b -= blush * 13;

      const mx0 = macroX0[x];
      const mx1 = macroX1[x];
      const mtx = macroTX[x];
      const nR0 = macro.r[nRow0 + mx0] + (macro.r[nRow0 + mx1] - macro.r[nRow0 + mx0]) * mtx;
      const nR1 = macro.r[nRow1 + mx0] + (macro.r[nRow1 + mx1] - macro.r[nRow1 + mx0]) * mtx;
      const nR = nR0 + (nR1 - nR0) * ty;
      const nG0 = macro.g[nRow0 + mx0] + (macro.g[nRow0 + mx1] - macro.g[nRow0 + mx0]) * mtx;
      const nG1 = macro.g[nRow1 + mx0] + (macro.g[nRow1 + mx1] - macro.g[nRow1 + mx0]) * mtx;
      const nG = nG0 + (nG1 - nG0) * ty;
      r += nR * 12.0 + nG * 4.5;
      g += nR * 6.0 + nG * 6.5;
      b += nR * 2.0 + nG * 8.0;

      const mIdx = mRow + (x & (mSize - 1));
      const mGain = 1 - volar * 0.35;
      const mAlb = micro.albedoDelta[mIdx] * mGain * 0.35;
      r += mAlb;
      g += mAlb * 0.90;
      b += mAlb * 0.84;

      const idx = row + x;
      const o = idx * 4;
      aData[o] = clampByte(r);
      aData[o + 1] = clampByte(g);
      aData[o + 2] = clampByte(b);
      aData[o + 3] = 255;

      // Matte-velvet human skin roughness: [0.76..0.86] body, [0.72] broad knuckle domes.
      let rgh = lerp(0.77, 0.83, tan) - volar * 0.02 - knuckleWarmth * dm * 0.055;
      rgh += nR * 0.04 + micro.roughDelta[mIdx] * mGain;
      baseRough[idx] = clamp(rgh, 0.72, 0.87);
    }
  }
  aCtx.putImageData(aImg, 0, 0);

  // 2. Soft 256×256 subdermal layer: subtle translucent olive-teal veins fading smoothly proximal to v = 0.42.
  const paintSoftVein = (
    ctrlUV: ReadonlyArray<readonly [number, number]>,
    widthSW: number,
    alpha: number,
    ridge: number,
    seed: number
  ) => {
    const curve = sampleOrganicCurve(ctrlUV, 7, 0.013, 0.008, seed);
    withWrapX(SW, (ox) => {
      // Wide feathered subdermal diffusion under warm dermis — never crisp ink lines!
      const pts = curve.map(([u, v]) => [u * SW + ox, v * SH] as const);
      strokeSmoothTapered(saCtx, pts, widthSW * 3.8, alpha * 0.34, [84, 106, 98], true);
      strokeSmoothTapered(saCtx, pts, widthSW * 2.2, alpha * 0.56, [72, 102, 98], true);
      strokeSmoothTapered(saCtx, pts, widthSW * 1.15, alpha * 0.85, [68, 98, 96], true);
      if (ridge > 0.01) {
        strokeSmoothTapered(shCtx, pts, widthSW * 2.0, ridge * 0.22, [148, 148, 148], true);
        strokeSmoothTapered(shCtx, pts, widthSW * 1.0, ridge * 0.26, [158, 158, 158], true);
      }
    });
  };

  // Dorsal metacarpal veins & arch — softly winding on hand/wrist only, fading completely out by v = 0.36!
  paintSoftVein([[0.155, 0.055], [0.172, 0.098], [0.212, 0.142], [0.242, 0.19], [0.268, 0.27], [0.278, 0.34]], 2.1, 0.18, 0.24, 1.2);
  paintSoftVein([[0.245, 0.050], [0.262, 0.090], [0.298, 0.132], [0.340, 0.178], [0.372, 0.26], [0.378, 0.34]], 2.3, 0.21, 0.28, 2.7);
  paintSoftVein([[0.348, 0.054], [0.368, 0.108], [0.402, 0.160], [0.432, 0.23], [0.442, 0.33]], 2.4, 0.20, 0.26, 4.1);
  paintSoftVein([[0.125, 0.114], [0.188, 0.136], [0.256, 0.118], [0.318, 0.140], [0.384, 0.126], [0.442, 0.152]], 1.85, 0.16, 0.18, 5.5);
  paintSoftVein([[0.114, 0.155], [0.094, 0.23], [0.082, 0.33]], 1.9, 0.14, 0.16, 6.9);
  paintSoftVein([[0.702, 0.208], [0.694, 0.27], [0.684, 0.34]], 1.8, 0.13, 0.08, 9.7);
  paintSoftVein([[0.768, 0.208], [0.782, 0.27], [0.788, 0.34]], 1.5, 0.11, 0.06, 11.1);
  paintSoftVein([[0.292, 0.128], [0.318, 0.088], [0.340, 0.068]], 1.3, 0.13, 0.10, 12.5);
  paintSoftVein([[0.432, 0.22], [0.478, 0.27], [0.498, 0.33]], 1.3, 0.11, 0.06, 13.9);

  // Smoothly fade soft subdermal vein layer to zero opacity between v = 0.22 and v = 0.36.
  saCtx.save();
  saCtx.globalCompositeOperation = 'destination-in';
  const veinFadeA = saCtx.createLinearGradient(0, 0.22 * SH, 0, 0.36 * SH);
  veinFadeA.addColorStop(0, 'rgba(255,255,255,1)');
  veinFadeA.addColorStop(1, 'rgba(255,255,255,0)');
  saCtx.fillStyle = veinFadeA;
  saCtx.fillRect(0, 0, SW, SH);
  saCtx.restore();

  shCtx.save();
  const veinFadeH = shCtx.createLinearGradient(0, 0.22 * SH, 0, 0.36 * SH);
  veinFadeH.addColorStop(0, 'rgba(128,128,128,0)');
  veinFadeH.addColorStop(1, 'rgba(128,128,128,1)');
  shCtx.fillStyle = veinFadeH;
  shCtx.fillRect(0, 0.22 * SH, SW, SH - 0.22 * SH);
  shCtx.restore();

  // Subtle soft extensor tendon shading (zero hard ribs!).
  const tendonRoutes: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
    [[0.095, 0.025], [0.138, 0.095], [0.196, 0.185]],
    [[0.185, 0.016], [0.206, 0.095], [0.234, 0.188]],
    [[0.285, 0.014], [0.275, 0.095], [0.266, 0.190]],
    [[0.390, 0.020], [0.354, 0.098], [0.312, 0.188]],
  ];
  const valleyRoutes: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
    [[0.140, 0.030], [0.172, 0.10], [0.215, 0.178]],
    [[0.235, 0.024], [0.240, 0.10], [0.250, 0.180]],
    [[0.338, 0.026], [0.314, 0.10], [0.290, 0.180]],
  ];
  for (let i = 0; i < valleyRoutes.length; i++) {
    const pts = sampleOrganicCurve(valleyRoutes[i], 5, 0.002, 0.001, i + 20).map(([u, v]) => [u * SW, v * SH] as const);
    strokeSmoothTapered(saoCtx, pts, 8.2, 0.14, [156, 156, 156], true);
    strokeSmoothTapered(saCtx, pts, 8.0, 0.09, [126, 80, 58], true);
    strokeSmoothTapered(shCtx, pts, 7.6, 0.18, [112, 112, 112], true);
  }
  for (let i = 0; i < tendonRoutes.length; i++) {
    const pts = sampleOrganicCurve(tendonRoutes[i], 5, 0.0015, 0.001, i + 30).map(([u, v]) => [u * SW, v * SH] as const);
    strokeSmoothTapered(saCtx, pts, 4.4, 0.09, [224, 180, 148], true);
    strokeSmoothTapered(shCtx, pts, 4.6, 0.24, [164, 164, 164], true);
  }

  // Soft dorsal MCP knuckle rosy pads (subtle warm dome, NOT walnut crinkles).
  const knuckles: ReadonlyArray<{ u: number; v: number; rx: number; ry: number }> = [
    { u: 0.095, v: 0.030, rx: 30, ry: 16 },
    { u: 0.185, v: 0.022, rx: 34, ry: 19 },
    { u: 0.285, v: 0.019, rx: 37, ry: 20 },
    { u: 0.390, v: 0.024, rx: 35, ry: 19 },
  ];
  for (const kn of knuckles) {
    const cx = kn.u * SW;
    const cy = kn.v * SH;
    const rx = (kn.rx / W) * SW * 1.5;
    const ry = (kn.ry / H) * SH * 1.65;
    const kg = saCtx.createRadialGradient(cx, cy, rx * 0.1, cx, cy, rx);
    kg.addColorStop(0, 'rgba(164,88,64,0.42)');
    kg.addColorStop(0.55, 'rgba(156,88,66,0.18)');
    kg.addColorStop(1, 'rgba(156,88,66,0)');
    saCtx.fillStyle = kg;
    saCtx.beginPath();
    saCtx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    saCtx.fill();

    const khg = shCtx.createRadialGradient(cx, cy, 0, cx, cy, rx * 0.9);
    khg.addColorStop(0, 'rgba(148,148,148,0.32)');
    khg.addColorStop(1, 'rgba(128,128,128,0)');
    shCtx.fillStyle = khg;
    shCtx.beginPath();
    shCtx.ellipse(cx, cy, rx * 0.9, ry * 0.9, 0, 0, Math.PI * 2);
    shCtx.fill();
  }

  const sbGrad = saoCtx.createRadialGradient(0.465 * SW, 0.158 * SH, 1, 0.465 * SW, 0.158 * SH, 13);
  sbGrad.addColorStop(0, 'rgba(160,160,160,0.28)');
  sbGrad.addColorStop(1, 'rgba(255,255,255,0)');
  saoCtx.fillStyle = sbGrad;
  saoCtx.beginPath();
  saoCtx.ellipse(0.465 * SW, 0.158 * SH, 13, 10, -0.35, 0, Math.PI * 2);
  saoCtx.fill();

  const pcGrad = saoCtx.createRadialGradient(0.75 * SW, 0.105 * SH, 2, 0.75 * SW, 0.105 * SH, 18);
  pcGrad.addColorStop(0, 'rgba(182,182,182,0.25)');
  pcGrad.addColorStop(1, 'rgba(255,255,255,0)');
  saoCtx.fillStyle = pcGrad;
  saoCtx.beginPath();
  saoCtx.ellipse(0.75 * SW, 0.105 * SH, 18, 12, 0, 0, Math.PI * 2);
  saoCtx.fill();

  aCtx.save();
  aCtx.imageSmoothingEnabled = true;
  aCtx.globalAlpha = 0.92;
  aCtx.drawImage(softACanvas, 0, 0, W, H);
  aCtx.restore();
  hCtx.drawImage(softHCanvas, 0, 0, W, H);
  aoCtx.drawImage(softAOCanvas, 0, 0, W, H);

  // 3. Soft organic creases (zero blackened crinkles!).
  const paintOrganicCrease = (
    ctrlUV: ReadonlyArray<readonly [number, number]>,
    widthPx: number,
    albedoRgb: readonly [number, number, number],
    albedoAlpha: number,
    heightDepth: number,
    aoDark: number,
    roughByte: number,
    seed: number,
    wrapXFlag = true,
    wobbleU = 0.0018,
    wobbleV = 0.0014
  ) => {
    const curve = sampleOrganicCurve(ctrlUV, 5, wobbleU, wobbleV, seed);
    const draw = (ox: number) => {
      const pts = curve.map(([u, v]) => [u * W + ox, v * H] as const);
      const minX = Math.min(pts[0][0], pts[pts.length - 1][0]);
      const maxX = Math.max(pts[0][0], pts[pts.length - 1][0]);
      if (maxX < -80 || minX > W + 80) return;

      strokeSmoothTapered(aCtx, pts, widthPx * 3.0, albedoAlpha * 0.24, albedoRgb, true);
      strokeSmoothTapered(aCtx, pts, widthPx * 1.0, albedoAlpha, albedoRgb, true);

      const deepByte = Math.max(58, Math.round(128 - heightDepth));
      const midByte = Math.max(82, Math.round(128 - heightDepth * 0.42));
      strokeSmoothTapered(hCtx, pts, widthPx * 2.4, 0.34, [midByte, midByte, midByte], true);
      strokeSmoothTapered(hCtx, pts, widthPx * 0.95, 0.65, [deepByte, deepByte, deepByte], true);

      const aoVal = Math.max(128, Math.round(255 - aoDark));
      strokeSmoothTapered(aoCtx, pts, widthPx * 2.6, 0.28, [aoVal, aoVal, aoVal], true);
      strokeSmoothTapered(aoCtx, pts, widthPx * 1.05, 0.48, [aoVal, aoVal, aoVal], true);

      strokeSmoothTapered(rCtx, pts, widthPx * 2.0, 0.55, [roughByte, roughByte, roughByte], true);
    };
    if (wrapXFlag) withWrapX(W, draw);
    else draw(0);
  };

  // Gentle soft MCP knuckle folds (drastically softened from blackened walnut crinkles!).
  for (let k = 0; k < knuckles.length; k++) {
    const kn = knuckles[k];
    for (let row = -2; row <= 2; row++) {
      const f = row / 2;
      const vMid = kn.v + f * 0.015;
      const halfU = lerp(0.025, 0.015, Math.abs(f));
      const bow = (row === 0 ? 0.0008 : row > 0 ? 0.003 : -0.0025) * (0.6 + Math.abs(f) * 0.4);
      paintOrganicCrease(
        [
          [kn.u - halfU, vMid - bow],
          [kn.u + (rng() - 0.5) * 0.004, vMid + (rng() - 0.5) * 0.001],
          [kn.u + halfU, vMid - bow],
        ],
        lerp(1.2, 0.72, Math.abs(f)),
        [124, 68, 48],
        lerp(0.26, 0.12, Math.abs(f)),
        lerp(28, 14, Math.abs(f)),
        lerp(36, 16, Math.abs(f)),
        214,
        k * 17 + row * 5,
        false,
        0.0009,
        0.001
      );
    }
    // Broad knuckle dome very gentle sheen (~0.73 vs matte forearm ~0.80).
    const rkg = rCtx.createRadialGradient(kn.u * W, kn.v * H, 2, kn.u * W, kn.v * H, kn.rx * 1.25);
    rkg.addColorStop(0, 'rgba(186,186,186,0.36)');
    rkg.addColorStop(1, `rgba(${ROUGH_NEUTRAL},${ROUGH_NEUTRAL},${ROUGH_NEUTRAL},0)`);
    rCtx.fillStyle = rkg;
    rCtx.beginPath();
    rCtx.ellipse(kn.u * W, kn.v * H, kn.rx * 1.25, kn.ry * 1.25, 0, 0, Math.PI * 2);
    rCtx.fill();
  }

  // Wrist transverse flexion/extension creases (seamless across u = 0 / 1!).
  const makeWristArc = (u0: number, u1: number, baseV: number, phase: number): Array<[number, number]> => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      const u = lerp(u0, u1, t);
      const wv = baseV + Math.sin(u * Math.PI * 2 * 3 + phase) * 0.002 + (rng() - 0.5) * 0.0009;
      pts.push([u, wv]);
    }
    return pts;
  };
  paintOrganicCrease(makeWristArc(0.88, 1.18, 0.194, 0.4), 1.2, [126, 76, 56], 0.18, 22, 28, 212, 41, true, 0.001, 0.001);
  paintOrganicCrease(makeWristArc(0.14, 0.49, 0.199, 1.2), 1.2, [126, 76, 56], 0.18, 22, 28, 212, 42, true, 0.001, 0.001);
  paintOrganicCrease(makeWristArc(0.92, 1.28, 0.214, 2.0), 1.25, [122, 74, 54], 0.20, 26, 32, 214, 43, true, 0.001, 0.001);
  paintOrganicCrease([[0.565, 0.194], [0.66, 0.199], [0.75, 0.196], [0.84, 0.201], [0.935, 0.194]], 1.7, [122, 70, 54], 0.36, 48, 62, 214, 45, false, 0.0012, 0.001);
  paintOrganicCrease([[0.578, 0.215], [0.665, 0.219], [0.758, 0.215], [0.845, 0.220], [0.922, 0.212]], 1.8, [120, 68, 52], 0.38, 52, 68, 216, 46, false, 0.0012, 0.001);

  // Thumb-web / radial snuffbox creases.
  paintOrganicCrease([[0.456, 0.065], [0.488, 0.095], [0.518, 0.132], [0.542, 0.168]], 1.5, [124, 72, 54], 0.26, 34, 44, 212, 51, false, 0.0012, 0.001);
  paintOrganicCrease([[0.478, 0.072], [0.506, 0.104], [0.534, 0.135]], 1.0, [128, 76, 56], 0.18, 22, 28, 210, 52, false, 0.001, 0.0008);

  // True volar palm lines (life, head, heart, fate, Apollo, MCP root).
  paintOrganicCrease([[0.580, 0.056], [0.612, 0.072], [0.646, 0.098], [0.668, 0.134], [0.678, 0.168], [0.684, 0.189]], 1.9, [136, 76, 60], 0.40, 52, 68, 216, 61, false, 0.0014, 0.0011);
  paintOrganicCrease([[0.582, 0.058], [0.635, 0.068], [0.700, 0.080], [0.768, 0.096], [0.832, 0.118], [0.876, 0.134]], 1.7, [138, 78, 62], 0.36, 48, 62, 214, 62, false, 0.0013, 0.0011);
  paintOrganicCrease([[0.928, 0.078], [0.870, 0.062], [0.802, 0.044], [0.732, 0.032], [0.668, 0.029]], 1.75, [136, 76, 60], 0.38, 50, 64, 216, 63, false, 0.0014, 0.0011);
  paintOrganicCrease([[0.742, 0.184], [0.738, 0.142], [0.730, 0.098], [0.720, 0.056]], 1.05, [142, 84, 66], 0.22, 26, 34, 210, 64, false, 0.0012, 0.0009);
  paintOrganicCrease([[0.822, 0.155], [0.818, 0.112], [0.812, 0.066]], 0.85, [144, 86, 68], 0.16, 20, 26, 208, 65, false, 0.001, 0.0009);
  paintOrganicCrease([[0.588, 0.015], [0.68, 0.012], [0.78, 0.014], [0.888, 0.019]], 1.25, [138, 78, 62], 0.24, 34, 44, 212, 66, false, 0.001, 0.0009);

  // Batched fine palmar skin mesh.
  aCtx.save();
  hCtx.save();
  aoCtx.save();
  aCtx.lineCap = 'round';
  hCtx.lineCap = 'round';
  aoCtx.lineCap = 'round';
  aCtx.beginPath();
  hCtx.beginPath();
  aoCtx.beginPath();
  for (let i = 0; i < 56; i++) {
    const su = 0.585 + rng() * 0.33;
    const sv = 0.025 + rng() * 0.155;
    const ang = (rng() - 0.5) * Math.PI * 1.15;
    const len = 0.022 + rng() * 0.044;
    const eu = clamp(su + Math.cos(ang) * len, 0.57, 0.93);
    const ev = clamp(sv + Math.sin(ang) * len * 0.52, 0.018, 0.186);
    const mu = (su + eu) * 0.5 + (rng() - 0.5) * 0.009;
    const mv = (sv + ev) * 0.5 + (rng() - 0.5) * 0.006;
    aCtx.moveTo(su * W, sv * H); aCtx.quadraticCurveTo(mu * W, mv * H, eu * W, ev * H);
    hCtx.moveTo(su * W, sv * H); hCtx.quadraticCurveTo(mu * W, mv * H, eu * W, ev * H);
    aoCtx.moveTo(su * W, sv * H); aoCtx.quadraticCurveTo(mu * W, mv * H, eu * W, ev * H);
  }
  aCtx.strokeStyle = 'rgba(138,80,62,0.14)';
  aCtx.lineWidth = 0.85;
  aCtx.stroke();
  hCtx.strokeStyle = 'rgba(104,104,104,0.28)';
  hCtx.lineWidth = 0.95;
  hCtx.stroke();
  aoCtx.strokeStyle = 'rgba(202,202,202,0.20)';
  aoCtx.lineWidth = 1.0;
  aoCtx.stroke();
  aCtx.restore();
  hCtx.restore();
  aoCtx.restore();

  // 4. Organic sun-kissed freckle clusters (#915a35, 2–7 px, alpha 0.38–0.72, ZERO on palm!).
  aCtx.save();
  for (let c = 0; c < 24; c++) {
    const cu = (0.04 + rng() * 0.42) % 1;
    const cv = 0.045 + rng() * 0.80;
    const count = 9 + Math.floor(rng() * 12);
    const spreadU = 0.032 + rng() * 0.052;
    const spreadV = 0.038 + rng() * 0.068;
    for (let i = 0; i < count; i++) {
      const u = (cu + (rng() + rng() - 1) * spreadU + 1) % 1;
      const v = clamp(cv + (rng() + rng() - 1) * spreadV, 0.03, 0.94);
      const volarClear = periodicBell(u, 0.75, 0.16);
      if (volarClear > 0.28) continue;
      const sunExpose = (1 - volarClear) * (v < 0.19 ? 0.95 : 1.0);
      if (rng() > sunExpose) continue;
      const radius = 1.6 + Math.pow(rng(), 1.45) * 3.8;
      const alpha = (0.28 + rng() * 0.28) * sunExpose;
      stampFreckle(aCtx, sprites, W, H, u, v, radius, alpha, rng, 2.4);
    }
  }
  for (let i = 0; i < 165; i++) {
    const u = rng();
    const v = 0.032 + rng() * 0.90;
    if (periodicBell(u, 0.75, 0.18) > 0.24) continue;
    const radius = 1.4 + rng() * 3.0;
    const alpha = 0.22 + rng() * 0.22;
    stampFreckle(aCtx, sprites, W, H, u, v, radius, alpha, rng, 2.4);
  }
  aCtx.restore();

  // 5. 10 distinct natural moles (nevi), aspect-compensated (2.4:1) so they render circular on 3D forearm!
  const moles: ReadonlyArray<{ u: number; v: number; r: number; dark: number }> = [
    { u: 0.245, v: 0.485, r: 7.4, dark: 0.95 }, // hero mid dorsal forearm
    { u: 0.335, v: 0.342, r: 6.2, dark: 0.90 }, // distal dorsal-radial forearm
    { u: 0.175, v: 0.615, r: 7.0, dark: 0.92 }, // mid-upper dorsal-ulnar forearm
    { u: 0.288, v: 0.708, r: 5.4, dark: 0.84 }, // upper dorsal forearm
    { u: 0.392, v: 0.562, r: 4.8, dark: 0.80 }, // radial forearm
    { u: 0.165, v: 0.118, r: 5.6, dark: 0.90 }, // dorsal hand near 4th/5th metacarpal
    { u: 0.322, v: 0.095, r: 5.0, dark: 0.86 }, // dorsal hand near index/middle metacarpal
    { u: 0.232, v: 0.162, r: 4.6, dark: 0.78 }, // distal dorsal hand near wrist
    { u: 0.452, v: 0.105, r: 5.8, dark: 0.88 }, // radial side of thumb metacarpal
    { u: 0.962, v: 0.382, r: 4.8, dark: 0.76 }, // lateral ulnar forearm (wraps cleanly)
  ];
  for (const m of moles) {
    // Hand region (v < 0.20) is slightly less axially stretched than forearm.
    const asp = m.v < 0.20 ? 1.55 : 2.4;
    stampMole(sprites, W, H, aCtx, hCtx, aoCtx, rCtx, m.u, m.v, m.r, m.dark, asp);
  }

  // 6. Dense, strictly coherent directional forearm & dorsal-hand hairs (~2125 forearm + ~150 hand).
  //    Flows smoothly wrist-ward (-v) & ulnar-ward (-u) with narrow ±9° jitter — zero X-crosses/twigs!
  interface HairSeg { sx: number; sy: number; mx: number; my: number; ex: number; ey: number; }
  const hairBuckets: HairSeg[][] = [[], [], [], []];
  const hairRootStyles: ReadonlyArray<string> = [
    'rgba(92,63,43,0.34)',   // #5c3f2b warm brown
    'rgba(111,78,53,0.30)',  // #6f4e35 golden-brown
    'rgba(77,52,34,0.38)',   // #4d3422 deeper brown
    'rgba(126,90,61,0.24)',  // #7e5a3d sunlit fine blond-brown
  ];
  const hairTipStyles: ReadonlyArray<string> = [
    'rgba(92,63,43,0.19)',
    'rgba(111,78,53,0.17)',
    'rgba(77,52,34,0.22)',
    'rgba(126,90,61,0.14)',
  ];
  const hairRootWidths: ReadonlyArray<number> = [0.95, 0.85, 1.05, 0.78];

  const pushHair = (u: number, v: number, lenPx: number, dirU: number, dirV: number, curl: number, bucket: number) => {
    const sy = v * H;
    const dx = dirU * lenPx;
    const dy = dirV * lenPx;
    const mx = dx * 0.52 - dirV * curl * lenPx;
    const my = dy * 0.52 + dirU * curl * lenPx;
    withWrapX(W, (ox) => {
      const sx = u * W + ox;
      if (sx < -lenPx - 8 || sx > W + lenPx + 8) return;
      hairBuckets[bucket].push({ sx, sy, mx: sx + mx, my: sy + my, ex: sx + dx, ey: sy + dy });
    });
  };

  // Base coherent flow angle in UV pixels (wrist-ward = -v, ulnar-ward = -u), accounting for 2.4:1 UV aspect.
  // dx = -0.74, dy = -0.67 => physical angle ~23° off wrist axis toward pinky/ulnar side!
  const baseFlowAng = Math.atan2(-0.67, -0.74);

  for (let i = 0; i < 2125; i++) {
    let u = rng();
    let tries = 0;
    while (tries < 6) {
      const palmClear = periodicBell(u, 0.75, 0.16);
      const keep = (1 - palmClear * 1.15) * (0.48 + 0.52 * (1 - Math.abs(wrapDistU(u, 0.23)) * 1.25));
      if (keep > 0.08 && rng() < keep) break;
      u = rng();
      tries++;
    }
    if (periodicBell(u, 0.75, 0.17) > 0.24) continue;
    const v = 0.22 + rng() * 0.68;
    const isOuterDorsal = periodicBell(u, 0.23, 0.25);
    const lenPx = lerp(17, 30, rng()) * lerp(0.80, 1.08, isOuterDorsal);
    // Smooth continuous lateral drift across dorsal arch (zero discontinuity at u = 0.25!).
    const smoothDrift = Math.sin(wrapDistU(u, 0.25) * Math.PI * 2) * 0.10;
    const ang = baseFlowAng + smoothDrift + (rng() - 0.5) * 0.30; // strictly ~±8.6° jitter
    const dirU = Math.cos(ang);
    const dirV = Math.sin(ang);
    const curl = 0.10 + (rng() - 0.5) * 0.08; // gentle uniform arc curvature
    pushHair(u, v, lenPx, dirU, dirV, curl, Math.floor(rng() * 4));
  }
  for (let i = 0; i < 150; i++) {
    const u = 0.04 + rng() * 0.41;
    // Fade hair density gently toward knuckles (v -> 0.04).
    const v = 0.048 + Math.pow(rng(), 0.78) * 0.155;
    const lenPx = 11 + rng() * 17;
    const smoothDrift = Math.sin(wrapDistU(u, 0.25) * Math.PI * 2) * 0.08;
    const ang = baseFlowAng + smoothDrift + (rng() - 0.5) * 0.28;
    pushHair(u, v, lenPx, Math.cos(ang), Math.sin(ang), 0.10 + (rng() - 0.5) * 0.07, Math.floor(rng() * 4));
  }

  aCtx.save();
  hCtx.save();
  rCtx.save();
  aCtx.lineCap = 'round';
  hCtx.lineCap = 'round';
  rCtx.lineCap = 'round';
  hCtx.beginPath();
  rCtx.beginPath();
  for (let b = 0; b < 4; b++) {
    const segs = hairBuckets[b];
    if (!segs.length) continue;
    aCtx.beginPath();
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      aCtx.moveTo(s.sx, s.sy);
      aCtx.quadraticCurveTo((s.sx + s.mx) * 0.5, (s.sy + s.my) * 0.5, s.mx, s.my);
      hCtx.moveTo(s.sx, s.sy);
      hCtx.quadraticCurveTo(s.mx, s.my, s.ex, s.ey);
      rCtx.moveTo(s.sx, s.sy);
      rCtx.quadraticCurveTo(s.mx, s.my, s.ex, s.ey);
    }
    aCtx.strokeStyle = hairRootStyles[b];
    aCtx.lineWidth = hairRootWidths[b];
    aCtx.stroke();

    aCtx.beginPath();
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      aCtx.moveTo(s.mx, s.my);
      aCtx.quadraticCurveTo((s.mx + s.ex) * 0.5, (s.my + s.ey) * 0.5, s.ex, s.ey);
    }
    aCtx.strokeStyle = hairTipStyles[b];
    aCtx.lineWidth = Math.max(0.55, hairRootWidths[b] * 0.60);
    aCtx.stroke();
  }
  hCtx.strokeStyle = 'rgba(134,134,134,0.08)';
  hCtx.lineWidth = 0.72;
  hCtx.stroke();
  rCtx.strokeStyle = 'rgba(212,212,212,0.14)';
  rCtx.lineWidth = 0.80;
  rCtx.stroke();
  aCtx.restore();
  hCtx.restore();
  rCtx.restore();

  // 7. Typed-array composition pass + wrap-X Sobel normal map (ultra-fine aspect-compensated grain).
  const hRaw = hCtx.getImageData(0, 0, W, H).data;
  const aoRaw = aoCtx.getImageData(0, 0, W, H).data;
  const rRaw = rCtx.getImageData(0, 0, W, H).data;

  const total = W * H;
  const heightField = new Float32Array(total);
  const aoOutImg = aoCtx.createImageData(W, H);
  const aoOut = aoOutImg.data;
  const rOutImg = rCtx.createImageData(W, H);
  const rOut = rOutImg.data;

  for (let y = 0; y < H; y++) {
    const row = y * W;
    // Sample micro-tile at 2x density along axial V so pores stay physically square/round on forearm.
    const mRow = ((y * 2) & (mSize - 1)) * mSize;
    const v = y / H;
    const handSmooth = smoothstep(0.14, 0.25, v);
    for (let x = 0; x < W; x++) {
      const i = row + x;
      const p = i * 4;
      const mIdx = mRow + (x & (mSize - 1));
      const volar = palmMaskU[x] * (1 - handSmooth * 0.35);

      const paintedH = (hRaw[p] - 128) / 128;
      // Tactile fine dermal grain — far softer than Pass 1, avoids airbrushed clay up close!
      const microH = micro.height[mIdx] * lerp(0.055, 0.080, 1 - volar * 0.4);
      heightField[i] = paintedH * 0.88 + microH;

      const aoVal = clampByte(aoRaw[p] * micro.aoMul[mIdx]);
      aoOut[p] = aoVal;
      aoOut[p + 1] = aoVal;
      aoOut[p + 2] = aoVal;
      aoOut[p + 3] = 255;

      const featR = rRaw[p] / 255;
      const featWeight = clamp(Math.abs(rRaw[p] - ROUGH_NEUTRAL) / 14, 0, 0.72);
      const finalR = clamp(lerp(baseRough[i], featR, featWeight), 0.72, 0.88);
      const rByte = clampByte(finalR * 255);
      rOut[p] = rByte;
      rOut[p + 1] = rByte;
      rOut[p + 2] = rByte;
      rOut[p + 3] = 255;
    }
  }

  aoCtx.putImageData(aoOutImg, 0, 0);
  rCtx.putImageData(rOutImg, 0, 0);

  const nCanvas = buildNormalCanvasFromHeight(heightField, W, H, 1.25, true);
  if (!nCanvas) return null;

  return {
    map: finalizeTexture(aCanvas, true, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, 8),
    normalMap: finalizeTexture(nCanvas, false, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, 8),
    roughnessMap: finalizeTexture(rCanvas, false, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, 8),
    aoMap: finalizeTexture(aoCanvas, false, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, 4),
  };
}

/**
 * Generates the 512×512 anatomical finger PBR texture set.
 * Roughness strictly in [0.58..0.86] to eliminate glossy waxy hotdog streaks on binocular grip.
 * UV contract (flipY = false):
 *   u = 0.25 dorsal top, 0.75 volar bottom (RepeatWrapping)
 *   v = 0.0 MCP base -> 0.42 PIP joint -> 0.72 DIP joint -> 1.0 tip (ClampToEdgeWrapping)
 */
function buildFingerTextures(
  micro: MicroTile,
  macro: MacroNoiseTile,
  sprites: SoftSprites
): SkinTextureSet | null {
  const W = 512;
  const H = 512;
  const SW = 128;
  const SH = 128;
  const ROUGH_NEUTRAL = 204;

  const albedoPair = makeCanvas(W, H);
  const heightPair = makeCanvas(W, H);
  const aoPair = makeCanvas(W, H);
  const roughPair = makeCanvas(W, H);
  const softAPair = makeCanvas(SW, SH);
  const softHPair = makeCanvas(SW, SH);
  const softAOPair = makeCanvas(SW, SH);
  if (!albedoPair || !heightPair || !aoPair || !roughPair || !softAPair || !softHPair || !softAOPair) {
    return null;
  }

  const [aCanvas, aCtx] = albedoPair;
  const [, hCtx] = heightPair;
  const [aoCanvas, aoCtx] = aoPair;
  const [rCanvas, rCtx] = roughPair;
  const [softACanvas, saCtx] = softAPair;
  const [softHCanvas, shCtx] = softHPair;
  const [softAOCanvas, saoCtx] = softAOPair;
  const rng = mulberry32(0x3f1b8d4);

  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, W, H);
  aoCtx.fillStyle = 'rgb(255,255,255)';
  aoCtx.fillRect(0, 0, W, H);
  rCtx.fillStyle = `rgb(${ROUGH_NEUTRAL},${ROUGH_NEUTRAL},${ROUGH_NEUTRAL})`;
  rCtx.fillRect(0, 0, W, H);
  saCtx.clearRect(0, 0, SW, SH);
  shCtx.fillStyle = 'rgb(128,128,128)';
  shCtx.fillRect(0, 0, SW, SH);
  saoCtx.fillStyle = 'rgb(255,255,255)';
  saoCtx.fillRect(0, 0, SW, SH);

  const aImg = aCtx.createImageData(W, H);
  const aData = aImg.data;
  const baseRough = new Float32Array(W * H);
  const mSize = micro.size;
  const nSize = macro.size;
  const nMask = nSize - 1;
  const macroX0 = new Int32Array(W);
  const macroX1 = new Int32Array(W);
  const macroTX = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const fx = (x / W) * nSize;
    const ix = Math.floor(fx);
    macroX0[x] = ix & nMask;
    macroX1[x] = (ix + 1) & nMask;
    macroTX[x] = fx - ix;
  }

  const dorsalU = new Float32Array(W);
  const volarU = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const u = x / W;
    dorsalU[x] = periodicBell(u, 0.25, 0.24);
    volarU[x] = periodicBell(u, 0.75, 0.22);
  }

  for (let y = 0; y < H; y++) {
    const v = y / H;
    const tipBlush = smoothstep(0.75, 0.96, v);
    const baseBlush = 1 - smoothstep(0.0, 0.14, v);
    const pipBand = Math.exp(-0.5 * ((v - 0.42) / 0.055) * ((v - 0.42) / 0.055));
    const dipBand = Math.exp(-0.5 * ((v - 0.715) / 0.045) * ((v - 0.715) / 0.045));
    const jointWarm = clamp(pipBand + dipBand * 0.85, 0, 1);
    const row = y * W;
    const mRow = (y & (mSize - 1)) * mSize;
    const fy = v * nSize;
    const iy = Math.floor(fy);
    const ty = fy - iy;
    const nRow0 = (iy & nMask) * nSize;
    const nRow1 = ((iy + 1) & nMask) * nSize;

    for (let x = 0; x < W; x++) {
      const dm = dorsalU[x];
      const vm = volarU[x];

      // Rich sun-warmed dorsal golden-olive-peach matching arm seamlessly.
      let r = lerp(204, 178, dm);
      let g = lerp(152, 126, dm);
      let b = lerp(118, 92, dm);

      r = lerp(r, 214, vm * 0.62);
      g = lerp(g, 160, vm * 0.54);
      b = lerp(b, 134, vm * 0.52);

      // Soft warm vascular tint at PIP/DIP joints & interdigital base (restrained to avoid orange stripe).
      const kn = jointWarm * dm;
      r += kn * 3;
      g -= kn * 9;
      b -= kn * 9;

      r += baseBlush * 6;
      g -= baseBlush * 5;
      b -= baseBlush * 6;

      // Rosy capillary blush at fingertip pad & distal sides.
      const blush = tipBlush * (0.50 + 0.50 * vm);
      r += blush * 13;
      g -= blush * 15;
      b -= blush * 14;

      const mx0 = macroX0[x];
      const mx1 = macroX1[x];
      const mtx = macroTX[x];
      const nR0 = macro.r[nRow0 + mx0] + (macro.r[nRow0 + mx1] - macro.r[nRow0 + mx0]) * mtx;
      const nR1 = macro.r[nRow1 + mx0] + (macro.r[nRow1 + mx1] - macro.r[nRow1 + mx0]) * mtx;
      const nR = nR0 + (nR1 - nR0) * ty;
      const nG0 = macro.g[nRow0 + mx0] + (macro.g[nRow0 + mx1] - macro.g[nRow0 + mx0]) * mtx;
      const nG1 = macro.g[nRow1 + mx0] + (macro.g[nRow1 + mx1] - macro.g[nRow1 + mx0]) * mtx;
      const nG = nG0 + (nG1 - nG0) * ty;
      r += nR * 9.0 + nG * 3.5;
      g += nR * 4.5 + nG * 5.0;
      b += nR * 1.8 + nG * 6.0;

      const mIdx = mRow + (x & (mSize - 1));
      const mGain = 1 - vm * 0.35;
      const mAlb = micro.albedoDelta[mIdx] * mGain * 0.32;
      r += mAlb;
      g += mAlb * 0.90;
      b += mAlb * 0.86;

      const idx = row + x;
      const o = idx * 4;
      aData[o] = clampByte(r);
      aData[o + 1] = clampByte(g);
      aData[o + 2] = clampByte(b);
      aData[o + 3] = 255;

      // Matte-velvet human finger skin ([0.72..0.88], dorsal ~0.78–0.86 to kill plastic hotdog streaks).
      let rgh = lerp(0.77, 0.84, dm) - vm * 0.02 - jointWarm * dm * 0.045 - tipBlush * 0.025;
      rgh += nR * 0.035 + micro.roughDelta[mIdx] * mGain;
      baseRough[idx] = clamp(rgh, 0.72, 0.87);
    }
  }
  aCtx.putImageData(aImg, 0, 0);

  // Soft 128×128 periungual nail-fold mound & warm recessed cuticle shading.
  const nfTopS = 0.77 * SH;
  const nfBotS = 0.96 * SH;
  const traceFold = (ctx: CanvasRenderingContext2D, sx: number, sy: number, hw: number, exp: number) => {
    ctx.beginPath();
    ctx.moveTo(sx - hw - exp, nfBotS * (sy / SH));
    ctx.lineTo(sx - hw - exp, (nfTopS + 8) * (sy / SH));
    ctx.quadraticCurveTo(sx - hw - exp, nfTopS * (sy / SH) - exp, sx, (nfTopS - 2.5) * (sy / SH) - exp);
    ctx.quadraticCurveTo(sx + hw + exp, nfTopS * (sy / SH) - exp, sx + hw + exp, (nfTopS + 8) * (sy / SH));
    ctx.lineTo(sx + hw + exp, nfBotS * (sy / SH));
  };
  saCtx.lineCap = 'round';
  shCtx.lineCap = 'round';
  saoCtx.lineCap = 'round';
  traceFold(saCtx, 0.25 * SW, SH, 0.095 * SW, 2.0);
  saCtx.strokeStyle = 'rgba(182,108,90,0.44)';
  saCtx.lineWidth = 4.6;
  saCtx.stroke();
  traceFold(shCtx, 0.25 * SW, SH, 0.095 * SW, 1.8);
  shCtx.strokeStyle = 'rgba(166,166,166,0.46)';
  shCtx.lineWidth = 3.6;
  shCtx.stroke();
  traceFold(saoCtx, 0.25 * SW, SH, 0.095 * SW, 0);
  saoCtx.strokeStyle = 'rgba(132,132,132,0.48)';
  saoCtx.lineWidth = 3.0;
  saoCtx.stroke();

  aCtx.drawImage(softACanvas, 0, 0, W, H);
  hCtx.drawImage(softHCanvas, 0, 0, W, H);
  aoCtx.drawImage(softAOCanvas, 0, 0, W, H);

  // Softer, thinner, warm-rose arched PIP & DIP skin folds (zero hash-mark cracks!).
  const drawAccordionJoint = (centerV: number, halfSpanV: number, lines: number, archV: number, halfU: number, seedBase: number) => {
    for (let i = 0; i < lines; i++) {
      const f = i / (lines - 1) - 0.5;
      const vMid = centerV + f * halfSpanV * 2;
      const centerW = 1 - Math.abs(f) * 0.65;
      const subHalfU = halfU * (1 - Math.abs(f) * 0.22);
      const bow = (f === 0 ? 0.2 : f > 0 ? 0.85 : -0.85) * archV * (0.65 + Math.abs(f) * 0.55);
      const uC = 0.25 + (rng() - 0.5) * 0.008;
      const curve = sampleOrganicCurve(
        [
          [uC - subHalfU, vMid - bow],
          [uC, vMid + (rng() - 0.5) * 0.0018],
          [uC + subHalfU, vMid - bow],
        ],
        5,
        0.001,
        0.0014,
        seedBase + i * 7
      );
      const pts = curve.map(([u, v]) => [u * W, v * H] as const);
      const lw = lerp(0.75, 1.35, centerW);

      strokeSmoothTapered(aCtx, pts, lw * 2.2, 0.08 + centerW * 0.05, [138, 78, 60], true);
      strokeSmoothTapered(aCtx, pts, lw * 0.9, 0.10 + centerW * 0.08, [126, 70, 54], true);

      strokeSmoothTapered(hCtx, pts, lw * 1.8, 0.18, [104, 104, 104], true);
      strokeSmoothTapered(hCtx, pts, lw * 0.9, 0.34, [88, 88, 88], true);

      strokeSmoothTapered(aoCtx, pts, lw * 2.1, 0.14, [180, 180, 180], true);
      strokeSmoothTapered(aoCtx, pts, lw * 1.0, 0.24, [168, 168, 168], true);

      strokeSmoothTapered(rCtx, pts, lw * 1.7, 0.42, [216, 216, 216], true);
    }
  };
  drawAccordionJoint(0.42, 0.052, 5, 0.010, 0.155, 200);
  drawAccordionJoint(0.715, 0.044, 4, 0.0085, 0.145, 260);

  // Soft parallel double volar joint flexion creases.
  const drawVolarDoubleCrease = (centerV: number, gapV: number, halfU: number, strength: number, seedBase: number) => {
    for (let k = 0; k < 2; k++) {
      const dir = k === 0 ? -1 : 1;
      const cv = centerV + dir * gapV * 0.5;
      const curve = sampleOrganicCurve(
        [
          [0.75 - halfU, cv + 0.002],
          [0.75 - halfU * 0.35, cv - 0.0012],
          [0.75 + halfU * 0.35, cv - 0.0008],
          [0.75 + halfU, cv + 0.002],
        ],
        5,
        0.001,
        0.001,
        seedBase + k * 11
      );
      const pts = curve.map(([u, v]) => [u * W, v * H] as const);
      const lw = 1.15 + strength * 0.4;
      strokeSmoothTapered(aCtx, pts, lw * 2.2, 0.14 + strength * 0.08, [132, 72, 56], true);
      strokeSmoothTapered(aCtx, pts, lw * 0.9, 0.24 + strength * 0.16, [118, 64, 48], true);
      strokeSmoothTapered(hCtx, pts, lw * 1.0, 0.65, [62, 62, 62], true);
      strokeSmoothTapered(aoCtx, pts, lw * 2.0, 0.36, [146, 146, 146], true);
      strokeSmoothTapered(rCtx, pts, lw * 1.6, 0.48, [214, 214, 214], true);
    }
  };
  drawVolarDoubleCrease(0.39, 0.021, 0.20, 0.85, 310);
  drawVolarDoubleCrease(0.71, 0.018, 0.19, 0.80, 340);
  drawVolarDoubleCrease(0.055, 0.016, 0.19, 0.42, 370);

  // Recessed warm-brown cuticle & periungual border groove tucked tightly around nail rim.
  aCtx.save();
  hCtx.save();
  rCtx.save();
  traceFold(aCtx, 0.25 * W, H, 0.095 * W, 0);
  aCtx.strokeStyle = 'rgba(134,82,64,0.42)';
  aCtx.lineWidth = 2.6;
  aCtx.stroke();
  traceFold(hCtx, 0.25 * W, H, 0.095 * W, 0);
  hCtx.strokeStyle = 'rgba(68,68,68,0.62)';
  hCtx.lineWidth = 2.6;
  hCtx.stroke();
  traceFold(rCtx, 0.25 * W, H, 0.095 * W, 6.0);
  rCtx.strokeStyle = 'rgba(164,164,164,0.42)';
  rCtx.lineWidth = 6.0;
  rCtx.stroke();
  aCtx.restore();
  hCtx.restore();
  rCtx.restore();

  // Warm finger freckles, 3 circular pinpoint moles (1.6:1 aspect-compensated), 80 coherent proximal dorsal hairs.
  aCtx.save();
  for (let i = 0; i < 42; i++) {
    const u = 0.05 + rng() * 0.40;
    const v = 0.05 + rng() * 0.56;
    stampFreckle(aCtx, sprites, W, H, u, v, 1.0 + rng() * 2.0, 0.22 + rng() * 0.22, rng, 1.6);
  }
  aCtx.restore();
  stampMole(sprites, W, H, aCtx, hCtx, aoCtx, rCtx, 0.185, 0.192, 3.2, 0.88, 1.6);
  stampMole(sprites, W, H, aCtx, hCtx, aoCtx, rCtx, 0.342, 0.278, 2.5, 0.78, 1.6);
  stampMole(sprites, W, H, aCtx, hCtx, aoCtx, rCtx, 0.245, 0.118, 2.2, 0.74, 1.6);

  aCtx.save();
  hCtx.save();
  aCtx.lineCap = 'round';
  aCtx.beginPath();
  hCtx.beginPath();
  const fingerHairAng = Math.atan2(0.76, -0.65); // smooth sweeping distal-ulnar flow
  for (let i = 0; i < 80; i++) {
    const u = 0.10 + rng() * 0.30;
    const v = 0.08 + rng() * 0.26;
    const sx = u * W;
    const sy = v * H;
    const len = 8 + rng() * 11;
    const ang = fingerHairAng + (rng() - 0.5) * 0.28; // ±8° strict coherence
    const dx = Math.cos(ang) * len;
    const dy = Math.sin(ang) * len;
    const mx = sx + dx * 0.52 - dy * 0.08;
    const my = sy + dy * 0.52 + dx * 0.08;
    aCtx.moveTo(sx, sy);
    aCtx.quadraticCurveTo(mx, my, sx + dx, sy + dy);
    hCtx.moveTo(sx, sy);
    hCtx.lineTo(sx + dx, sy + dy);
  }
  aCtx.strokeStyle = 'rgba(90,62,42,0.28)';
  aCtx.lineWidth = 0.78;
  aCtx.stroke();
  hCtx.strokeStyle = 'rgba(136,136,136,0.08)';
  hCtx.lineWidth = 0.65;
  hCtx.stroke();
  aCtx.restore();
  hCtx.restore();

  // Typed-array composition + subtle fingertip whorl dermatoglyphics (volar v > 0.80).
  const hRaw = hCtx.getImageData(0, 0, W, H).data;
  const aoRaw = aoCtx.getImageData(0, 0, W, H).data;
  const rRaw = rCtx.getImageData(0, 0, W, H).data;
  const total = W * H;
  const heightField = new Float32Array(total);
  const aoOutImg = aoCtx.createImageData(W, H);
  const aoOut = aoOutImg.data;
  const rOutImg = rCtx.createImageData(W, H);
  const rOut = rOutImg.data;

  for (let y = 0; y < H; y++) {
    const row = y * W;
    const mRow = (y & (mSize - 1)) * mSize;
    const v = y / H;
    const inPadV = v > 0.78;
    for (let x = 0; x < W; x++) {
      const i = row + x;
      const p = i * 4;
      const mIdx = mRow + (x & (mSize - 1));
      const vm = volarU[x];

      let fpRidge = 0;
      if (inPadV) {
        const u = x / W;
        const du = (u - 0.75) / 0.175;
        const dv = (v - 0.895) / 0.088;
        const r2 = du * du + dv * dv;
        if (r2 < 1.0) {
          const padEnv = (1 - r2) * (1 - r2);
          const dist = Math.sqrt(du * du * 0.78 + (dv + 0.12) * (dv + 0.12) * 1.15);
          const ridge = Math.sin((dist * 21.0 + du * 1.4 - dv * 0.8) * Math.PI * 2);
          fpRidge = ridge * padEnv * 0.06;
        }
      }

      const paintedH = (hRaw[p] - 128) / 128;
      const microH = micro.height[mIdx] * lerp(0.052, 0.075, 1 - vm * 0.42);
      heightField[i] = paintedH * 0.88 + microH + fpRidge;

      const aoVal = clampByte(aoRaw[p] * micro.aoMul[mIdx]);
      aoOut[p] = aoVal;
      aoOut[p + 1] = aoVal;
      aoOut[p + 2] = aoVal;
      aoOut[p + 3] = 255;

      const featR = rRaw[p] / 255;
      const featWeight = clamp(Math.abs(rRaw[p] - ROUGH_NEUTRAL) / 14, 0, 0.72);
      const finalR = clamp(lerp(baseRough[i], featR, featWeight), 0.72, 0.88);
      const rByte = clampByte(finalR * 255);
      rOut[p] = rByte;
      rOut[p + 1] = rByte;
      rOut[p + 2] = rByte;
      rOut[p + 3] = 255;
    }
  }
  aoCtx.putImageData(aoOutImg, 0, 0);
  rCtx.putImageData(rOutImg, 0, 0);

  const nCanvas = buildNormalCanvasFromHeight(heightField, W, H, 1.25, true);
  if (!nCanvas) return null;

  return {
    map: finalizeTexture(aCanvas, true, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, 8),
    normalMap: finalizeTexture(nCanvas, false, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, 8),
    roughnessMap: finalizeTexture(rCanvas, false, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, 8),
    aoMap: finalizeTexture(aoCanvas, false, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, 4),
  };
}

/**
 * Generates the 512×512 anatomical fingernail PBR texture set.
 * Warm translucent rosy-peach bed (#d29b8b), muted lunula (#e6cfc2), thin warm-ivory free edge (#e5d6c6),
 * soft recessed warm-brown cuticle border (#946350), and restrained roughness [0.28..0.48].
 * UV contract (flipY = false):
 *   u ∈ [0, 1] across width, v = 0 cuticle -> v = 1 free edge (ClampToEdgeWrapping both axes).
 */
function buildNailTextures(): SkinTextureSet | null {
  const W = 512;
  const H = 512;
  const albedoPair = makeCanvas(W, H);
  const roughPair = makeCanvas(W, H);
  if (!albedoPair || !roughPair) return null;

  const [aCanvas, aCtx] = albedoPair;
  const [rCanvas, rCtx] = roughPair;
  const rng = mulberry32(0x91e4c2a);

  const aImg = aCtx.createImageData(W, H);
  const aData = aImg.data;
  const rImg = rCtx.createImageData(W, H);
  const rData = rImg.data;
  const heightField = new Float32Array(W * H);

  const ridgeRaw = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const u = x / W;
    ridgeRaw[x] =
      Math.sin(u * Math.PI * 2 * 22) * 0.22 +
      Math.sin(u * Math.PI * 2 * 49 + 1.1) * 0.16 +
      (rng() - 0.5) * 0.30;
  }
  const ridgeTmp = new Float32Array(W);
  const ridgeProf = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const l = x > 0 ? x - 1 : 0;
    const r = x < W - 1 ? x + 1 : W - 1;
    ridgeTmp[x] = (ridgeRaw[l] + 2 * ridgeRaw[x] + ridgeRaw[r]) * 0.25;
  }
  for (let x = 0; x < W; x++) {
    const l = x > 0 ? x - 1 : 0;
    const r = x < W - 1 ? x + 1 : W - 1;
    ridgeProf[x] = (ridgeTmp[l] + 2 * ridgeTmp[x] + ridgeTmp[r]) * 0.25;
  }

  const archU = new Float32Array(W);
  const lateralU = new Float32Array(W);
  const lunulaTopU = new Float32Array(W);
  const lunulaFadeU = new Float32Array(W);
  const bandCenterU = new Float32Array(W);
  const freeEdgeStartU = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const u = x / W;
    const du = (u - 0.5) * 2;
    const arch = du * du;
    const absDu = Math.abs(du);
    const wave = Math.sin(u * Math.PI * 7) * 0.004;
    archU[x] = arch;
    lateralU[x] = smoothstep(0.48, 1.0, absDu);
    lunulaTopU[x] = 0.20 - arch * 0.14;
    lunulaFadeU[x] = 1 - smoothstep(0.48, 0.86, absDu);
    bandCenterU[x] = 0.84 - arch * 0.038 + wave;
    freeEdgeStartU[x] = 0.86 - arch * 0.038 + wave;
  }

  for (let y = 0; y < H; y++) {
    const v = y / H;
    const row = y * W;
    const vMod = 0.72 + 0.28 * Math.sin(v * Math.PI * 3.0 + 0.6);
    const lunulaStartV = smoothstep(0.03, 0.085, v);
    for (let x = 0; x < W; x++) {
      const arch = archU[x];
      const lateralShadow = lateralU[x];
      const cuticleAO = 1 - smoothstep(0.0, 0.125 + arch * 0.04, v);

      // Rich rosy-peach nail bed (#bc8170 = 188, 129, 112) — resists sky blowout!
      let r = 188 - arch * 18;
      let g = 129 - arch * 16;
      let b = 112 - arch * 14;

      // Very subtle muted lunula (#d6b7a8).
      const lunulaTop = lunulaTopU[x];
      const lunulaMask =
        lunulaStartV *
        (1 - smoothstep(lunulaTop - 0.075, lunulaTop + 0.03, v)) *
        lunulaFadeU[x];
      r = lerp(r, 214, lunulaMask * 0.38);
      g = lerp(g, 183, lunulaMask * 0.40);
      b = lerp(b, 168, lunulaMask * 0.42);

      // Subtle pink-red onychodermal band.
      const dBand = (v - bandCenterU[x]) * 42.0;
      const onycho = dBand * dBand < 16 ? Math.exp(-0.5 * dBand * dBand) : 0;
      r = lerp(r, 174, onycho * 0.34);
      g = lerp(g, 102, onycho * 0.36);
      b = lerp(b, 94, onycho * 0.34);

      // Thin warm-ivory free edge (#d7c1ad, v >= 0.86).
      const freeEdgeStart = freeEdgeStartU[x];
      const freeEdge = smoothstep(freeEdgeStart - 0.022, freeEdgeStart + 0.032, v);
      r = lerp(r, 215, freeEdge * 0.68);
      g = lerp(g, 193, freeEdge * 0.68);
      b = lerp(b, 173, freeEdge * 0.66);

      const striation = ridgeProf[x] * vMod * (1 - cuticleAO * 0.5);
      r += striation * 2.2;
      g += striation * 1.9;
      b += striation * 1.7;

      // Recessed warm-brown cuticle border (#8a5946) & strong lateral fold tuck shading.
      r = lerp(r, 138, cuticleAO * 0.64);
      g = lerp(g, 89, cuticleAO * 0.66);
      b = lerp(b, 70, cuticleAO * 0.68);
      const sideMul = 1 - lateralShadow * 0.28;
      r *= sideMul;
      g *= sideMul * (1 - lateralShadow * 0.04);
      b *= sideMul * (1 - lateralShadow * 0.05);

      const i = row + x;
      const p = i * 4;
      aData[p] = clampByte(r);
      aData[p + 1] = clampByte(g);
      aData[p + 2] = clampByte(b);
      aData[p + 3] = 255;

      heightField[i] = striation * 0.028 - cuticleAO * 0.28 + freeEdge * 0.04;

      // Restrained natural nail roughness strictly in [0.38..0.56].
      const rgh = clamp(
        0.41 +
          Math.abs(striation) * 0.03 +
          cuticleAO * 0.10 +
          freeEdge * 0.08 +
          lateralShadow * 0.06,
        0.38,
        0.56
      );
      const rByte = clampByte(rgh * 255);
      rData[p] = rByte;
      rData[p + 1] = rByte;
      rData[p + 2] = rByte;
      rData[p + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const nCanvas = buildNormalCanvasFromHeight(heightField, W, H, 0.9, false);
  if (!nCanvas) return null;

  return {
    map: finalizeTexture(aCanvas, true, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, 4),
    normalMap: finalizeTexture(nCanvas, false, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, 4),
    roughnessMap: finalizeTexture(rCanvas, false, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, 4),
  };
}

/**
 * Injects warm hemoglobin wrap-diffuse subsurface scattering & golden-hour grazing backlit
 * rim scatter into Three.js 0.174 MeshPhysicalMaterial via onBeforeCompile.
 * All custom GLSL identifiers are prefixed with `bafSkin*`; scales strictly with real light
 * irradiance so night hands stay dark moonlit with zero fake glow.
 */
function applySkinSSSShader(mat: THREE.MeshPhysicalMaterial): void {
  mat.customProgramCacheKey = () => 'baf-skin-sss-v1';
  mat.onBeforeCompile = (shader) => {
    const directAnchor = 'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );';
    const indirectAnchor = 'reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );';

    const chunk = THREE.ShaderChunk.lights_physical_pars_fragment;
    if (!chunk.includes(directAnchor) || !chunk.includes(indirectAnchor)) {
      return;
    }

    const patchedChunk = chunk
      .replace(
        directAnchor,
        `reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
	// Warm dermal wrap-diffuse hemoglobin bleed along the terminator (N.L near 0) + thin-edge backlit SSS.
	float bafSkinRawNL = dot( geometryNormal, directLight.direction );
	float bafSkinWrap = 0.42;
	float bafSkinWrapNL = saturate( ( bafSkinRawNL + bafSkinWrap ) / ( 1.0 + bafSkinWrap ) );
	float bafSkinTerm = max( 0.0, bafSkinWrapNL - dotNL );
	float bafSkinBand = exp( -pow2( ( bafSkinRawNL + 0.08 ) * 2.3 ) );
	vec3 bafSkinBloodTint = vec3( 1.0, 0.32, 0.12 );
	vec3 bafSkinScatter = bafSkinBloodTint * ( bafSkinTerm * 0.68 + bafSkinBand * 0.18 );
	float bafSkinRim = pow3( saturate( 1.0 - saturate( dot( geometryNormal, geometryViewDir ) ) ) );
	float bafSkinBack = pow2( saturate( dot( geometryViewDir, -directLight.direction ) * 0.5 + 0.5 ) );
	vec3 bafSkinTrans = vec3( 1.0, 0.30, 0.10 ) * ( bafSkinRim * bafSkinBack * 0.62 );
	reflectedLight.directDiffuse += directLight.color * RECIPROCAL_PI * material.diffuseColor * ( bafSkinScatter + bafSkinTrans );`
      )
      .replace(
        indirectAnchor,
        `float bafSkinShadowNV = saturate( dot( geometryNormal, geometryViewDir ) );
	vec3 bafSkinIndirectTint = mix( vec3( 1.02, 0.94, 0.89 ), vec3( 1.0 ), bafSkinShadowNV );
	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor * bafSkinIndirectTint );`
      );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_physical_pars_fragment>',
      patchedChunk
    );
  };
}

function createSkinMaterial(
  set: SkinTextureSet | null,
  normalScale: number
): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: set ? 0xffffff : 0xb88462,
    map: set?.map ?? null,
    normalMap: set?.normalMap ?? null,
    normalScale: new THREE.Vector2(normalScale, normalScale),
    roughnessMap: set?.roughnessMap ?? null,
    roughness: set ? 1.0 : 0.80,
    aoMap: set?.aoMap ?? null,
    aoMapIntensity: 0.55,
    metalness: 0.0,
    envMapIntensity: 0.26,
    vertexColors: true,
    sheen: 0.08,
    sheenRoughness: 0.88,
    sheenColor: new THREE.Color(0xffe1cc),
    clearcoat: 0.0,
    clearcoatRoughness: 0.85,
  });
  applySkinSSSShader(mat);
  return mat;
}

function createNailMaterial(set: SkinTextureSet | null): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: set ? 0xffffff : 0xbc8170,
    map: set?.map ?? null,
    normalMap: set?.normalMap ?? null,
    normalScale: new THREE.Vector2(0.18, 0.18),
    roughnessMap: set?.roughnessMap ?? null,
    roughness: set ? 1.0 : 0.45,
    envMapIntensity: 0.28,
    clearcoat: 0.16,
    clearcoatRoughness: 0.42,
    metalness: 0.02,
    vertexColors: true,
  });
}

/**
 * Returns the cached singleton anatomical PBR skin, finger, and fingernail materials.
 * Node-safe: returns untextured physical fallback materials when Canvas 2D is unavailable.
 */
export function getAnatomicalSkinMaterials(): AnatomicalSkinMaterials {
  if (cachedState) return cachedState.materials;

  const textures: THREE.Texture[] = [];
  let armSet: SkinTextureSet | null = null;
  let fingerSet: SkinTextureSet | null = null;
  let nailSet: SkinTextureSet | null = null;

  if (isCanvasAvailable()) {
    const micro = buildMicroSkinTile(0x52c19a);
    const macro = buildMacroNoiseTile(64, 0x8b44e7);
    const sprites = buildSoftSprites(0x2f90e1);
    if (sprites) {
      armSet = buildArmTextures(micro, macro, sprites);
      fingerSet = buildFingerTextures(micro, macro, sprites);
      nailSet = buildNailTextures();
    }
    for (const set of [armSet, fingerSet, nailSet]) {
      if (!set) continue;
      textures.push(set.map, set.normalMap, set.roughnessMap);
      if (set.aoMap) textures.push(set.aoMap);
    }
  }

  const materials: AnatomicalSkinMaterials = {
    armMat: createSkinMaterial(armSet, 0.36),
    fingerMat: createSkinMaterial(fingerSet, 0.38),
    nailMat: createNailMaterial(nailSet),
  };

  cachedState = { materials, textures };
  return materials;
}

/** Disposes all cached anatomical skin materials and generated CanvasTextures. */
export function disposeAnatomicalSkinMaterials(): void {
  if (!cachedState) return;
  for (const tex of cachedState.textures) {
    tex.dispose();
  }
  cachedState.materials.armMat.dispose();
  cachedState.materials.fingerMat.dispose();
  cachedState.materials.nailMat.dispose();
  cachedState = null;
}
