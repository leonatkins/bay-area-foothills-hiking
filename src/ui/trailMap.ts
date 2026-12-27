import { PlayerSnapshot, ResolvedLandmark } from '../types';
import { TrailTerrain } from '../world/terrain';

interface ProjectedLandmark {
  landmark: ResolvedLandmark;
  sx: number;
  sy: number;
  isTrailhead: boolean;
}

export class TrailMapUI {
  private readonly modalEl = document.getElementById('map-modal')!;
  private readonly regionEl = document.getElementById('map-trail-region')!;
  private readonly titleEl = document.getElementById('map-modal-title')!;
  private readonly closeBtn = document.getElementById('btn-close-map')!;
  private readonly canvas = document.getElementById('trail-map-canvas') as HTMLCanvasElement;
  private readonly ctx = this.canvas.getContext('2d')!;
  private readonly tooltipEl = document.getElementById('map-tooltip')!;
  private readonly listEl = document.getElementById('map-landmark-list')!;
  private readonly elevCanvas = document.getElementById('elevation-profile-canvas') as HTMLCanvasElement;
  private readonly elevCtx = this.elevCanvas.getContext('2d')!;
  private readonly elevRangeEl = document.getElementById('map-elev-range')!;

  private terrain: TrailTerrain | null = null;
  private topoBgCanvas: HTMLCanvasElement | null = null;
  private cachedTrailId: string | null = null;
  private projectedLandmarks: ProjectedLandmark[] = [];
  private hoveredLandmarkId: string | null = null;
  private lastSnapshot: PlayerSnapshot | null = null;

  private readonly mapPadding = 46;
  private worldBounds = { minX: -190, maxX: 190, minZ: -190, maxZ: 190 };

  private onTeleportLandmark: (lm: ResolvedLandmark) => void;
  private onClose: () => void;

  constructor(
    onTeleportLandmark: (lm: ResolvedLandmark) => void,
    onClose: () => void
  ) {
    this.onTeleportLandmark = onTeleportLandmark;
    this.onClose = onClose;

    this.closeBtn.addEventListener('click', () => this.onClose());
    this.modalEl.addEventListener('click', (e) => {
      if (e.target === this.modalEl) this.onClose();
    });

    this.canvas.addEventListener('mousemove', (e) => this.handlePointerMove(e));
    this.canvas.addEventListener('mouseleave', () => {
      this.hoveredLandmarkId = null;
      this.tooltipEl.classList.add('hidden');
      this.canvas.style.cursor = 'default';
      if (this.isOpen()) this.redrawOverlay();
    });
    this.canvas.addEventListener('click', (e) => this.handleCanvasClick(e));
  }

  public isOpen(): boolean {
    return !this.modalEl.classList.contains('hidden');
  }

  public setTerrain(terrain: TrailTerrain): void {
    this.terrain = terrain;
    this.cachedTrailId = null;
    this.topoBgCanvas = null;
    this.computeBounds();
  }

  public open(snapshot: PlayerSnapshot): void {
    if (!this.terrain) return;
    this.lastSnapshot = snapshot;
    const trail = this.terrain.trail;
    this.regionEl.textContent = trail.region.toUpperCase();
    this.titleEl.textContent = `${trail.name} — Trail Map`;

    if (this.cachedTrailId !== trail.id) {
      this.buildTopoBackground();
      this.cachedTrailId = trail.id;
    }

    this.renderSidebarList();
    this.renderElevationProfile(snapshot);
    this.modalEl.classList.remove('hidden');
    this.redrawOverlay();
  }

  public updateLive(snapshot: PlayerSnapshot): void {
    this.lastSnapshot = snapshot;
    if (this.isOpen()) {
      this.redrawOverlay();
      this.renderElevationProfile(snapshot);
    }
  }

  public close(): void {
    this.modalEl.classList.add('hidden');
    this.tooltipEl.classList.add('hidden');
    this.hoveredLandmarkId = null;
  }

  private computeBounds(): void {
    if (!this.terrain) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const s of this.terrain.samples) {
      if (s.x < minX) minX = s.x;
      if (s.x > maxX) maxX = s.x;
      if (s.z < minZ) minZ = s.z;
      if (s.z > maxZ) maxZ = s.z;
    }
    for (const lm of this.terrain.landmarks) {
      minX = Math.min(minX, lm.propPos.x, lm.teleportPos.x);
      maxX = Math.max(maxX, lm.propPos.x, lm.teleportPos.x);
      minZ = Math.min(minZ, lm.propPos.z, lm.teleportPos.z);
      maxZ = Math.max(maxZ, lm.propPos.z, lm.teleportPos.z);
    }

    const pad = 34;
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const spanX = maxX - minX + pad * 2;
    const spanZ = maxZ - minZ + pad * 2;

    const aspect = (this.canvas.width - this.mapPadding * 2) / (this.canvas.height - this.mapPadding * 2);
    let halfX = spanX * 0.5;
    let halfZ = spanZ * 0.5;
    if (halfX / halfZ > aspect) {
      halfZ = halfX / aspect;
    } else {
      halfX = halfZ * aspect;
    }

    this.worldBounds = {
      minX: cx - halfX,
      maxX: cx + halfX,
      minZ: cz - halfZ,
      maxZ: cz + halfZ,
    };
  }

  private worldToScreen(wx: number, wz: number): { x: number; y: number } {
    const w = this.canvas.width - this.mapPadding * 2;
    const h = this.canvas.height - this.mapPadding * 2;
    const u = (wx - this.worldBounds.minX) / (this.worldBounds.maxX - this.worldBounds.minX);
    const v = (wz - this.worldBounds.minZ) / (this.worldBounds.maxZ - this.worldBounds.minZ);
    return {
      x: this.mapPadding + u * w,
      y: this.mapPadding + v * h,
    };
  }

  private screenToWorld(sx: number, sy: number): { x: number; z: number } {
    const w = this.canvas.width - this.mapPadding * 2;
    const h = this.canvas.height - this.mapPadding * 2;
    const u = (sx - this.mapPadding) / w;
    const v = (sy - this.mapPadding) / h;
    return {
      x: this.worldBounds.minX + u * (this.worldBounds.maxX - this.worldBounds.minX),
      z: this.worldBounds.minZ + v * (this.worldBounds.maxZ - this.worldBounds.minZ),
    };
  }

  /** Pre-renders real topographic elevation shading + crisp contour lines + water features + trail path */
  private buildTopoBackground(): void {
    if (!this.terrain) return;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const bg = document.createElement('canvas');
    bg.width = W;
    bg.height = H;
    const ctx = bg.getContext('2d')!;

    // Sample terrain heights on a coarse grid for crisp topo shading & contours
    const step = 4;
    const cols = Math.ceil(W / step) + 1;
    const rows = Math.ceil(H / step) + 1;
    const grid = new Float32Array(cols * rows);
    let minH = Infinity;
    let maxH = -Infinity;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const wpos = this.screenToWorld(c * step, r * step);
        const h = this.terrain.getRawHeight(wpos.x, wpos.z);
        grid[r * cols + c] = h;
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
    }

    const span = Math.max(1, maxH - minH);
    const contourInterval = span / 11;

    // Render topo hypsometric tint + contour lines pixel-block by block
    const img = ctx.createImageData(W, H);
    const data = img.data;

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

        // Subtle hillshade from NW
        const dx = (h10 - h00) * 0.4;
        const dy = (h01 - h00) * 0.4;
        const shade = Math.max(0.84, Math.min(1.12, 1.0 - (dx + dy) * 0.12));

        const norm = (h - minH) / span;
        // Warm outdoor topographic parchment / sage palette
        let rCol = (26 + norm * 32) * shade;
        let gCol = (41 + norm * 36) * shade;
        let bCol = (34 + norm * 22) * shade;

        // Contour line check
        const band = Math.floor(h / contourInterval);
        const rightH = grid[gy * cols + Math.min(cols - 1, gx + 1)];
        const downH = grid[Math.min(rows - 1, gy + 1) * cols + gx];
        const bandR = Math.floor(rightH / contourInterval);
        const bandD = Math.floor(downH / contourInterval);

        if (band !== bandR || band !== bandD) {
          const isMajor = Math.abs(band) % 3 === 0;
          const mix = isMajor ? 0.34 : 0.16;
          rCol = rCol * (1 - mix) + 195 * mix;
          gCol = gCol * (1 - mix) + 218 * mix;
          bCol = bCol * (1 - mix) + 188 * mix;
        }

        const idx = (py * W + px) * 4;
        data[idx] = Math.max(0, Math.min(255, rCol));
        data[idx + 1] = Math.max(0, Math.min(255, gCol));
        data[idx + 2] = Math.max(0, Math.min(255, bCol));
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // Subtle topo grid lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    for (let x = 90; x < W; x += 90) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 90; y < H; y += 90) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    // Water features
    for (const wf of this.terrain.waterLevels) {
      const center = this.worldToScreen(wf.x, wf.z);
      const edgeX = this.worldToScreen(wf.x + wf.rx, wf.z);
      const edgeZ = this.worldToScreen(wf.x, wf.z + wf.rz);
      const rxPx = Math.abs(edgeX.x - center.x);
      const rzPx = Math.abs(edgeZ.y - center.y);

      ctx.save();
      ctx.translate(center.x, center.y);
      ctx.rotate(wf.rot);
      ctx.fillStyle = 'rgba(58, 134, 178, 0.72)';
      ctx.strokeStyle = 'rgba(147, 213, 245, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, rxPx, rzPx, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Trail route line (outer shadow halo + bright trail ribbon)
    const samples = this.terrain.samples;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    samples.forEach((s, i) => {
      const p = this.worldToScreen(s.x, s.z);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.strokeStyle = 'rgba(12, 18, 14, 0.65)';
    ctx.lineWidth = 7;
    ctx.stroke();

    ctx.strokeStyle = '#f3d27a';
    ctx.lineWidth = 3.2;
    ctx.setLineDash(this.terrain.trail.biome.trailSurface === 'paved' ? [] : [8, 5]);
    ctx.stroke();
    ctx.setLineDash([]);

    // North arrow in top-right corner of map
    ctx.save();
    ctx.translate(W - 32, 34);
    ctx.fillStyle = 'rgba(16, 24, 20, 0.72)';
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#f2d37b';
    ctx.beginPath();
    ctx.moveTo(0, -12);
    ctx.lineTo(5, 2);
    ctx.lineTo(0, -1);
    ctx.lineTo(-5, 2);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#e8f0ec';
    ctx.font = 'bold 9px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', 0, 12);
    ctx.restore();

    // Scale bar in bottom-left
    const scaleMiles = this.terrain.trail.distanceMiles > 5 ? 0.5 : 0.25;
    const scaleMeters = (scaleMiles / this.terrain.trail.distanceMiles) * this.terrain.totalCurveLength;
    const p0 = this.worldToScreen(0, 0);
    const p1 = this.worldToScreen(scaleMeters, 0);
    const barPx = Math.max(40, Math.min(130, Math.abs(p1.x - p0.x)));
    ctx.save();
    ctx.fillStyle = 'rgba(16, 24, 20, 0.72)';
    ctx.fillRect(14, H - 36, barPx + 22, 22);
    ctx.strokeStyle = '#d6e3da';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(24, H - 20);
    ctx.lineTo(24, H - 25);
    ctx.lineTo(24 + barPx, H - 25);
    ctx.lineTo(24 + barPx, H - 20);
    ctx.stroke();
    ctx.fillStyle = '#e5eee8';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${scaleMiles} mi`, 24 + barPx * 0.5, H - 28);
    ctx.restore();

    this.topoBgCanvas = bg;
  }

  private redrawOverlay(): void {
    if (!this.terrain || !this.topoBgCanvas) return;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(this.topoBgCanvas, 0, 0);

    // Project landmarks
    this.projectedLandmarks = this.terrain.landmarks.map((lm, index) => {
      const p = this.worldToScreen(lm.teleportPos.x, lm.teleportPos.z);
      return {
        landmark: lm,
        sx: p.x,
        sy: p.y,
        isTrailhead: index === 0,
      };
    });

    // Draw landmark pins & labels
    for (const item of this.projectedLandmarks) {
      const isHovered = item.landmark.def.id === this.hoveredLandmarkId;
      const isFeatured = Boolean(item.landmark.def.featured);
      const radius = isHovered ? 10 : isFeatured ? 8.5 : 7;

      // Halo on hover or featured
      if (isHovered || isFeatured) {
        ctx.beginPath();
        ctx.arc(item.sx, item.sy, radius + 5, 0, Math.PI * 2);
        ctx.fillStyle = isHovered
          ? 'rgba(255, 220, 120, 0.35)'
          : 'rgba(243, 186, 75, 0.22)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(item.sx, item.sy, radius, 0, Math.PI * 2);
      ctx.fillStyle = item.isTrailhead
        ? '#39b97a'
        : isFeatured
        ? '#f59e0b'
        : '#e2c16b';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = isHovered ? '#ffffff' : '#122019';
      ctx.stroke();

      // Inner white dot or star
      ctx.beginPath();
      ctx.arc(item.sx, item.sy, isFeatured ? 2.8 : 2.2, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();

      // Clean pill label beside landmark
      const label = item.landmark.def.name;
      ctx.font = `${isHovered || isFeatured ? '600 ' : ''}11.5px system-ui, sans-serif`;
      const textW = ctx.measureText(label).width;
      const offsetX = item.sx > this.canvas.width * 0.64 ? -(textW + 22) : 13;
      const lx = item.sx + offsetX;
      const ly = item.sy - 10;

      ctx.fillStyle = isHovered ? 'rgba(15, 28, 22, 0.95)' : 'rgba(15, 24, 20, 0.8)';
      this.roundRect(ctx, lx, ly, textW + 10, 20, 5);
      ctx.fill();
      ctx.strokeStyle = isHovered
        ? 'rgba(245, 200, 92, 0.9)'
        : 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = isHovered ? '#ffe599' : '#edf5ef';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + 5, ly + 10);
    }

    // Draw live player position + directional view cone
    if (this.lastSnapshot) {
      const pp = this.worldToScreen(this.lastSnapshot.x, this.lastSnapshot.z);
      const fwdX = -Math.sin(this.lastSnapshot.yaw);
      const fwdZ = -Math.cos(this.lastSnapshot.yaw);
      const angle = Math.atan2(fwdZ, fwdX);

      // View cone
      ctx.save();
      ctx.translate(pp.x, pp.y);
      ctx.rotate(angle);
      const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, 28);
      grad.addColorStop(0, 'rgba(72, 185, 255, 0.62)');
      grad.addColorStop(1, 'rgba(72, 185, 255, 0.0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 28, -0.45, 0.45);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Player dot
      ctx.beginPath();
      ctx.arc(pp.x, pp.y, 6.5, 0, Math.PI * 2);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  private renderSidebarList(): void {
    if (!this.terrain) return;
    this.listEl.innerHTML = '';

    this.terrain.landmarks.forEach((lm, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'landmark-item';
      btn.dataset.landmarkId = lm.def.id;
      if (lm.def.featured) btn.classList.add('featured');

      const badge = idx === 0 ? 'TH' : lm.def.featured ? '★' : String(idx + 1);
      btn.innerHTML = `
        <span class="lm-badge ${idx === 0 ? 'th' : lm.def.featured ? 'star' : ''}">${badge}</span>
        <div class="lm-info">
          <div class="lm-name">${lm.def.name}</div>
          <div class="lm-meta">Mile ${lm.mileMarker.toFixed(1)} • ${lm.elevationFt.toLocaleString()} ft</div>
          <div class="lm-desc">${lm.def.description}</div>
        </div>
        <span class="lm-go">Go</span>
      `;

      btn.addEventListener('mouseenter', () => {
        this.hoveredLandmarkId = lm.def.id;
        this.redrawOverlay();
      });
      btn.addEventListener('mouseleave', () => {
        this.hoveredLandmarkId = null;
        this.redrawOverlay();
      });
      btn.addEventListener('click', () => {
        this.onTeleportLandmark(lm);
      });

      this.listEl.appendChild(btn);
    });
  }

  private renderElevationProfile(snapshot: PlayerSnapshot): void {
    if (!this.terrain) return;
    const ctx = this.elevCtx;
    const W = this.elevCanvas.width;
    const H = this.elevCanvas.height;
    ctx.clearRect(0, 0, W, H);

    const samples = this.terrain.samples;
    const elevs = samples.map((s) => this.terrain!.heightToElevationFt(s.rawY));
    const minE = Math.min(...elevs);
    const maxE = Math.max(...elevs);
    const span = Math.max(40, maxE - minE);
    this.elevRangeEl.textContent = `${minE.toLocaleString()} – ${maxE.toLocaleString()} ft`;

    const padX = 10;
    const padTop = 14;
    const padBot = 18;
    const plotW = W - padX * 2;
    const plotH = H - padTop - padBot;

    const toX = (t: number) => padX + t * plotW;
    const toY = (e: number) => padTop + (1 - (e - minE) / span) * plotH;

    // Filled elevation area
    ctx.beginPath();
    ctx.moveTo(toX(0), H - padBot);
    samples.forEach((s, i) => {
      ctx.lineTo(toX(s.t), toY(elevs[i]));
    });
    ctx.lineTo(toX(1), H - padBot);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, padTop, 0, H - padBot);
    grad.addColorStop(0, 'rgba(243, 210, 122, 0.42)');
    grad.addColorStop(1, 'rgba(243, 210, 122, 0.04)');
    ctx.fillStyle = grad;
    ctx.fill();

    // Elevation curve line
    ctx.beginPath();
    samples.forEach((s, i) => {
      const x = toX(s.t);
      const y = toY(elevs[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = '#f3d27a';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Player current t along trail
    const q = this.terrain.queryTrail(snapshot.x, snapshot.z);
    const px = toX(q.t);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(px, padTop - 4);
    ctx.lineTo(px, H - padBot);
    ctx.stroke();
    ctx.setLineDash([]);

    // Landmark dots on profile
    for (const lm of this.terrain.landmarks) {
      const lx = toX(lm.def.t);
      const ly = toY(lm.elevationFt);
      ctx.beginPath();
      ctx.arc(lx, ly, lm.def.featured ? 3.8 : 2.8, 0, Math.PI * 2);
      ctx.fillStyle = lm.def.featured ? '#f59e0b' : '#e5d49f';
      ctx.fill();
      ctx.strokeStyle = '#122019';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Bottom mile axis labels
    ctx.fillStyle = 'rgba(220, 234, 224, 0.65)';
    ctx.font = '10px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('0 mi', padX, H - 4);
    ctx.textAlign = 'right';
    ctx.fillText(`${this.terrain.trail.distanceMiles.toFixed(1)} mi`, W - padX, H - 4);
  }

  private hitTestLandmark(clientX: number, clientY: number): ProjectedLandmark | null {
    const rect = this.canvas.getBoundingClientRect();
    const sx = ((clientX - rect.left) / rect.width) * this.canvas.width;
    const sy = ((clientY - rect.top) / rect.height) * this.canvas.height;

    let closest: ProjectedLandmark | null = null;
    let bestD = 20;
    for (const item of this.projectedLandmarks) {
      const d = Math.hypot(sx - item.sx, sy - item.sy);
      if (d < bestD) {
        bestD = d;
        closest = item;
      }
    }
    return closest;
  }

  private handlePointerMove(e: MouseEvent): void {
    const hit = this.hitTestLandmark(e.clientX, e.clientY);
    const nextId = hit ? hit.landmark.def.id : null;
    if (nextId !== this.hoveredLandmarkId) {
      this.hoveredLandmarkId = nextId;
      this.redrawOverlay();
    }

    if (hit) {
      this.canvas.style.cursor = 'pointer';
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left + 14;
      const y = e.clientY - rect.top - 10;
      this.tooltipEl.innerHTML = `
        <strong>${hit.landmark.def.name}</strong>
        <span>Mile ${hit.landmark.mileMarker.toFixed(1)} • ${hit.landmark.elevationFt.toLocaleString()} ft • Click to teleport</span>
      `;
      this.tooltipEl.style.left = `${Math.min(rect.width - 220, Math.max(10, x))}px`;
      this.tooltipEl.style.top = `${Math.max(10, y)}px`;
      this.tooltipEl.classList.remove('hidden');
    } else {
      this.canvas.style.cursor = 'default';
      this.tooltipEl.classList.add('hidden');
    }
  }

  private handleCanvasClick(e: MouseEvent): void {
    const hit = this.hitTestLandmark(e.clientX, e.clientY);
    if (hit) {
      this.onTeleportLandmark(hit.landmark);
    }
  }
}
