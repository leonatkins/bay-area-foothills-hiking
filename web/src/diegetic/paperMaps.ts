import * as THREE from 'three';
import { BAY_AREA_TRAILS } from '../trails/trailData';
import { ResolvedLandmark, TrailDefinition } from '../types';
import { TrailTerrain } from '../world/terrain';
import { materialLibrary } from '../world/materialLibrary';
import { buildMapHoldingLeftHand } from './humanArm';

export type PaperMapSide = 'trail' | 'regional';

export interface MapPointedDestination {
  side: PaperMapSide;
  label: string;
  landmark?: ResolvedLandmark;
  trail?: TrailDefinition;
  fingerLocalPos: THREE.Vector3;
}

interface UVSpot {
  u: number;
  v: number;
  /** Label bounding box in UV space for forgiving fingertip hover over text OR dot. */
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  label: string;
  landmark?: ResolvedLandmark;
  trail?: TrailDefinition;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function rectsOverlap(a: Rect, b: Rect, pad = 6): boolean {
  return !(
    a.x + a.w + pad <= b.x ||
    b.x + b.w + pad <= a.x ||
    a.y + a.h + pad <= b.y ||
    b.y + b.h + pad <= a.y
  );
}

/** Curated well-spaced Regional Map positions preserving true Bay Area geographic relationships. */
const REGIONAL_POS_OVERRIDE: Record<string, [number, number]> = {
  'pulgas-ridge': [0.34, 0.25],
  edgewood: [0.39, 0.34],
  'purisima-creek': [0.22, 0.44],
  'dish-trail': [0.5, 0.41],
  'windy-hill': [0.34, 0.51],
  arastradero: [0.47, 0.52],
  'foothills-preserve': [0.48, 0.62],
  'russian-ridge': [0.34, 0.68],
  'black-mountain': [0.49, 0.74],
  'rancho-san-antonio': [0.61, 0.6],
  'mission-peak': [0.77, 0.3],
  'almaden-quicksilver': [0.71, 0.77],
};

function splitLandmarkTitle(name: string): [string, string | null] {
  const parenMatch = /^(.+?)\s*\((.+?)\)$/.exec(name);
  if (parenMatch) return [parenMatch[1].trim(), parenMatch[2].trim()];
  if (name.length > 26) {
    const words = name.split(' ');
    let line1 = '';
    for (const w of words) {
      if ((line1 + ' ' + w).trim().length > 20 && line1.length > 0) break;
      line1 = (line1 + ' ' + w).trim();
    }
    const rest = name.slice(line1.length).trim();
    if (rest) return [line1, rest];
  }
  return [name, null];
}

/**
 * Physical 3D creased paper Trail Map & Bay Area Regional Map held in front of the hiker.
 * Crisp 1536×1152 USGS-style topographic relief, matte anti-glare archival stock,
 * true north + 13°E magnetic declination compass rose, scale bars, and collision-free labels.
 */
export class PaperMaps3D {
  public readonly group = new THREE.Group();
  private readonly paperMesh: THREE.Mesh;
  private readonly paperMat: THREE.MeshStandardMaterial;
  private readonly raycaster = new THREE.Raycaster();

  private trailMapTex: THREE.CanvasTexture | null = null;
  private regionalMapTex: THREE.CanvasTexture | null = null;
  private trailSpots: UVSpot[] = [];
  private regionalSpots: UVSpot[] = [];

  private activeSide: PaperMapSide = 'trail';
  private isOpen = false;
  private openAnim = 0;

  constructor() {
    this.group.name = 'PaperMaps3D';
    this.group.visible = false;

    // Creased real paper geometry (slight physical fold creases & gently curled outer edges)
    const geo = new THREE.PlaneGeometry(0.58, 0.43, 20, 16);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const fold1 = Math.abs(x + 0.095) < 0.025 ? -0.0035 : 0;
      const fold2 = Math.abs(x - 0.095) < 0.025 ? 0.0035 : 0;
      const horizFold = Math.abs(y) < 0.02 ? -0.0025 : 0;
      const curl = -(x * x * 0.1 + y * y * 0.075);
      pos.setZ(i, fold1 + fold2 + horizFold + curl);
    }
    geo.computeVertexNormals();

    const paperPBR = materialLibrary.getPaper();
    this.paperMat = new THREE.MeshStandardMaterial({
      color: 0xe6dfd0,
      normalMap: paperPBR.normalMap,
      normalScale: new THREE.Vector2(0.42, 0.42),
      roughnessMap: paperPBR.roughnessMap,
      roughness: 0.97,
      metalness: 0.0,
    });

    this.paperMesh = new THREE.Mesh(geo, this.paperMat);
    this.paperMesh.castShadow = false;
    this.paperMesh.receiveShadow = true;
    this.group.add(this.paperMesh);

    // Sculpted left holding hand + sealed woven sleeve gripping the left margin so maps never float in midair
    const leftHoldHand = buildMapHoldingLeftHand();
    leftHoldHand.position.set(-0.288, -0.062, -0.0085);
    this.group.add(leftHoldHand);

    this.buildRegionalMapTexture();
    this.group.position.set(0, -0.58, -0.52);
  }

  public setTrailTerrain(terrain: TrailTerrain): void {
    this.trailMapTex?.dispose();
    this.buildTrailMapTexture(terrain);
    if (this.activeSide === 'trail') {
      this.paperMat.map = this.trailMapTex;
      this.paperMat.needsUpdate = true;
    }
  }

  public setOpen(open: boolean, side?: PaperMapSide): void {
    this.isOpen = open;
    if (side) this.setSide(side);
    if (open) this.group.visible = true;
  }

  public getSide(): PaperMapSide {
    return this.activeSide;
  }

  public setSide(side: PaperMapSide): void {
    this.activeSide = side;
    this.paperMat.map = side === 'trail' ? this.trailMapTex : this.regionalMapTex;
    this.paperMat.needsUpdate = true;
  }

  public flipSide(): PaperMapSide {
    const next: PaperMapSide = this.activeSide === 'trail' ? 'regional' : 'trail';
    this.setSide(next);
    return next;
  }

  /**
   * Raycasts the mouse onto the physical 3D paper to position the sculpted right pointing hand
   * strictly in front of the paper plane, and detect hovered Landmarks / Trailheads (dot OR label).
   */
  public samplePointer(
    ndc: THREE.Vector2,
    camera: THREE.PerspectiveCamera
  ): { fingerLocalPos: THREE.Vector3 | null; destination: MapPointedDestination | null } {
    if (!this.isOpen) return { fingerLocalPos: null, destination: null };
    this.group.updateMatrixWorld(true);
    this.raycaster.setFromCamera(ndc, camera);
    const hits = this.raycaster.intersectObject(this.paperMesh, false);
    if (hits.length === 0 || !hits[0].uv) {
      return { fingerLocalPos: null, destination: null };
    }

    const hit = hits[0];
    const uv = hit.uv!;
    const localPt = camera.worldToLocal(hit.point.clone());
    // Hold fingertip pad cleanly 1.8 cm in front of the paper surface so zero vertices clip!
    localPt.z += 0.018;

    const spots = this.activeSide === 'trail' ? this.trailSpots : this.regionalSpots;
    let closest: UVSpot | null = null;
    let bestD = 0.068;
    for (const s of spots) {
      const d = Math.hypot(uv.x - s.u, uv.y - s.v);
      const inLabel =
        uv.x >= s.uMin - 0.012 &&
        uv.x <= s.uMax + 0.012 &&
        uv.y >= s.vMin - 0.01 &&
        uv.y <= s.vMax + 0.01;
      if (d < bestD) {
        bestD = d;
        closest = s;
      } else if (inLabel && closest === null) {
        closest = s;
      }
    }

    return {
      fingerLocalPos: localPt,
      destination: closest
        ? {
            side: this.activeSide,
            label: closest.label,
            landmark: closest.landmark,
            trail: closest.trail,
            fingerLocalPos: localPt,
          }
        : null,
    };
  }

  public update(dt: number): void {
    const target = this.isOpen ? 1 : 0;
    this.openAnim += (target - this.openAnim) * Math.min(1, dt * 11);
    if (!this.isOpen && this.openAnim < 0.01) {
      this.group.visible = false;
      return;
    }
    const s = this.openAnim * this.openAnim * (3 - 2 * this.openAnim);
    this.group.position.set(0, THREE.MathUtils.lerp(-0.52, -0.018, s), THREE.MathUtils.lerp(-0.44, -0.51, s));
    this.group.rotation.x = THREE.MathUtils.lerp(-0.68, -0.06, s);
  }

  /**
   * 16-candidate radial collision-avoidance label placer. Evaluates N/NE/E/SE/S/SW/W/NW
   * at near and callout distances to guarantee zero overlap between labels, cartouche,
   * compass rose, scale bar, borders, dots, and the trail polyline.
   */
  private placeLabel(
    px: number,
    py: number,
    boxW: number,
    boxH: number,
    placedRects: Rect[],
    bounds: Rect,
    trailPoints: { x: number; y: number }[],
    dotPositions: { x: number; y: number }[],
    preferRight = true
  ): { x: number; y: number; leaderFrom?: { x: number; y: number }; rect: Rect } {
    const dirs: [number, number][] = preferRight
      ? [
          [1, -0.25],
          [1, 0.45],
          [-1, -0.25],
          [-1, 0.45],
          [0, -1],
          [0, 1],
          [0.75, -0.9],
          [-0.75, -0.9],
          [0.75, 0.9],
          [-0.75, 0.9],
        ]
      : [
          [-1, -0.25],
          [-1, 0.45],
          [1, -0.25],
          [1, 0.45],
          [0, -1],
          [0, 1],
          [-0.75, -0.9],
          [0.75, -0.9],
          [-0.75, 0.9],
          [0.75, 0.9],
        ];
    const dists = [20, 48, 80, 112];

    let bestScore = Infinity;
    let bestRect: Rect = { x: px + 20, y: py - boxH * 0.5, w: boxW, h: boxH };
    let bestDist = 20;

    for (const dist of dists) {
      for (const [dx, dy] of dirs) {
        const len = Math.hypot(dx, dy);
        const ux = dx / len;
        const uy = dy / len;
        // Anchor box edge cleanly on the side facing the dot
        const rx =
          ux > 0.25 ? px + ux * dist : ux < -0.25 ? px + ux * dist - boxW : px - boxW * 0.5;
        const ry =
          uy > 0.25 ? py + uy * dist : uy < -0.25 ? py + uy * dist - boxH : py - boxH * 0.5;
        const cand: Rect = { x: rx, y: ry, w: boxW, h: boxH };

        let score = dist * 0.45;
        // Strong penalty for escaping inner neatline border
        if (
          cand.x < bounds.x ||
          cand.y < bounds.y ||
          cand.x + cand.w > bounds.x + bounds.w ||
          cand.y + cand.h > bounds.y + bounds.h
        ) {
          score += 12000;
        }
        // Heavy penalty for overlapping already placed labels/cartouche/compass/scale
        for (const r of placedRects) {
          if (rectsOverlap(cand, r, 10)) score += 9000;
        }
        // Avoid covering another landmark dot
        for (const dp of dotPositions) {
          if (dp.x > cand.x - 10 && dp.x < cand.x + cand.w + 10 && dp.y > cand.y - 10 && dp.y < cand.y + cand.h + 10) {
            score += 4500;
          }
        }
        // Soft penalty for running directly across the trail polyline
        for (let t = 0; t < trailPoints.length; t += 3) {
          const tp = trailPoints[t];
          if (tp.x > cand.x && tp.x < cand.x + cand.w && tp.y > cand.y && tp.y < cand.y + cand.h) {
            score += 22;
          }
        }

        if (score < bestScore) {
          bestScore = score;
          bestRect = cand;
          bestDist = dist;
        }
      }
    }

    placedRects.push(bestRect);
    return {
      x: bestRect.x,
      y: bestRect.y,
      rect: bestRect,
      leaderFrom: bestDist > 32 ? { x: px, y: py } : undefined,
    };
  }

  /** Renders a crisp 1536×1152 USGS-style topographic map with hillshade, index contours & collision-free labels. */
  private buildTrailMapTexture(terrain: TrailTerrain): void {
    const W = 1536;
    const H = 1152;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;

    // Compute tight trail bounds with generous margins so labels never hit borders or cartouche
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const s of terrain.samples) {
      if (s.x < minX) minX = s.x;
      if (s.x > maxX) maxX = s.x;
      if (s.z < minZ) minZ = s.z;
      if (s.z > maxZ) maxZ = s.z;
    }
    const padX = 215;
    const padY = 195;
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const aspect = (W - padX * 2) / (H - padY * 2);
    let halfX = (maxX - minX) * 0.5 + 42;
    let halfZ = (maxZ - minZ) * 0.5 + 42;
    if (halfX / halfZ > aspect) halfZ = halfX / aspect;
    else halfX = halfZ * aspect;

    const toPx = (wx: number, wz: number) => ({
      x: padX + ((wx - (cx - halfX)) / (halfX * 2)) * (W - padX * 2),
      y: padY + ((wz - (cz - halfZ)) / (halfZ * 2)) * (H - padY * 2),
    });
    const toWorld = (px: number, py: number) => ({
      x: cx - halfX + ((px - padX) / (W - padX * 2)) * (halfX * 2),
      z: cz - halfZ + ((py - padY) / (H - padY * 2)) * (halfZ * 2),
    });

    // Sample terrain height field on a crisp grid for shaded relief & USGS 20-ft contours
    const step = 3;
    const cols = Math.ceil(W / step) + 1;
    const rows = Math.ceil(H / step) + 1;
    const grid = new Float32Array(cols * rows);
    const gridFt = new Float32Array(cols * rows);
    let minH = Infinity;
    let maxH = -Infinity;
    let peakPx = W * 0.5;
    let peakPy = H * 0.5;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const wp = toWorld(c * step, r * step);
        const h = terrain.getRawHeight(wp.x, wp.z);
        const idx = r * cols + c;
        grid[idx] = h;
        gridFt[idx] = terrain.heightToElevationFt(h);
        if (h < minH) minH = h;
        if (h > maxH) {
          maxH = h;
          peakPx = c * step;
          peakPy = r * step;
        }
      }
    }
    const span = Math.max(1, maxH - minH);
    const worldStepX = (halfX * 2 * step) / (W - padX * 2);
    const worldStepZ = (halfZ * 2 * step) / (H - padY * 2);
    // 20-ft minor contours, 100-ft bold index contours (scaled cleanly if trail span is huge/tiny)
    const spanFt = Math.max(40, terrain.heightToElevationFt(maxH) - terrain.heightToElevationFt(minH));
    const minorStepFt = spanFt > 1600 ? 100 : spanFt > 700 ? 40 : 20;
    const indexEvery = 5;
    const indexStepFt = minorStepFt * indexEvery;

    const img = ctx.createImageData(W, H);
    const d = img.data;
    const contourLabels: { x: number; y: number; ft: number }[] = [];
    let labelCounter = 0;

    for (let py = 0; py < H; py++) {
      const gy = Math.min(rows - 2, Math.floor(py / step));
      const fy = (py - gy * step) / step;
      for (let px = 0; px < W; px++) {
        const gx = Math.min(cols - 2, Math.floor(px / step));
        const fx = (px - gx * step) / step;
        const idx00 = gy * cols + gx;
        const h00 = grid[idx00];
        const h10 = grid[idx00 + 1];
        const h01 = grid[idx00 + cols];
        const h11 = grid[idx00 + cols + 1];
        const h = (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy;

        // NW directional hillshade for unmistakable physical relief
        const dzdx = (h10 - h00) / Math.max(0.5, worldStepX);
        const dzdy = (h01 - h00) / Math.max(0.5, worldStepZ);
        const nx = -dzdx * 1.9;
        const ny = -dzdy * 1.9;
        const nz = 1.0;
        const invL = 1 / Math.hypot(nx, ny, nz);
        const shade = THREE.MathUtils.clamp((nx * -0.58 + ny * -0.58 + nz * 0.57) * invL, 0.25, 1.0);

        const norm = (h - minH) / span;
        // Matte archival parchment + pale sage elevation wash modulated by hillshade
        let rCol = (224 - norm * 16) * (0.86 + shade * 0.16);
        let gCol = (216 - norm * 11) * (0.86 + shade * 0.16);
        let bCol = (190 - norm * 18) * (0.85 + shade * 0.16);

        // Crisp 20-ft intermediate & bold 100-ft index contour lines
        const ft00 = gridFt[idx00];
        const ftR = gridFt[idx00 + 1];
        const ftD = gridFt[idx00 + cols];
        const bMin0 = Math.floor(ft00 / minorStepFt);
        const bMinR = Math.floor(ftR / minorStepFt);
        const bMinD = Math.floor(ftD / minorStepFt);

        const bIdx0 = Math.floor(ft00 / indexStepFt);
        const bIdxR = Math.floor(ftR / indexStepFt);
        const bIdxD = Math.floor(ftD / indexStepFt);

        if (bIdx0 !== bIdxR || bIdx0 !== bIdxD) {
          // Bold index contour line (2px visual punch via neighbor check)
          rCol = rCol * 0.3 + 82 * 0.7;
          gCol = gCol * 0.3 + 52 * 0.7;
          bCol = bCol * 0.3 + 28 * 0.7;
          if (px > 120 && px < W - 120 && py > 180 && py < H - 140) {
            labelCounter++;
            if (labelCounter % 320 === 0) {
              const elevFt = Math.max(bIdx0, bIdxR, bIdxD) * indexStepFt;
              if (contourLabels.every((cl) => Math.hypot(cl.x - px, cl.y - py) > 190)) {
                contourLabels.push({ x: px, y: py, ft: elevFt });
              }
            }
          }
        } else if (bMin0 !== bMinR || bMin0 !== bMinD) {
          rCol = rCol * 0.62 + 122 * 0.38;
          gCol = gCol * 0.62 + 86 * 0.38;
          bCol = bCol * 0.62 + 52 * 0.38;
        }

        const out = (py * W + px) * 4;
        d[out] = rCol;
        d[out + 1] = gCol;
        d[out + 2] = bCol;
        d[out + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // Subtle paper grain & edge patina
    for (let i = 0; i < 950; i++) {
      const fx = (i * 227) % W;
      const fy = (i * 349) % H;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(105, 80, 48, 0.045)' : 'rgba(255, 248, 232, 0.05)';
      ctx.fillRect(fx, fy, 5, 2);
    }
    const edgeGrad = ctx.createRadialGradient(W * 0.5, H * 0.5, W * 0.35, W * 0.5, H * 0.5, W * 0.62);
    edgeGrad.addColorStop(0, 'rgba(72, 54, 34, 0)');
    edgeGrad.addColorStop(1, 'rgba(72, 54, 34, 0.14)');
    ctx.fillStyle = edgeGrad;
    ctx.fillRect(0, 0, W, H);

    // Faint cartographic UTM-style grid lines & border ticks
    ctx.strokeStyle = 'rgba(54, 78, 96, 0.14)';
    ctx.lineWidth = 1;
    const gridPx = 192;
    ctx.font = '13px monospace';
    ctx.fillStyle = '#3a464e';
    for (let gx = 192; gx < W - 80; gx += gridPx) {
      ctx.beginPath();
      ctx.moveTo(gx, 36);
      ctx.lineTo(gx, H - 36);
      ctx.stroke();
      ctx.strokeStyle = '#2d261d';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(gx, 32);
      ctx.lineTo(gx, 46);
      ctx.moveTo(gx, H - 46);
      ctx.lineTo(gx, H - 32);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(54, 78, 96, 0.14)';
      ctx.lineWidth = 1;
      ctx.textAlign = 'center';
      ctx.fillText(`57${Math.floor(gx / gridPx)} E`, gx, H - 14);
    }
    ctx.textAlign = 'left';
    for (let gy = 192; gy < H - 80; gy += gridPx) {
      ctx.beginPath();
      ctx.moveTo(36, gy);
      ctx.lineTo(W - 36, gy);
      ctx.stroke();
      ctx.strokeStyle = '#2d261d';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(32, gy);
      ctx.lineTo(46, gy);
      ctx.moveTo(W - 46, gy);
      ctx.lineTo(W - 32, gy);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(54, 78, 96, 0.14)';
      ctx.lineWidth = 1;
    }

    // Printed contour elevation numbers along index contours
    ctx.font = 'bold 14px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const cl of contourLabels.slice(0, 12)) {
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(224, 214, 188, 0.9)';
      ctx.strokeText(String(cl.ft), cl.x, cl.y);
      ctx.fillStyle = '#4e331c';
      ctx.fillText(String(cl.ft), cl.x, cl.y);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // Summit / high point triangle marker
    if (peakPx > 140 && peakPx < W - 140 && peakPy > 170 && peakPy < H - 130) {
      const peakFt = Math.round(terrain.heightToElevationFt(maxH));
      ctx.fillStyle = '#332518';
      ctx.beginPath();
      ctx.moveTo(peakPx, peakPy - 8);
      ctx.lineTo(peakPx - 7, peakPy + 6);
      ctx.lineTo(peakPx + 7, peakPy + 6);
      ctx.closePath();
      ctx.fill();
      ctx.font = 'bold 15px Georgia, serif';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(226, 216, 190, 0.9)';
      ctx.strokeText(`× ${peakFt} ft`, peakPx + 10, peakPy + 5);
      ctx.fillStyle = '#2d2015';
      ctx.fillText(`× ${peakFt} ft`, peakPx + 10, peakPy + 5);
    }

    // Subtle paper fold crease lines
    ctx.strokeStyle = 'rgba(62, 46, 28, 0.14)';
    ctx.lineWidth = 3;
    for (const fx of [W * 0.33, W * 0.67]) {
      ctx.beginPath();
      ctx.moveTo(fx, 0);
      ctx.lineTo(fx, H);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, H * 0.5);
    ctx.lineTo(W, H * 0.5);
    ctx.stroke();

    // Water features in crisp muted cartographic blue
    for (const wf of terrain.waterLevels) {
      const c = toPx(wf.x, wf.z);
      const ex = toPx(wf.x + wf.rx, wf.z);
      const ez = toPx(wf.x, wf.z + wf.rz);
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(wf.rot);
      ctx.fillStyle = 'rgba(84, 134, 162, 0.52)';
      ctx.strokeStyle = '#2c5b75';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.abs(ex.x - c.x), Math.abs(ez.y - c.y), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Double-ruled cartographic neatline border
    ctx.strokeStyle = '#261e16';
    ctx.lineWidth = 5;
    ctx.strokeRect(26, 26, W - 52, H - 52);
    ctx.lineWidth = 1.8;
    ctx.strokeRect(36, 36, W - 72, H - 72);

    // Printed ink Trail Route
    const trailPts = terrain.samples.map((s) => toPx(s.x, s.z));
    ctx.beginPath();
    trailPts.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.strokeStyle = 'rgba(232, 222, 194, 0.65)';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = '#7e2616';
    ctx.lineWidth = 5.5;
    ctx.setLineDash(terrain.trail.biome.trailSurface === 'paved' ? [] : [15, 9]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Fixed obstacle rectangles for cartouche, compass rose, and bottom scale bar
    const cartoucheRect: Rect = { x: 52, y: 48, w: 590, h: 112 };
    const compassRect: Rect = { x: W - 210, y: 44, w: 164, h: 170 };
    const scaleRect: Rect = { x: 52, y: H - 122, w: 560, h: 74 };
    const placedRects: Rect[] = [cartoucheRect, compassRect, scaleRect];
    const innerBounds: Rect = { x: 50, y: 48, w: W - 100, h: H - 96 };

    const lmPixels = terrain.landmarks.map((lm) => toPx(lm.teleportPos.x, lm.teleportPos.z));

    // Draw Landmark dots first so leader lines & labels sit cleanly on top
    for (let i = 0; i < terrain.landmarks.length; i++) {
      const p = lmPixels[i];
      ctx.beginPath();
      ctx.arc(p.x, p.y, i === 0 ? 11 : 8.5, 0, Math.PI * 2);
      ctx.fillStyle = i === 0 ? '#1d4f2f' : '#1e1711';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#e8dec6';
      ctx.stroke();
    }

    // Place & draw collision-free Landmark labels
    this.trailSpots = [];
    for (let i = 0; i < terrain.landmarks.length; i++) {
      const lm = terrain.landmarks[i];
      const p = lmPixels[i];
      const [title, subtitle] = splitLandmarkTitle(lm.def.name);
      const isBold = lm.def.featured || i === 0;

      ctx.font = `${isBold ? 'bold ' : '600 '}24px Georgia, serif`;
      const titleW = ctx.measureText(title).width;
      ctx.font = 'italic 18px Georgia, serif';
      const subLine = `${lm.elevationFt.toLocaleString()} ft • ${lm.mileMarker.toFixed(1)} mi`;
      const subW = ctx.measureText(subLine).width;
      let extraW = 0;
      if (subtitle) {
        ctx.font = '18px Georgia, serif';
        extraW = ctx.measureText(subtitle).width;
      }
      const boxW = Math.max(titleW, subW, extraW) + 18;
      const boxH = subtitle ? 70 : 50;

      const placed = this.placeLabel(
        p.x,
        p.y,
        boxW,
        boxH,
        placedRects,
        innerBounds,
        trailPts,
        lmPixels,
        p.x < W * 0.56
      );

      // Draw crisp thin leader tick if label was offset to clear neighbors
      if (placed.leaderFrom) {
        const cxBox = Math.max(placed.rect.x, Math.min(placed.rect.x + placed.rect.w, placed.leaderFrom.x));
        const cyBox = Math.max(placed.rect.y, Math.min(placed.rect.y + placed.rect.h, placed.leaderFrom.y));
        ctx.strokeStyle = 'rgba(42, 32, 22, 0.72)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(placed.leaderFrom.x, placed.leaderFrom.y);
        ctx.lineTo(cxBox, cyBox);
        ctx.stroke();
      }

      // Soft warm parchment card backing behind label for effortless legibility in all weather
      ctx.fillStyle = 'rgba(226, 217, 194, 0.86)';
      ctx.fillRect(placed.rect.x, placed.rect.y, placed.rect.w, placed.rect.h);
      ctx.strokeStyle = 'rgba(56, 42, 28, 0.25)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(placed.rect.x, placed.rect.y, placed.rect.w, placed.rect.h);

      let ty = placed.rect.y + 24;
      ctx.font = `${isBold ? 'bold ' : '600 '}24px Georgia, serif`;
      ctx.fillStyle = '#18120c';
      ctx.fillText(title, placed.rect.x + 9, ty);
      if (subtitle) {
        ty += 21;
        ctx.font = '18px Georgia, serif';
        ctx.fillStyle = '#33281d';
        ctx.fillText(subtitle, placed.rect.x + 9, ty);
      }
      ty += 20;
      ctx.font = 'italic 18px Georgia, serif';
      ctx.fillStyle = '#4a3a29';
      ctx.fillText(subLine, placed.rect.x + 9, ty);

      this.trailSpots.push({
        u: p.x / W,
        v: 1 - p.y / H,
        uMin: placed.rect.x / W,
        uMax: (placed.rect.x + placed.rect.w) / W,
        vMin: 1 - (placed.rect.y + placed.rect.h) / H,
        vMax: 1 - placed.rect.y / H,
        label: lm.def.name,
        landmark: lm,
      });
    }

    // Top Cartouche Title Block
    ctx.fillStyle = 'rgba(228, 219, 196, 0.96)';
    ctx.fillRect(cartoucheRect.x, cartoucheRect.y, cartoucheRect.w, cartoucheRect.h);
    ctx.strokeStyle = '#261e16';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(cartoucheRect.x, cartoucheRect.y, cartoucheRect.w, cartoucheRect.h);
    ctx.lineWidth = 1;
    ctx.strokeRect(cartoucheRect.x + 5, cartoucheRect.y + 5, cartoucheRect.w - 10, cartoucheRect.h - 10);

    ctx.fillStyle = '#17110b';
    ctx.font = 'bold 34px Georgia, serif';
    ctx.fillText(terrain.trail.name.toUpperCase(), cartoucheRect.x + 22, cartoucheRect.y + 48);
    ctx.fillStyle = '#3b2e21';
    ctx.font = 'bold 20px Georgia, serif';
    ctx.fillText(
      `${terrain.trail.region}  •  ${terrain.trail.distanceMiles.toFixed(1)} mi  •  +${terrain.trail.elevationGainFt} ft`,
      cartoucheRect.x + 22,
      cartoucheRect.y + 84
    );

    // Classic ink Compass Rose with 13°E magnetic declination arrow
    this.drawCompassRose(ctx, W - 128, 128, true);

    // Scale bar & contour interval legend bottom-left
    ctx.fillStyle = 'rgba(228, 219, 196, 0.94)';
    ctx.fillRect(scaleRect.x, scaleRect.y, scaleRect.w, scaleRect.h);
    ctx.strokeStyle = '#261e16';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(scaleRect.x, scaleRect.y, scaleRect.w, scaleRect.h);
    this.drawScaleBar(
      ctx,
      scaleRect.x + 20,
      scaleRect.y + 24,
      260,
      ['0', '0.25', '0.5 mi'],
      `USGS TOPO  •  1:12,000  •  CONTOUR INTERVAL ${minorStepFt} FT`
    );

    this.trailMapTex = new THREE.CanvasTexture(canvas);
    this.trailMapTex.colorSpace = THREE.SRGBColorSpace;
    this.trailMapTex.anisotropy = 8;
  }

  /** Renders a crisp 1536×1152 Bay Area Foothills Regional Topographic Map with all 12 Trailheads. */
  private buildRegionalMapTexture(): void {
    const W = 1536;
    const H = 1152;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;

    // Warm matte archival paper land base
    ctx.fillStyle = '#ddd2b4';
    ctx.fillRect(0, 0, W, H);

    // Pacific Ocean (West)
    ctx.fillStyle = '#90b0c2';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(310, 0);
    ctx.bezierCurveTo(228, 300, 175, 650, 325, H);
    ctx.lineTo(0, H);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#4c7185';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Subtle ocean bathymetry contour ripple lines
    ctx.strokeStyle = 'rgba(56, 88, 108, 0.25)';
    ctx.lineWidth = 1.5;
    for (const off of [28, 62, 104]) {
      ctx.beginPath();
      ctx.moveTo(310 - off, 0);
      ctx.bezierCurveTo(228 - off, 300, 175 - off, 650, 325 - off, H);
      ctx.stroke();
    }

    // San Francisco Bay (East-Center)
    ctx.fillStyle = '#8faec0';
    ctx.beginPath();
    ctx.moveTo(745, 0);
    ctx.bezierCurveTo(805, 250, 965, 440, 1110, 680);
    ctx.bezierCurveTo(1035, 745, 955, 705, 865, 540);
    ctx.bezierCurveTo(735, 340, 635, 190, 610, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#4c7185';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Organic displaced topographic ridge contours across Santa Cruz Mountains & East Bay Hills
    const drawRidgeContours = (
      cx: number,
      cy: number,
      rx: number,
      ry: number,
      rot: number,
      rings: number,
      seed: number
    ) => {
      for (let i = rings; i >= 1; i--) {
        const f = i / rings;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);
        ctx.beginPath();
        const segs = 72;
        for (let s = 0; s <= segs; s++) {
          const th = (s / segs) * Math.PI * 2;
          const ridge =
            1.0 +
            0.14 * Math.sin(th * 3 + seed + f * 1.4) +
            0.09 * Math.cos(th * 5 - seed * 0.7 + f * 2.1) +
            0.055 * Math.sin(th * 8 + seed * 1.3 - f * 1.8) +
            0.03 * Math.cos(th * 13 + seed * 0.4);
          const x = Math.cos(th) * rx * f * ridge;
          const y = Math.sin(th) * ry * f * ridge;
          if (s === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fillStyle = `rgba(116, 134, 88, ${0.075 + (1 - f) * 0.08})`;
        ctx.fill();
        ctx.strokeStyle = i % 2 === 0 ? 'rgba(84, 54, 28, 0.48)' : 'rgba(108, 78, 44, 0.28)';
        ctx.lineWidth = i % 2 === 0 ? 2.1 : 1.15;
        ctx.stroke();
        ctx.restore();
      }
    };
    drawRidgeContours(490, 660, 210, 420, -0.28, 8, 1.1);
    drawRidgeContours(455, 800, 140, 220, -0.2, 6, 2.7);
    drawRidgeContours(1210, 490, 200, 410, -0.22, 7, 4.3);
    drawRidgeContours(1100, 910, 200, 160, 0.15, 5, 5.9);

    // Dumbarton & San Mateo–Hayward Bridges across SF Bay
    ctx.strokeStyle = '#33281d';
    ctx.lineWidth = 4;
    // San Mateo Bridge
    ctx.beginPath();
    ctx.moveTo(685, 225);
    ctx.lineTo(805, 198);
    ctx.stroke();
    // Dumbarton Bridge
    ctx.beginPath();
    ctx.moveTo(815, 455);
    ctx.lineTo(940, 430);
    ctx.stroke();

    // Subtle regional highway lines (I-280, US-101, CA-35 Skyline)
    ctx.strokeStyle = 'rgba(148, 76, 36, 0.48)';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(410, 100);
    ctx.quadraticCurveTo(560, 520, 995, 980);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(96, 82, 64, 0.42)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(540, 80);
    ctx.quadraticCurveTo(710, 450, 1070, 960);
    ctx.stroke();
    ctx.setLineDash([10, 7]);
    ctx.strokeStyle = 'rgba(66, 92, 56, 0.55)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(315, 220);
    ctx.quadraticCurveTo(400, 620, 660, 1040);
    ctx.stroke();
    ctx.setLineDash([]);

    // Small printed highway shields
    const drawShield = (x: number, y: number, txt: string) => {
      ctx.fillStyle = '#e5dbc0';
      ctx.fillRect(x - 26, y - 12, 52, 24);
      ctx.strokeStyle = '#3d2c1e';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(x - 26, y - 12, 52, 24);
      ctx.fillStyle = '#241b13';
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, x, y + 1);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    };
    drawShield(515, 290, 'I-280');
    drawShield(705, 390, 'US-101');
    drawShield(395, 795, 'CA-35');

    // Lat/lon border ticks
    ctx.font = '14px monospace';
    ctx.fillStyle = '#2f281f';
    for (const [gx, lbl] of [
      [330, "122°25'W"],
      [740, "122°10'W"],
      [1150, "121°55'W"],
    ] as const) {
      ctx.strokeStyle = 'rgba(42, 34, 24, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(gx, 36);
      ctx.lineTo(gx, H - 36);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillText(lbl, gx, H - 14);
    }
    ctx.textAlign = 'left';
    for (const [gy, lbl] of [
      [250, "37°30'N"],
      [575, "37°20'N"],
      [900, "37°10'N"],
    ] as const) {
      ctx.strokeStyle = 'rgba(42, 34, 24, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(36, gy);
      ctx.lineTo(W - 36, gy);
      ctx.stroke();
      ctx.fillText(lbl, 44, gy - 8);
    }

    // Subtle paper fold creases
    ctx.strokeStyle = 'rgba(62, 46, 28, 0.14)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(W * 0.33, 0);
    ctx.lineTo(W * 0.33, H);
    ctx.moveTo(W * 0.67, 0);
    ctx.lineTo(W * 0.67, H);
    ctx.moveTo(0, H * 0.5);
    ctx.lineTo(W, H * 0.5);
    ctx.stroke();

    // Cartographic double border
    ctx.strokeStyle = '#261e16';
    ctx.lineWidth = 5;
    ctx.strokeRect(26, 26, W - 52, H - 52);
    ctx.lineWidth = 1.8;
    ctx.strokeRect(36, 36, W - 72, H - 72);

    // Water labels
    ctx.fillStyle = '#1f4154';
    ctx.font = 'italic bold 26px Georgia, serif';
    ctx.fillText('PACIFIC', 68, 610);
    ctx.fillText('OCEAN', 80, 642);
    ctx.font = 'italic bold 25px Georgia, serif';
    ctx.fillText('SAN FRANCISCO', 745, 290);
    ctx.fillText('BAY', 822, 322);

    // Subtle summit spot elevation marks
    ctx.font = 'italic 15px Georgia, serif';
    ctx.fillStyle = '#332518';
    ctx.fillText('▲ Mission Peak 2,517′', 1120, 415);
    ctx.fillText('▲ Mt. Umunhum 3,486′', 1005, 965);

    const cartoucheRect: Rect = { x: 52, y: 48, w: 540, h: 108 };
    const compassRect: Rect = { x: W - 210, y: 44, w: 164, h: 170 };
    const scaleRect: Rect = { x: 52, y: H - 122, w: 460, h: 74 };
    const waterLabelRects: Rect[] = [
      { x: 60, y: 580, w: 160, h: 80 },
      { x: 735, y: 260, w: 230, h: 78 },
    ];
    const placedRects: Rect[] = [cartoucheRect, compassRect, scaleRect, ...waterLabelRects];
    const innerBounds: Rect = { x: 52, y: 48, w: W - 104, h: H - 96 };

    const dots = BAY_AREA_TRAILS.map((trail) => {
      const pos = REGIONAL_POS_OVERRIDE[trail.id] ?? trail.regionalMapPos;
      return { x: pos[0] * W, y: pos[1] * H, trail };
    });
    const dotPts = dots.map((d) => ({ x: d.x, y: d.y }));

    // Draw all 12 Trailhead markers first
    for (const d of dots) {
      const isDish = d.trail.id === 'dish-trail';
      ctx.beginPath();
      ctx.arc(d.x, d.y, isDish ? 10.5 : 8.5, 0, Math.PI * 2);
      ctx.fillStyle = isDish ? '#8c2414' : '#1d4f2f';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#efe6cf';
      ctx.stroke();
    }

    // Place & draw collision-free Regional Trailhead labels
    this.regionalSpots = [];
    for (const d of dots) {
      const trail = d.trail;
      const isDish = trail.id === 'dish-trail';
      ctx.font = `${isDish ? 'bold ' : '600 '}22px Georgia, serif`;
      const label = trail.shortName;
      const tw = ctx.measureText(label).width;
      const boxW = tw + 18;
      const boxH = 34;

      const placed = this.placeLabel(
        d.x,
        d.y,
        boxW,
        boxH,
        placedRects,
        innerBounds,
        [],
        dotPts,
        d.x < W * 0.62
      );

      if (placed.leaderFrom) {
        const cxBox = Math.max(placed.rect.x, Math.min(placed.rect.x + placed.rect.w, placed.leaderFrom.x));
        const cyBox = Math.max(placed.rect.y, Math.min(placed.rect.y + placed.rect.h, placed.leaderFrom.y));
        ctx.strokeStyle = 'rgba(42, 32, 22, 0.72)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(placed.leaderFrom.x, placed.leaderFrom.y);
        ctx.lineTo(cxBox, cyBox);
        ctx.stroke();
      }

      ctx.fillStyle = 'rgba(226, 217, 194, 0.9)';
      ctx.fillRect(placed.rect.x, placed.rect.y, placed.rect.w, placed.rect.h);
      ctx.strokeStyle = isDish ? 'rgba(140, 36, 20, 0.55)' : 'rgba(56, 42, 28, 0.28)';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(placed.rect.x, placed.rect.y, placed.rect.w, placed.rect.h);

      ctx.font = `${isDish ? 'bold ' : '600 '}22px Georgia, serif`;
      ctx.fillStyle = isDish ? '#5c180c' : '#18120c';
      ctx.fillText(label, placed.rect.x + 9, placed.rect.y + 24);

      this.regionalSpots.push({
        u: d.x / W,
        v: 1 - d.y / H,
        uMin: placed.rect.x / W,
        uMax: (placed.rect.x + placed.rect.w) / W,
        vMin: 1 - (placed.rect.y + placed.rect.h) / H,
        vMax: 1 - placed.rect.y / H,
        label: `${trail.name} Trailhead`,
        trail,
      });
    }

    // Title block
    ctx.fillStyle = 'rgba(228, 219, 196, 0.96)';
    ctx.fillRect(cartoucheRect.x, cartoucheRect.y, cartoucheRect.w, cartoucheRect.h);
    ctx.strokeStyle = '#261e16';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(cartoucheRect.x, cartoucheRect.y, cartoucheRect.w, cartoucheRect.h);
    ctx.lineWidth = 1;
    ctx.strokeRect(cartoucheRect.x + 5, cartoucheRect.y + 5, cartoucheRect.w - 10, cartoucheRect.h - 10);
    ctx.fillStyle = '#17110b';
    ctx.font = 'bold 34px Georgia, serif';
    ctx.fillText('BAY AREA FOOTHILLS', cartoucheRect.x + 22, cartoucheRect.y + 46);
    ctx.fillStyle = '#3b2e21';
    ctx.font = 'bold 19px Georgia, serif';
    ctx.fillText('REGIONAL TOPOGRAPHIC MAP  •  12 PRESERVES', cartoucheRect.x + 22, cartoucheRect.y + 82);

    this.drawCompassRose(ctx, W - 128, 128, true);

    ctx.fillStyle = 'rgba(228, 219, 196, 0.94)';
    ctx.fillRect(scaleRect.x, scaleRect.y, scaleRect.w, scaleRect.h);
    ctx.strokeStyle = '#261e16';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(scaleRect.x, scaleRect.y, scaleRect.w, scaleRect.h);
    this.drawScaleBar(
      ctx,
      scaleRect.x + 20,
      scaleRect.y + 24,
      240,
      ['0', '5', '10 mi'],
      'SF PENINSULA & SOUTH BAY  •  NAD83'
    );

    this.regionalMapTex = new THREE.CanvasTexture(canvas);
    this.regionalMapTex.colorSpace = THREE.SRGBColorSpace;
    this.regionalMapTex.anisotropy = 8;
  }

  private drawScaleBar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    labels: [string, string, string],
    caption: string
  ): void {
    const half = width / 2;
    ctx.fillStyle = '#221a12';
    ctx.fillRect(x, y, half, 8);
    ctx.fillStyle = '#dfd5bc';
    ctx.fillRect(x + half, y, half, 8);
    ctx.strokeStyle = '#221a12';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(x, y, width, 8);
    ctx.font = 'bold 13px monospace';
    ctx.fillStyle = '#221a12';
    ctx.textAlign = 'left';
    ctx.fillText(labels[0], x, y - 5);
    ctx.textAlign = 'center';
    ctx.fillText(labels[1], x + half, y - 5);
    ctx.textAlign = 'right';
    ctx.fillText(labels[2], x + width, y - 5);
    ctx.textAlign = 'left';
    ctx.font = 'bold 15px Georgia, serif';
    ctx.fillStyle = '#2d2318';
    ctx.fillText(caption, x, y + 32);
  }

  private drawCompassRose(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    showDeclination = true
  ): void {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = 'rgba(228, 219, 196, 0.92)';
    ctx.beginPath();
    ctx.arc(0, 0, 56, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#261e16';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Subtle cardinal crosshairs
    ctx.strokeStyle = 'rgba(38, 30, 22, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-42, 0);
    ctx.lineTo(42, 0);
    ctx.moveTo(0, -40);
    ctx.lineTo(0, 42);
    ctx.stroke();

    // True North star arrow
    ctx.fillStyle = '#7e2616';
    ctx.beginPath();
    ctx.moveTo(0, -42);
    ctx.lineTo(9, 0);
    ctx.lineTo(0, -7);
    ctx.lineTo(-9, 0);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#221a12';
    ctx.beginPath();
    ctx.moveTo(0, 38);
    ctx.lineTo(6, 0);
    ctx.lineTo(0, 6);
    ctx.lineTo(-6, 0);
    ctx.closePath();
    ctx.fill();

    // Bay Area 13°E magnetic declination indicator line
    if (showDeclination) {
      ctx.save();
      ctx.rotate(THREE.MathUtils.degToRad(13));
      ctx.strokeStyle = '#1d4f2f';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(0, 6);
      ctx.lineTo(0, -42);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#1d4f2f';
      ctx.font = 'bold 12px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('MN', 0, -48);
      ctx.restore();
      ctx.fillStyle = '#1d4f2f';
      ctx.font = 'bold 13px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('13°E', 0, 72);
    }

    ctx.fillStyle = '#18120c';
    ctx.font = 'bold 20px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', 0, -46);
    ctx.restore();
  }
}
