import * as THREE from 'three';
import { PrintedForecastSheet } from '../types';
import { materialLibrary } from '../world/materialLibrary';

/**
 * Physical 3D printed paper Weather Forecast sheet held by the hiker (`F`).
 * Matte non-glaring archival stock with high-contrast charcoal inks, subtle topographic
 * watermark contours, and crisp tabular hourly readings legible in every weather & night.
 */
export class ForecastSheet3D {
  public readonly group = new THREE.Group();
  private readonly sheetMat: THREE.MeshStandardMaterial;
  private isOpen = false;
  private openAnim = 0;

  constructor() {
    this.group.name = 'ForecastSheet3D';
    this.group.visible = false;

    const geo = new THREE.PlaneGeometry(0.34, 0.45, 14, 16);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const crease = Math.abs(y) < 0.015 ? -0.0028 : 0;
      const curl = -(x * x * 0.09 + y * y * 0.065);
      pos.setZ(i, crease + curl);
    }
    geo.computeVertexNormals();

    const paperPBR = materialLibrary.getPaper();
    this.sheetMat = new THREE.MeshStandardMaterial({
      color: 0xe6dfd0,
      normalMap: paperPBR.normalMap,
      normalScale: new THREE.Vector2(0.32, 0.32),
      roughnessMap: paperPBR.roughnessMap,
      roughness: 0.97,
      metalness: 0.0,
    });

    const mesh = new THREE.Mesh(geo, this.sheetMat);
    mesh.receiveShadow = true;
    this.group.add(mesh);

    this.group.position.set(0, -0.56, -0.44);
  }

  public setSheet(sheet: PrintedForecastSheet): void {
    this.sheetMat.map?.dispose();
    const tex = this.renderPrintedPaper(sheet);
    this.sheetMat.map = tex;
    this.sheetMat.needsUpdate = true;
  }

  public setOpen(open: boolean): void {
    this.isOpen = open;
    if (open) this.group.visible = true;
  }

  public update(dt: number): void {
    const target = this.isOpen ? 1 : 0;
    this.openAnim += (target - this.openAnim) * Math.min(1, dt * 11);
    if (!this.isOpen && this.openAnim < 0.01) {
      this.group.visible = false;
      return;
    }
    const s = this.openAnim * this.openAnim * (3 - 2 * this.openAnim);
    this.group.position.set(0, THREE.MathUtils.lerp(-0.5, -0.015, s), THREE.MathUtils.lerp(-0.36, -0.46, s));
    this.group.rotation.x = THREE.MathUtils.lerp(-0.65, -0.05, s);
  }

  private renderPrintedPaper(sheet: PrintedForecastSheet): THREE.CanvasTexture {
    const W = 960;
    const H = 1260;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d')!;

    // Warm matte park-bulletin stock
    ctx.fillStyle = '#e4dac2';
    ctx.fillRect(0, 0, W, H);

    // Subtle topographic contour watermark behind body copy for cohesive archival look
    ctx.save();
    ctx.strokeStyle = 'rgba(110, 84, 52, 0.14)';
    ctx.lineWidth = 2;
    for (let k = 0; k < 8; k++) {
      ctx.beginPath();
      const baseR = 130 + k * 68;
      for (let a = 0; a <= 60; a++) {
        const th = (a / 60) * Math.PI * 2;
        const wob = Math.sin(th * 3 + k * 0.6) * 28 + Math.cos(th * 2 - k * 0.4) * 22;
        const x = W * 0.78 + Math.cos(th) * (baseR + wob);
        const y = H * 0.68 + Math.sin(th) * (baseR * 0.72 + wob);
        if (a === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    // Subtle paper fiber speckling
    for (let i = 0; i < 600; i++) {
      const fx = (i * 197) % W;
      const fy = (i * 313) % H;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(85, 65, 42, 0.045)' : 'rgba(255, 248, 232, 0.045)';
      ctx.fillRect(fx, fy, 4, 2);
    }

    // Center fold crease shadow
    ctx.fillStyle = 'rgba(65, 48, 30, 0.1)';
    ctx.fillRect(0, H * 0.5 - 4, W, 8);

    // Outer double border
    ctx.strokeStyle = '#2b2218';
    ctx.lineWidth = 5;
    ctx.strokeRect(24, 24, W - 48, H - 48);
    ctx.lineWidth = 1.6;
    ctx.strokeRect(34, 34, W - 68, H - 68);

    // Deep forest-green masthead
    ctx.fillStyle = '#1e3b28';
    ctx.fillRect(46, 46, W - 92, 148);

    ctx.fillStyle = '#ebd07f';
    ctx.font = 'bold 23px Georgia, serif';
    ctx.fillText('BAY AREA FOOTHILLS PARKS  •  DAILY WEATHER BULLETIN', 76, 94);

    ctx.fillStyle = '#f4eedc';
    ctx.font = 'bold 44px Georgia, serif';
    ctx.fillText(sheet.trailName.toUpperCase(), 76, 158);

    // Issued stamp banner (high contrast)
    ctx.fillStyle = '#d5c7a8';
    ctx.fillRect(46, 206, W - 92, 66);
    ctx.strokeStyle = '#3b3022';
    ctx.lineWidth = 2.2;
    ctx.strokeRect(46, 206, W - 92, 66);

    ctx.fillStyle = '#681f12';
    ctx.font = 'bold 24px monospace';
    ctx.fillText(`PRINTED: ${sheet.issuedLabel}`, 68, 248);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#231b12';
    ctx.fillText(sheet.city.toUpperCase(), W - 68, 248);
    ctx.textAlign = 'left';

    // Current conditions summary
    ctx.fillStyle = '#17130e';
    ctx.font = 'bold 94px Georgia, serif';
    ctx.fillText(`${sheet.tempF}°F`, 70, 396);

    ctx.font = 'bold 38px Georgia, serif';
    ctx.fillText(sheet.conditionLabel, 326, 360);
    ctx.fillStyle = '#2e251a';
    ctx.font = 'bold 26px Georgia, serif';
    ctx.fillText(`Wind ${sheet.windMph} mph   •   Humidity ${sheet.humidityPct}%`, 326, 404);

    // Minimalist ink wind compass badge on right
    const wx = W - 122;
    const wy = 362;
    ctx.save();
    ctx.translate(wx, wy);
    ctx.strokeStyle = '#2b2218';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, 44, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#1e3b28';
    ctx.font = 'bold 15px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('N', 0, -28);
    ctx.fillText('S', 0, 36);
    ctx.fillText('W', -30, 5);
    ctx.fillText('E', 30, 5);
    ctx.fillStyle = '#681f12';
    ctx.beginPath();
    ctx.moveTo(0, -18);
    ctx.lineTo(8, 10);
    ctx.lineTo(0, 4);
    ctx.lineTo(-8, 10);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Thick divider
    ctx.strokeStyle = '#2d2418';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(58, 448);
    ctx.lineTo(W - 58, 448);
    ctx.stroke();

    // Hourly printed forecast table
    ctx.fillStyle = '#1e3b28';
    ctx.font = 'bold 27px Georgia, serif';
    ctx.fillText('HOURLY OUTLOOK FOR TODAY', 66, 502);

    ctx.fillStyle = '#1e3b28';
    ctx.font = 'bold 22px monospace';
    ctx.fillText('TIME', 68, 558);
    ctx.fillText('TEMP', 224, 558);
    ctx.fillText('SKY', 356, 558);
    ctx.fillText('WIND', 648, 558);
    ctx.fillText('RAIN', 804, 558);

    ctx.strokeStyle = 'rgba(45, 36, 24, 0.55)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(58, 576);
    ctx.lineTo(W - 58, 576);
    ctx.stroke();

    let y = 640;
    sheet.hourly.forEach((row, idx) => {
      // Subtle alternating row wash for fast glance legibility
      if (idx % 2 === 1) {
        ctx.fillStyle = 'rgba(30, 59, 40, 0.075)';
        ctx.fillRect(58, y - 40, W - 116, 72);
      }

      ctx.fillStyle = '#17130e';
      ctx.font = 'bold 28px monospace';
      ctx.fillText(row.hourLabel, 68, y);
      ctx.fillText(`${row.tempF}°`, 226, y);

      ctx.font = 'bold 27px Georgia, serif';
      ctx.fillText(row.conditionLabel, 356, y);

      ctx.font = 'bold 26px monospace';
      ctx.fillStyle = '#261e16';
      ctx.fillText(`${row.windMph} mph`, 648, y);
      ctx.fillText(`${row.precipPct}%`, 808, y);

      ctx.strokeStyle = 'rgba(45, 36, 24, 0.28)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(58, y + 32);
      ctx.lineTo(W - 58, y + 32);
      ctx.stroke();
      y += 88;
    });

    // Footer ranger notice (bold espresso ink)
    ctx.fillStyle = '#2b2218';
    ctx.font = 'italic bold 22px Georgia, serif';
    ctx.fillText('Notice: Conditions shift rapidly along Bay Area ridges.', 68, H - 96);
    ctx.fillText('Take a fresh forecast sheet at any Trail Bulletin board.', 68, H - 62);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }
}
