import * as THREE from 'three';
import { PrintedForecastSheet } from '../types';
import { materialLibrary } from '../world/materialLibrary';

/**
 * Physical 3D printed paper Weather Forecast sheet held by the hiker (`F`).
 * Because it is real paper, its printed text remains static from the moment it was
 * picked up until replaced with a fresh printed copy from a Trail Bulletin.
 */
export class ForecastSheet3D {
  public readonly group = new THREE.Group();
  private readonly sheetMat: THREE.MeshStandardMaterial;
  private isOpen = false;
  private openAnim = 0;

  constructor() {
    this.group.name = 'ForecastSheet3D';
    this.group.visible = false;

    const geo = new THREE.PlaneGeometry(0.34, 0.45, 12, 14);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const crease = Math.abs(y) < 0.015 ? -0.003 : 0;
      const curl = -(x * x * 0.12 + y * y * 0.08);
      pos.setZ(i, crease + curl);
    }
    geo.computeVertexNormals();

    const paperPBR = materialLibrary.getPaper();
    this.sheetMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      normalMap: paperPBR.normalMap,
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughness: 0.94,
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
    this.group.position.set(0, THREE.MathUtils.lerp(-0.5, -0.02, s), THREE.MathUtils.lerp(-0.36, -0.44, s));
    this.group.rotation.x = THREE.MathUtils.lerp(-0.65, -0.06, s);
  }

  private renderPrintedPaper(sheet: PrintedForecastSheet): THREE.CanvasTexture {
    const W = 640;
    const H = 840;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d')!;

    // Slightly weathered printed park bulletin paper
    ctx.fillStyle = '#f2ead6';
    ctx.fillRect(0, 0, W, H);

    // Subtle paper fold crease across center
    ctx.fillStyle = 'rgba(85, 68, 45, 0.08)';
    ctx.fillRect(0, H * 0.5 - 3, W, 6);

    // Header masthead
    ctx.fillStyle = '#24452f';
    ctx.fillRect(28, 28, W - 56, 98);

    ctx.fillStyle = '#e8c468';
    ctx.font = 'bold 16px Georgia, serif';
    ctx.fillText('BAY AREA FOOTHILLS PARKS  •  DAILY WEATHER BULLETIN', 48, 60);

    ctx.fillStyle = '#f5f0e2';
    ctx.font = 'bold 28px Georgia, serif';
    ctx.fillText(sheet.trailName.toUpperCase(), 48, 102);

    // Static issued stamp banner (reinforcing that paper does not auto-update!)
    ctx.fillStyle = '#e3d7bc';
    ctx.fillRect(28, 134, W - 56, 44);
    ctx.strokeStyle = '#6c5c43';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(28, 134, W - 56, 44);

    ctx.fillStyle = '#6e2b1d';
    ctx.font = 'bold 16px monospace';
    ctx.fillText(`PRINTED: ${sheet.issuedLabel}`, 44, 162);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#4a3d2d';
    ctx.fillText(sheet.city.toUpperCase(), W - 44, 162);
    ctx.textAlign = 'left';

    // Conditions at time of printing
    ctx.fillStyle = '#231b13';
    ctx.font = 'bold 58px Georgia, serif';
    ctx.fillText(`${sheet.tempF}°F`, 48, 260);

    ctx.font = 'bold 24px Georgia, serif';
    ctx.fillText(sheet.conditionLabel, 212, 238);
    ctx.fillStyle = '#574837';
    ctx.font = '18px Georgia, serif';
    ctx.fillText(`Wind ${sheet.windMph} mph   •   Humidity ${sheet.humidityPct}%`, 212, 268);

    // Divider
    ctx.strokeStyle = '#7e6c52';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(40, 298);
    ctx.lineTo(W - 40, 298);
    ctx.stroke();

    // Hourly printed forecast table
    ctx.fillStyle = '#24452f';
    ctx.font = 'bold 17px Georgia, serif';
    ctx.fillText('HOURLY OUTLOOK FOR TODAY', 44, 336);

    ctx.fillStyle = '#6b5a45';
    ctx.font = 'bold 14px monospace';
    ctx.fillText('TIME', 44, 372);
    ctx.fillText('TEMP', 146, 372);
    ctx.fillText('SKY', 238, 372);
    ctx.fillText('WIND', 432, 372);
    ctx.fillText('RAIN', 536, 372);

    ctx.strokeStyle = 'rgba(90, 74, 52, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(40, 384);
    ctx.lineTo(W - 40, 384);
    ctx.stroke();

    let y = 426;
    for (const row of sheet.hourly) {
      ctx.fillStyle = '#231b13';
      ctx.font = 'bold 18px monospace';
      ctx.fillText(row.hourLabel, 44, y);
      ctx.fillText(`${row.tempF}°`, 148, y);

      ctx.font = '18px Georgia, serif';
      ctx.fillText(row.conditionLabel, 238, y);

      ctx.font = '17px monospace';
      ctx.fillStyle = '#4f4232';
      ctx.fillText(`${row.windMph} mph`, 432, y);
      ctx.fillText(`${row.precipPct}%`, 540, y);

      ctx.strokeStyle = 'rgba(90, 74, 52, 0.16)';
      ctx.beginPath();
      ctx.moveTo(40, y + 18);
      ctx.lineTo(W - 40, y + 18);
      ctx.stroke();
      y += 58;
    }

    // Footer ranger notice
    ctx.fillStyle = '#5c4c38';
    ctx.font = 'italic 15px Georgia, serif';
    ctx.fillText('Notice: Conditions shift rapidly along Bay Area ridges.', 44, H - 62);
    ctx.fillText('Take a fresh forecast sheet at any Trail Bulletin board.', 44, H - 38);

    ctx.strokeStyle = '#473a2b';
    ctx.lineWidth = 3;
    ctx.strokeRect(18, 18, W - 36, H - 36);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }
}
