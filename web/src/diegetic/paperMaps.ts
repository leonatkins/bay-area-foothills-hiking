import * as THREE from 'three';
import { BAY_AREA_TRAILS } from '../trails/trailData';
import { ResolvedLandmark, TrailDefinition } from '../types';
import { TrailTerrain } from '../world/terrain';
import { materialLibrary } from '../world/materialLibrary';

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
  label: string;
  landmark?: ResolvedLandmark;
  trail?: TrailDefinition;
}

/**
 * Physical 3D creased paper Trail Map & Bay Area Regional Map held in front of the hiker.
 * Pure real paper: NO GPS dot, NO glowing highlights, NO UI buttons.
 * Moving the mouse glides the 3D pointing finger over the paper; hovering a destination
 * returns it for the bottom-right Action Prompt ("Travel to ...").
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

    // Creased real paper geometry (slight physical fold creases & curved edges!)
    const geo = new THREE.PlaneGeometry(0.58, 0.43, 18, 14);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      // Subtle tri-fold paper depth + curled outer edges
      const fold1 = Math.abs(x + 0.095) < 0.025 ? -0.004 : 0;
      const fold2 = Math.abs(x - 0.095) < 0.025 ? 0.004 : 0;
      const horizFold = Math.abs(y) < 0.02 ? -0.003 : 0;
      const curl = -(x * x * 0.14 + y * y * 0.1);
      pos.setZ(i, fold1 + fold2 + horizFold + curl);
    }
    geo.computeVertexNormals();

    const paperPBR = materialLibrary.getPaper();
    this.paperMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      normalMap: paperPBR.normalMap,
      normalScale: new THREE.Vector2(0.58, 0.58),
      roughnessMap: paperPBR.roughnessMap,
      roughness: 0.94,
      metalness: 0.0,
    });

    this.paperMesh = new THREE.Mesh(geo, this.paperMat);
    this.paperMesh.castShadow = false;
    this.paperMesh.receiveShadow = true;
    this.group.add(this.paperMesh);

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
   * Raycasts the mouse onto the physical 3D paper to position the 3D pointing finger
   * and detect any hovered Landmark (Trail Map) or Trailhead (Regional Map).
   * Never highlights anything on the paper itself!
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
    // Hover fingertip 1.2cm in front of the paper surface
    localPt.z += 0.012;

    const spots = this.activeSide === 'trail' ? this.trailSpots : this.regionalSpots;
    let closest: UVSpot | null = null;
    let bestD = 0.068; // Forgiving natural fingertip hover radius over printed label/dot
    for (const s of spots) {
      const d = Math.hypot(uv.x - s.u, uv.y - s.v);
      if (d < bestD) {
        bestD = d;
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
    this.group.position.set(0, THREE.MathUtils.lerp(-0.52, -0.02, s), THREE.MathUtils.lerp(-0.42, -0.5, s));
    this.group.rotation.x = THREE.MathUtils.lerp(-0.7, -0.08, s);
  }

  /** Renders an authentic USGS-style aged paper topographic map for the current Trail */
  private buildTrailMapTexture(terrain: TrailTerrain): void {
    const W = 1024;
    const H = 768;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;

    // Compute tight world bounds around the trail & landmarks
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
    const padX = 76;
    const padY = 90;
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const aspect = (W - padX * 2) / (H - padY * 2);
    let halfX = (maxX - minX) * 0.5 + 34;
    let halfZ = (maxZ - minZ) * 0.5 + 34;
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

    // Warm archival topo paper base + topographic contours
    const step = 4;
    const cols = Math.ceil(W / step) + 1;
    const rows = Math.ceil(H / step) + 1;
    const grid = new Float32Array(cols * rows);
    let minH = Infinity;
    let maxH = -Infinity;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const wp = toWorld(c * step, r * step);
        const h = terrain.getRawHeight(wp.x, wp.z);
        grid[r * cols + c] = h;
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
    }
    const span = Math.max(1, maxH - minH);
    const contourStep = span / 12;

    const img = ctx.createImageData(W, H);
    const d = img.data;
    for (let py = 0; py < H; py++) {
      const gy = Math.min(rows - 2, Math.floor(py / step));
      const fy = (py - gy * step) / step;
      for (let px = 0; px < W; px++) {
        const gx = Math.min(cols - 2, Math.floor(px / step));
        const fx = (px - gx * step) / step;
        const h00 = grid[gy * cols + gx];
        const h10 = grid[gy * cols + gx + 1];
        const h01 = grid[(gy + 1) * cols + gx];
        const h11 = grid[(gy + 1) * cols + gx + 1];
        const h = (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy;

        const norm = (h - minH) / span;
        // Authentic USGS light parchment & pale sage hill tint
        let rCol = 236 - norm * 14;
        let gCol = 228 - norm * 10;
        let bCol = 204 - norm * 18;

        const band = Math.floor(h / contourStep);
        const bandR = Math.floor(grid[gy * cols + Math.min(cols - 1, gx + 1)] / contourStep);
        const bandD = Math.floor(grid[Math.min(rows - 1, gy + 1) * cols + gx] / contourStep);
        if (band !== bandR || band !== bandD) {
          const major = Math.abs(band) % 3 === 0;
          const mix = major ? 0.48 : 0.22;
          rCol = rCol * (1 - mix) + 128 * mix;
          gCol = gCol * (1 - mix) + 96 * mix;
          bCol = bCol * (1 - mix) + 64 * mix;
        }

        const idx = (py * W + px) * 4;
        d[idx] = rCol;
        d[idx + 1] = gCol;
        d[idx + 2] = bCol;
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // Subtle paper fiber grain & weathered edge vignette so paper looks truly tactile
    for (let i = 0; i < 650; i++) {
      const fx = (i * 173) % W;
      const fy = (i * 251) % H;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(120, 92, 58, 0.05)' : 'rgba(255, 250, 236, 0.07)';
      ctx.fillRect(fx, fy, 4, 2);
    }
    const edgeGrad = ctx.createRadialGradient(W * 0.5, H * 0.5, W * 0.34, W * 0.5, H * 0.5, W * 0.62);
    edgeGrad.addColorStop(0, 'rgba(92, 70, 42, 0)');
    edgeGrad.addColorStop(1, 'rgba(92, 70, 42, 0.16)');
    ctx.fillStyle = edgeGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle paper fold crease lines
    ctx.strokeStyle = 'rgba(72, 54, 34, 0.14)';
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

    // Decorative cartographic double border
    ctx.strokeStyle = '#3d3326';
    ctx.lineWidth = 4;
    ctx.strokeRect(20, 20, W - 40, H - 40);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(28, 28, W - 56, H - 56);

    // Water features in muted cartographic blue
    for (const wf of terrain.waterLevels) {
      const c = toPx(wf.x, wf.z);
      const ex = toPx(wf.x + wf.rx, wf.z);
      const ez = toPx(wf.x, wf.z + wf.rz);
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(wf.rot);
      ctx.fillStyle = 'rgba(92, 148, 178, 0.45)';
      ctx.strokeStyle = '#3b6a82';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.abs(ex.x - c.x), Math.abs(ez.y - c.y), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Printed ink Trail Route
    ctx.beginPath();
    terrain.samples.forEach((s, i) => {
      const p = toPx(s.x, s.z);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.strokeStyle = '#7c2e1c';
    ctx.lineWidth = 4.5;
    ctx.setLineDash(terrain.trail.biome.trailSurface === 'paved' ? [] : [12, 7]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Printed Landmarks (pure ink dots & crisp serif labels — NO UI pins or glow!)
    this.trailSpots = [];
    for (let i = 0; i < terrain.landmarks.length; i++) {
      const lm = terrain.landmarks[i];
      const p = toPx(lm.teleportPos.x, lm.teleportPos.z);

      ctx.beginPath();
      ctx.arc(p.x, p.y, i === 0 ? 7.5 : 5.5, 0, Math.PI * 2);
      ctx.fillStyle = i === 0 ? '#275235' : '#2b241c';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#efe6cf';
      ctx.stroke();

      ctx.font = `${lm.def.featured || i === 0 ? 'bold ' : ''}18px Georgia, serif`;
      const textW = ctx.measureText(lm.def.name).width;
      const rightSide = p.x < W * 0.62;
      const lx = rightSide ? p.x + 12 : p.x - textW - 12;
      const ly = p.y + 5;

      // Soft parchment halo behind ink text for clean legibility over contours
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(236, 228, 206, 0.88)';
      ctx.strokeText(lm.def.name, lx, ly);
      ctx.fillStyle = '#231d16';
      ctx.fillText(lm.def.name, lx, ly);

      // Subtle elevation caption
      ctx.font = 'italic 13px Georgia, serif';
      const sub = `${lm.elevationFt.toLocaleString()} ft • ${lm.mileMarker.toFixed(1)} mi`;
      ctx.strokeText(sub, lx, ly + 17);
      ctx.fillStyle = '#5a4c3b';
      ctx.fillText(sub, lx, ly + 17);

      // UV coordinate (Three.js PlaneGeometry has v=0 at bottom, v=1 at top)
      this.trailSpots.push({
        u: p.x / W,
        v: 1 - p.y / H,
        label: lm.def.name,
        landmark: lm,
      });
    }

    // Top Cartouche Title Block
    ctx.fillStyle = 'rgba(238, 230, 208, 0.92)';
    ctx.fillRect(42, 40, 410, 84);
    ctx.strokeStyle = '#3d3326';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(42, 40, 410, 84);

    ctx.fillStyle = '#241e16';
    ctx.font = 'bold 24px Georgia, serif';
    ctx.fillText(terrain.trail.name.toUpperCase(), 56, 74);
    ctx.fillStyle = '#574a38';
    ctx.font = '15px Georgia, serif';
    ctx.fillText(
      `${terrain.trail.region}  •  ${terrain.trail.distanceMiles.toFixed(1)} mi  •  +${terrain.trail.elevationGainFt} ft`,
      56,
      102
    );

    // Classic ink Compass Rose in top-right
    this.drawCompassRose(ctx, W - 82, 86);

    // Scale bar bottom-left
    ctx.fillStyle = '#241e16';
    ctx.font = '14px Georgia, serif';
    ctx.fillText('TOPOGRAPHIC TRAIL MAP  •  1:12,000', 46, H - 42);

    this.trailMapTex = new THREE.CanvasTexture(canvas);
    this.trailMapTex.colorSpace = THREE.SRGBColorSpace;
    this.trailMapTex.anisotropy = 8;
  }

  /** Renders the vintage Bay Area Foothills Regional Paper Map with all 12 Trailheads */
  private buildRegionalMapTexture(): void {
    const W = 1024;
    const H = 768;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;

    // Aged cartographic paper base
    ctx.fillStyle = '#e7ddc2';
    ctx.fillRect(0, 0, W, H);

    // Pacific Ocean (West)
    ctx.fillStyle = '#c5d8de';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(240, 0);
    ctx.bezierCurveTo(185, 220, 155, 450, 260, 768);
    ctx.lineTo(0, 768);
    ctx.closePath();
    ctx.fill();

    // San Francisco Bay (East-Center)
    ctx.fillStyle = '#bfd4dc';
    ctx.beginPath();
    ctx.moveTo(465, 0);
    ctx.bezierCurveTo(510, 180, 625, 320, 715, 490);
    ctx.bezierCurveTo(665, 535, 610, 505, 545, 385);
    ctx.bezierCurveTo(455, 250, 395, 130, 380, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#6c8d9c';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Subtle foothill relief shading along Santa Cruz Mtns & East Bay Hills
    ctx.fillStyle = 'rgba(138, 152, 108, 0.22)';
    ctx.beginPath();
    ctx.ellipse(340, 440, 155, 290, -0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(820, 360, 135, 300, -0.22, 0, Math.PI * 2);
    ctx.fill();

    // Printed highways (Skyline Blvd / I-280 thin ochre ink lines)
    ctx.strokeStyle = 'rgba(150, 96, 54, 0.42)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(260, 110);
    ctx.quadraticCurveTo(370, 390, 650, 690);
    ctx.stroke();

    // Subtle paper fold creases
    ctx.strokeStyle = 'rgba(72, 54, 34, 0.14)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(W * 0.33, 0);
    ctx.lineTo(W * 0.33, H);
    ctx.moveTo(W * 0.67, 0);
    ctx.lineTo(W * 0.67, H);
    ctx.moveTo(0, H * 0.5);
    ctx.lineTo(W, H * 0.5);
    ctx.stroke();

    // Cartographic border
    ctx.strokeStyle = '#3d3326';
    ctx.lineWidth = 4;
    ctx.strokeRect(20, 20, W - 40, H - 40);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(28, 28, W - 56, H - 56);

    // Water labels
    ctx.fillStyle = '#476878';
    ctx.font = 'italic 18px Georgia, serif';
    ctx.fillText('PACIFIC OCEAN', 42, 420);
    ctx.fillText('SAN FRANCISCO', 478, 185);
    ctx.fillText('BAY', 525, 208);

    // Title block
    ctx.fillStyle = 'rgba(236, 226, 200, 0.94)';
    ctx.fillRect(42, 40, 355, 76);
    ctx.strokeStyle = '#3d3326';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(42, 40, 355, 76);
    ctx.fillStyle = '#241e16';
    ctx.font = 'bold 23px Georgia, serif';
    ctx.fillText('BAY AREA FOOTHILLS', 56, 72);
    ctx.fillStyle = '#574a38';
    ctx.font = '14px Georgia, serif';
    ctx.fillText('REGIONAL TRAILHEAD MAP  •  12 PRESERVES', 56, 98);

    this.drawCompassRose(ctx, W - 82, 86);

    // Plot all 12 Trailheads cleanly on paper
    this.regionalSpots = [];
    for (const trail of BAY_AREA_TRAILS) {
      const px = trail.regionalMapPos[0] * W;
      const py = trail.regionalMapPos[1] * H;

      // Printed trailhead ink marker
      ctx.beginPath();
      ctx.arc(px, py, 6.5, 0, Math.PI * 2);
      ctx.fillStyle = trail.id === 'dish-trail' ? '#8c2d19' : '#264d32';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#f2ead4';
      ctx.stroke();

      ctx.font = `${trail.id === 'dish-trail' ? 'bold ' : ''}16px Georgia, serif`;
      const label = trail.shortName;
      const tw = ctx.measureText(label).width;
      const lx = px > W * 0.7 ? px - tw - 11 : px + 11;
      const ly = py + 5;

      ctx.lineWidth = 4.5;
      ctx.strokeStyle = 'rgba(235, 225, 198, 0.9)';
      ctx.strokeText(label, lx, ly);
      ctx.fillStyle = '#221c15';
      ctx.fillText(label, lx, ly);

      this.regionalSpots.push({
        u: px / W,
        v: 1 - py / H,
        label: `${trail.name} Trailhead`,
        trail,
      });
    }

    this.regionalMapTex = new THREE.CanvasTexture(canvas);
    this.regionalMapTex.colorSpace = THREE.SRGBColorSpace;
    this.regionalMapTex.anisotropy = 8;
  }

  private drawCompassRose(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = '#3a3024';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, 26, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#7c2e1c';
    ctx.beginPath();
    ctx.moveTo(0, -24);
    ctx.lineTo(6, 0);
    ctx.lineTo(0, -4);
    ctx.lineTo(-6, 0);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#241e16';
    ctx.font = 'bold 13px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', 0, -29);
    ctx.restore();
  }
}
