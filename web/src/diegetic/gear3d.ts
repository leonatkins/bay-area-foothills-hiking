import * as THREE from 'three';
import { GearModelDef, getDefaultGearModel } from './gearRegistry';

/** WMM2025 linear approximation across the SF Bay Area (~12.95°E at Stanford Dish). */
export function computeMagneticDeclinationDeg(lat: number, lon: number): number {
  return THREE.MathUtils.clamp(12.95 + (lat - 37.4085) * 0.14 - (lon + 122.1795) * 0.07, 11, 15);
}

/**
 * Physical 3D Handheld Brass Magnetic Compass.
 * Needle physically swings with fluid damping toward Magnetic North (~13.0°E in Bay Area).
 */
export class BrassCompass3D {
  public readonly group = new THREE.Group();
  public readonly modelDef: GearModelDef = getDefaultGearModel('compass');
  private readonly needlePivot = new THREE.Group();
  private declinationDeg = 12.95;
  private currentNeedleAngle = 0;
  private needleVel = 0;
  private isHeld = false;
  private holdAnim = 0;

  constructor() {
    this.group.name = 'BrassCompass3D';
    this.group.visible = false;

    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xcfa44e,
      roughness: 0.28,
      metalness: 0.85,
    });
    const darkBrass = new THREE.MeshStandardMaterial({
      color: 0x7c5f28,
      roughness: 0.4,
      metalness: 0.78,
    });

    // Compass case lying flat in palm, tilted cleanly toward hiker's eyes
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.058, 0.018, 28), brassMat);
    this.group.add(base);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.054, 0.005, 8, 28), darkBrass);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.009;
    this.group.add(rim);

    // Hinged open brass lid with sighting mirror line
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.054, 0.004, 24), brassMat);
    lid.rotation.x = 1.9;
    lid.position.set(0, 0.052, -0.072);
    this.group.add(lid);

    // Painted compass rose dial (safely guarded for headless Node environments)
    const dialTex = this.createCompassDialTexture();
    const dial = new THREE.Mesh(
      new THREE.CircleGeometry(0.05, 28),
      new THREE.MeshStandardMaterial({
        color: dialTex ? 0xffffff : 0xefe5cc,
        ...(dialTex ? { map: dialTex, emissiveMap: dialTex } : {}),
        emissive: new THREE.Color(0x22261e),
        emissiveIntensity: 0.3,
        roughness: 0.5,
      })
    );
    dial.rotation.x = -Math.PI / 2;
    dial.position.y = 0.0095;
    this.group.add(dial);

    // Articulated red/silver magnetic needle pointing Magnetic North (~13°E of True North)
    this.needlePivot.position.y = 0.0125;
    this.group.add(this.needlePivot);

    const northTip = new THREE.Mesh(
      new THREE.ConeGeometry(0.0055, 0.04, 4),
      new THREE.MeshStandardMaterial({ color: 0xc93024, roughness: 0.4, metalness: 0.3 })
    );
    northTip.rotation.x = -Math.PI / 2;
    northTip.position.z = -0.02;
    this.needlePivot.add(northTip);

    const southTip = new THREE.Mesh(
      new THREE.ConeGeometry(0.0055, 0.04, 4),
      new THREE.MeshStandardMaterial({ color: 0xdce2e8, roughness: 0.35, metalness: 0.7 })
    );
    southTip.rotation.x = Math.PI / 2;
    southTip.position.z = 0.02;
    this.needlePivot.add(southTip);

    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.006, 10), brassMat);
    this.needlePivot.add(pin);

    this.group.position.set(0.14, -0.45, -0.34);
  }

  public setDeclinationDeg(deg: number): void {
    this.declinationDeg = deg;
  }

  public getNeedleAngle(): number {
    return this.currentNeedleAngle;
  }

  private createCompassDialTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    const size = 512;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext?.('2d');
    if (!ctx) return null;
    const cx = size / 2;
    const cy = size / 2;

    ctx.fillStyle = '#efe5cc';
    ctx.beginPath();
    ctx.arc(cx, cy, 250, 0, Math.PI * 2);
    ctx.fill();

    // Degree ticks
    for (let deg = 0; deg < 360; deg += 5) {
      const a = (deg * Math.PI) / 180 - Math.PI / 2;
      const major = deg % 45 === 0;
      const med = deg % 15 === 0;
      const r0 = major ? 196 : med ? 212 : 226;
      ctx.strokeStyle = major ? '#231b12' : '#6c5a44';
      ctx.lineWidth = major ? 5 : 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * 240, cy + Math.sin(a) * 240);
      ctx.stroke();
    }

    // Subtle engraved declination mark at +13°E
    const da = (13 * Math.PI) / 180 - Math.PI / 2;
    ctx.strokeStyle = '#9e261b';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(da) * 182, cy + Math.sin(da) * 182);
    ctx.lineTo(cx + Math.cos(da) * 240, cy + Math.sin(da) * 240);
    ctx.stroke();
    ctx.fillStyle = '#9e261b';
    ctx.font = 'bold 18px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('DECL 13°E', cx, cy + 88);

    // Cardinal labels (top of circle maps to -Z when rotated -PI/2 around X)
    const labels: [string, number, string][] = [
      ['N', 0, '#9e261b'],
      ['NE', 45, '#594836'],
      ['E', 90, '#231b12'],
      ['SE', 135, '#594836'],
      ['S', 180, '#231b12'],
      ['SW', 225, '#594836'],
      ['W', 270, '#231b12'],
      ['NW', 315, '#594836'],
    ];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [txt, deg, col] of labels) {
      const a = (deg * Math.PI) / 180 - Math.PI / 2;
      const isCard = deg % 90 === 0;
      ctx.fillStyle = col;
      ctx.font = `${isCard ? 'bold 42px' : 'bold 22px'} Georgia, serif`;
      ctx.fillText(txt, cx + Math.cos(a) * 155, cy + Math.sin(a) * 155);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  public setHeld(held: boolean): void {
    this.isHeld = held;
    if (held) this.group.visible = true;
  }

  public update(dt: number, playerYaw: number): void {
    const target = this.isHeld ? 1 : 0;
    this.holdAnim += (target - this.holdAnim) * Math.min(1, dt * 11);
    if (!this.isHeld && this.holdAnim < 0.01) {
      this.group.visible = false;
      return;
    }

    const s = this.holdAnim * this.holdAnim * (3 - 2 * this.holdAnim);
    this.group.position.set(
      THREE.MathUtils.lerp(0.22, 0.12, s),
      THREE.MathUtils.lerp(-0.38, -0.11, s),
      THREE.MathUtils.lerp(-0.24, -0.28, s)
    );
    this.group.rotation.set(THREE.MathUtils.lerp(0.2, 0.68, s), -0.15, 0);

    // True North (-Z) is at -playerYaw; Magnetic North lies declinationDeg East (+X -> CW around +Y -> negative rotY).
    const targetAngle = -playerYaw - THREE.MathUtils.degToRad(this.declinationDeg);
    let diff = targetAngle - this.currentNeedleAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    // Realistic fluid-damped magnetic needle wobble
    this.needleVel += diff * 36 * dt;
    this.needleVel *= Math.exp(-5.5 * dt);
    this.currentNeedleAngle += this.needleVel * dt;
    this.needlePivot.rotation.y = this.currentNeedleAngle;
  }
}

export interface InstantPrintResult {
  dataUrl: string;
  caption: string;
  timestampIso: string;
}

interface CameraPBRMaps {
  leatherMap: THREE.CanvasTexture;
  leatherNormal: THREE.CanvasTexture;
  chromeMap: THREE.CanvasTexture;
  chromeNormal: THREE.CanvasTexture;
  dialMap: THREE.CanvasTexture;
}

let cachedCameraMaps: CameraPBRMaps | null = null;

function hash2Cam(x: number, y: number, mask: number): number {
  let n = Math.imul((x & mask) + Math.imul(y & mask, 374761393), 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function getCameraPBRMaps(): CameraPBRMaps | null {
  if (cachedCameraMaps) return cachedCameraMaps;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;

  const size = 256;
  const makeCanvas = () => {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    return c;
  };

  const lAlb = makeCanvas();
  const lNorm = makeCanvas();
  const cAlb = makeCanvas();
  const cNorm = makeCanvas();
  const dAlb = makeCanvas();
  const lAlbCtx = lAlb.getContext?.('2d');
  const lNormCtx = lNorm.getContext?.('2d');
  const cAlbCtx = cAlb.getContext?.('2d');
  const cNormCtx = cNorm.getContext?.('2d');
  const dAlbCtx = dAlb.getContext?.('2d');
  if (!lAlbCtx || !lNormCtx || !cAlbCtx || !cNormCtx || !dAlbCtx) return null;

  // 1. Pebble-grained dark charcoal camera leatherette (albedo + tangent-space pebble normal)
  const lAlbImg = lAlbCtx.createImageData(size, size);
  const lNormImg = lNormCtx.createImageData(size, size);
  const lHeight = new Float32Array(size * size);
  const cells = 28;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * cells;
      const gy = (y / size) * cells;
      const cx = Math.floor(gx);
      const cy = Math.floor(gy);
      let d1 = 99;
      let d2 = 99;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const nx = (cx + ox + cells) % cells;
          const ny = (cy + oy + cells) % cells;
          const px = cx + ox + 0.18 + 0.64 * hash2Cam(nx * 3 + 1, ny * 7 + 2, 255);
          const py = cy + oy + 0.18 + 0.64 * hash2Cam(nx * 5 + 9, ny * 11 + 4, 255);
          const dist = Math.hypot(gx - px, gy - py);
          if (dist < d1) {
            d2 = d1;
            d1 = dist;
          } else if (dist < d2) {
            d2 = dist;
          }
        }
      }
      // Rounded pebble domes separated by deep charcoal leatherette valleys
      const edge = THREE.MathUtils.clamp((d2 - d1) * 2.4, 0, 1);
      const dome = Math.sqrt(Math.max(0, 1 - Math.min(1, d1 * 1.35) ** 2));
      const grain = hash2Cam(x, y, 255) * 0.08;
      const h = edge * 0.55 + dome * 0.45 + grain;
      lHeight[y * size + x] = h;
      const base = Math.round(16 + h * 26);
      const idx = (y * size + x) * 4;
      lAlbImg.data[idx] = base;
      lAlbImg.data[idx + 1] = base + 1;
      lAlbImg.data[idx + 2] = base + 3;
      lAlbImg.data[idx + 3] = 255;
    }
  }
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) & 255;
    const yp = (y + 1) & 255;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) & 255;
      const xp = (x + 1) & 255;
      const dx = (lHeight[y * size + xp] - lHeight[y * size + xm]) * 4.6;
      const dy = (lHeight[yp * size + x] - lHeight[ym * size + x]) * 4.6;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const idx = (y * size + x) * 4;
      lNormImg.data[idx] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      lNormImg.data[idx + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      lNormImg.data[idx + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      lNormImg.data[idx + 3] = 255;
    }
  }
  lAlbCtx.putImageData(lAlbImg, 0, 0);
  lNormCtx.putImageData(lNormImg, 0, 0);

  // 2. Dark brushed metallic satin-chrome anodized top plate texture
  const cAlbImg = cAlbCtx.createImageData(size, size);
  const cNormImg = cNormCtx.createImageData(size, size);
  const cHeight = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const streak = hash2Cam(0, y, 255) * 0.55 + hash2Cam(7, y >> 1, 255) * 0.45;
    for (let x = 0; x < size; x++) {
      const fine = hash2Cam(x >> 2, y, 255) * 0.28 + Math.sin((x / size) * Math.PI * 2) * 0.08;
      const h = streak * 0.72 + fine * 0.28;
      cHeight[y * size + x] = h;
      const v = THREE.MathUtils.clamp(Math.round(138 + h * 54), 122, 198);
      const idx = (y * size + x) * 4;
      cAlbImg.data[idx] = v;
      cAlbImg.data[idx + 1] = v + 3;
      cAlbImg.data[idx + 2] = v + 7;
      cAlbImg.data[idx + 3] = 255;
    }
  }
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) & 255;
    const yp = (y + 1) & 255;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) & 255;
      const xp = (x + 1) & 255;
      const dx = (cHeight[y * size + xp] - cHeight[y * size + xm]) * 1.3;
      const dy = (cHeight[yp * size + x] - cHeight[ym * size + x]) * 2.8;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const idx = (y * size + x) * 4;
      cNormImg.data[idx] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      cNormImg.data[idx + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      cNormImg.data[idx + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      cNormImg.data[idx + 3] = 255;
    }
  }
  cAlbCtx.putImageData(cAlbImg, 0, 0);
  cNormCtx.putImageData(cNormImg, 0, 0);

  // 3. Engraved mechanical Exposure Compensation Dial cap (-2..+2 EV)
  const cx = size * 0.5;
  const cy = size * 0.5;
  dAlbCtx.fillStyle = '#1e2125';
  dAlbCtx.fillRect(0, 0, size, size);
  const grad = dAlbCtx.createRadialGradient(cx, cy, 8, cx, cy, 122);
  grad.addColorStop(0, '#34393f');
  grad.addColorStop(0.75, '#191c20');
  grad.addColorStop(1, '#101214');
  dAlbCtx.fillStyle = grad;
  dAlbCtx.beginPath();
  dAlbCtx.arc(cx, cy, 122, 0, Math.PI * 2);
  dAlbCtx.fill();

  dAlbCtx.strokeStyle = 'rgba(220,226,232,0.78)';
  dAlbCtx.lineWidth = 3;
  dAlbCtx.beginPath();
  dAlbCtx.arc(cx, cy, 108, 0, Math.PI * 2);
  dAlbCtx.stroke();

  const evTicks: [string, number][] = [
    ['-2', -1.4],
    ['-1', -0.7],
    ['0', 0],
    ['+1', 0.7],
    ['+2', 1.4],
  ];
  dAlbCtx.textAlign = 'center';
  dAlbCtx.textBaseline = 'middle';
  for (const [label, ang] of evTicks) {
    const a = ang - Math.PI / 2;
    dAlbCtx.strokeStyle = label === '0' ? '#e55137' : '#dfe4ea';
    dAlbCtx.lineWidth = label === '0' ? 5 : 3;
    dAlbCtx.beginPath();
    dAlbCtx.moveTo(cx + Math.cos(a) * 84, cy + Math.sin(a) * 84);
    dAlbCtx.lineTo(cx + Math.cos(a) * 106, cy + Math.sin(a) * 106);
    dAlbCtx.stroke();

    dAlbCtx.fillStyle = label === '0' ? '#f06449' : '#e6ebf0';
    dAlbCtx.font = 'bold 26px system-ui, sans-serif';
    dAlbCtx.fillText(label, cx + Math.cos(a) * 60, cy + Math.sin(a) * 60);
  }
  dAlbCtx.fillStyle = '#9aa3ad';
  dAlbCtx.font = 'bold 18px system-ui, sans-serif';
  dAlbCtx.fillText('EV', cx, cy + 72);

  const mkTex = (c: HTMLCanvasElement, isColor: boolean, rx: number, ry: number) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.anisotropy = 4;
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const dialMap = new THREE.CanvasTexture(dAlb);
  dialMap.colorSpace = THREE.SRGBColorSpace;
  dialMap.anisotropy = 4;

  cachedCameraMaps = {
    leatherMap: mkTex(lAlb, true, 4, 3),
    leatherNormal: mkTex(lNorm, false, 4, 3),
    chromeMap: mkTex(cAlb, true, 3, 2),
    chromeNormal: mkTex(cNorm, false, 3, 2),
    dialMap,
  };
  return cachedCameraMaps;
}

/** Builds a rounded rectangle Shape centered at (0, 0) for beveled camera housing extrusions. */
function makeRoundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const rr = Math.min(r, hw * 0.9, hh * 0.9);
  const s = new THREE.Shape();
  s.moveTo(-hw + rr, -hh);
  s.lineTo(hw - rr, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + rr);
  s.lineTo(hw, hh - rr);
  s.quadraticCurveTo(hw, hh, hw - rr, hh);
  s.lineTo(-hw + rr, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - rr);
  s.lineTo(-hw, -hh + rr);
  s.quadraticCurveTo(-hw, -hh, -hw + rr, -hh);
  return s;
}

/** Shared cylindrical gentle card bow so front photo, back card, and perimeter edges stay 100% parallel. */
function evalPrintBowZ(x: number, y: number, w: number, h: number): number {
  const nx = x / (w * 0.5);
  const ny = (y + h * 0.5) / h; // 0 bottom -> 1 top
  return -0.0015 * nx * nx - 0.0009 * ny * ny;
}

/** Builds a gently bowed Polaroid plane (identical curvature for front or back, zero self-clip!). */
function makeCurvedPrintPlane(w: number, h: number, zOffset: number, flipBack = false): THREE.PlaneGeometry {
  const geo = new THREE.PlaneGeometry(w, h, 14, 16);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    pos.setZ(i, zOffset + evalPrintBowZ(x, y, w, h));
  }
  if (flipBack && geo.index) {
    const idx = geo.index.array;
    for (let i = 0; i < idx.length; i += 3) {
      const tmp = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = tmp;
    }
    geo.index.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return geo;
}

/** Builds a watertight curved 4-sided cardstock perimeter rim bridging front & back print surfaces. */
function makeCurvedPrintRim(w: number, h: number, zFront: number, zBack: number): THREE.BufferGeometry {
  const segX = 14;
  const segY = 16;
  const hw = w * 0.5;
  const hh = h * 0.5;
  const perimeter: [number, number][] = [];
  for (let i = 0; i < segX; i++) perimeter.push([-hw + (w * i) / segX, -hh]);
  for (let i = 0; i < segY; i++) perimeter.push([hw, -hh + (h * i) / segY]);
  for (let i = 0; i < segX; i++) perimeter.push([hw - (w * i) / segX, hh]);
  for (let i = 0; i < segY; i++) perimeter.push([-hw, hh - (h * i) / segY]);

  const positions: number[] = [];
  const indices: number[] = [];
  const n = perimeter.length;
  for (let i = 0; i <= n; i++) {
    const [x, y] = perimeter[i % n];
    const bow = evalPrintBowZ(x, y, w, h);
    positions.push(x, y, zFront + bow, x, y, zBack + bow);
  }
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, c, d, b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Physical 3D Face-Held Beveled Vintage Instant-Print Camera ("Bay Instant 600") with procedural
 * dark charcoal pebble-grained leatherette, dark brushed metallic satin-chrome top deck, recessed
 * optical viewfinder with multi-coated emerald glass, fluted rotating exposure dial (-2..+2 EV),
 * rotating focus lens barrel (0.6..100 m), film ejection slot, and glossy curved physical 3D
 * developing Polaroid Print emerging directly from inside the dark slot (4.0 s develop).
 */
export class FieldCamera3D {
  public readonly group = new THREE.Group();
  public readonly modelDef: GearModelDef = getDefaultGearModel('camera');
  private readonly bodyGroup = new THREE.Group();
  private readonly exposureDialPivot = new THREE.Group();
  private readonly focusBarrelPivot = new THREE.Group();
  private readonly shutterBtn: THREE.Mesh;
  private readonly printGroup = new THREE.Group();
  private readonly printFaceMat: THREE.MeshPhysicalMaterial;
  private readonly printDevelopUniform = { value: 0.0 };
  private readonly printSlotLipUniform = { value: 1.0 };
  private readonly shutterEl: HTMLElement | null;

  private isHeld = false;
  private holdAnim = 0;
  private exposureEv = 0;
  private focusMeters = 12;
  private shutterPress = 0;

  // Developing Instant Print state machine
  private printActive = false;
  private printAge = 0;
  private printTex: THREE.CanvasTexture | null = null;

  constructor() {
    this.group.name = 'FieldCamera3D';
    this.group.visible = false;
    this.group.add(this.bodyGroup);

    this.shutterEl =
      typeof document !== 'undefined' && typeof document.getElementById === 'function'
        ? document.getElementById('camera-shutter-flash')
        : null;

    const pbr = getCameraPBRMaps();
    const leatherMat = new THREE.MeshStandardMaterial({
      color: pbr ? 0xffffff : 0x22252a,
      ...(pbr ? { map: pbr.leatherMap, normalMap: pbr.leatherNormal, normalScale: new THREE.Vector2(1.55, 1.55) } : {}),
      roughness: 0.86,
      metalness: 0.05,
    });
    const darkMetalMat = new THREE.MeshStandardMaterial({
      color: 0x1a1e22,
      roughness: 0.38,
      metalness: 0.82,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0x949aa0,
      ...(pbr ? { map: pbr.chromeMap, normalMap: pbr.chromeNormal, normalScale: new THREE.Vector2(0.65, 0.65) } : {}),
      roughness: 0.22,
      metalness: 0.90,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xcfa34c,
      roughness: 0.26,
      metalness: 0.88,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x123e36,
      emissive: 0x09221d,
      emissiveIntensity: 0.42,
      roughness: 0.06,
      metalness: 0.22,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      reflectivity: 0.96,
    });

    // 1. Beveled dark charcoal pebble-leatherette main chassis (rounded corners & soft shoulders)
    const bodyShape = makeRoundedRectShape(0.184, 0.046, 0.009);
    const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
      depth: 0.072,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.003,
      bevelSegments: 3,
      curveSegments: 8,
    });
    bodyGeo.rotateX(Math.PI / 2);
    bodyGeo.center();
    const chassis = new THREE.Mesh(bodyGeo, leatherMat);
    chassis.position.set(0, -0.078, 0);
    this.bodyGroup.add(chassis);

    // Sculpted ergonomic right-hand pebble-leatherette grip bolster & rear thumb rest
    const rightGrip = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.052, 8, 14), leatherMat);
    rightGrip.position.set(0.088, -0.078, 0.004);
    this.bodyGroup.add(rightGrip);
    const thumbRest = new THREE.Mesh(new THREE.CapsuleGeometry(0.006, 0.028, 4, 8), leatherMat);
    thumbRest.rotation.z = Math.PI / 2;
    thumbRest.position.set(0.056, -0.036, 0.026);
    this.bodyGroup.add(thumbRest);

    // 2. Beveled dark brushed metallic satin-chrome top deck + dark leatherette shoulder grip inlays
    const deckShape = makeRoundedRectShape(0.186, 0.048, 0.009);
    const deckGeo = new THREE.ExtrudeGeometry(deckShape, {
      depth: 0.015,
      bevelEnabled: true,
      bevelThickness: 0.0035,
      bevelSize: 0.0028,
      bevelSegments: 3,
      curveSegments: 8,
    });
    deckGeo.rotateX(Math.PI / 2);
    deckGeo.center();
    const topPlate = new THREE.Mesh(deckGeo, chromeMat);
    topPlate.position.set(0, -0.030, 0);
    this.bodyGroup.add(topPlate);

    // Dark charcoal leatherette grip inlays across left/right top deck shoulders
    const shoulderInlayGeo = new THREE.ExtrudeGeometry(makeRoundedRectShape(0.042, 0.036, 0.005), {
      depth: 0.0024,
      bevelEnabled: true,
      bevelThickness: 0.0008,
      bevelSize: 0.0008,
      bevelSegments: 2,
    });
    shoulderInlayGeo.rotateX(Math.PI / 2);
    shoulderInlayGeo.center();
    const leftInlay = new THREE.Mesh(shoulderInlayGeo, leatherMat);
    leftInlay.position.set(-0.068, -0.0195, 0.002);
    const rightInlay = new THREE.Mesh(shoulderInlayGeo, leatherMat);
    rightInlay.position.set(0.068, -0.0195, 0.002);
    this.bodyGroup.add(leftInlay, rightInlay);

    // Heritage instant-film tricolor stripe across rear-top chrome deck & front chassis
    const stripeColors = [0xc94927, 0xe29b2e, 0x3e7d52];
    stripeColors.forEach((col, i) => {
      const stripMat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.45, metalness: 0.08 });
      const frontStrip = new THREE.Mesh(new THREE.BoxGeometry(0.168, 0.0032, 0.002), stripMat);
      frontStrip.position.set(0, -0.096 - i * 0.0036, -0.0275);
      const rearDeckStrip = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.0022, 0.0034), stripMat);
      rearDeckStrip.position.set(0.024, -0.0194, 0.015 + i * 0.0036);
      this.bodyGroup.add(frontStrip, rearDeckStrip);
    });

    // Recessed dark rubber-lipped instant film ejection slot along top deck
    const slotRim = new THREE.Mesh(new THREE.BoxGeometry(0.104, 0.0055, 0.013), darkMetalMat);
    slotRim.position.set(0.014, -0.0185, -0.008);
    this.bodyGroup.add(slotRim);
    const slotVoid = new THREE.Mesh(
      new THREE.BoxGeometry(0.096, 0.0034, 0.0052),
      new THREE.MeshBasicMaterial({ color: 0x040506 })
    );
    slotVoid.position.set(0.014, -0.0168, -0.008);
    this.bodyGroup.add(slotVoid);

    // 3. Sculpted beveled dark-metal optical viewfinder hood + recessed dark bezel + emerald glass
    const vfGeo = new THREE.ExtrudeGeometry(makeRoundedRectShape(0.044, 0.038, 0.006), {
      depth: 0.020,
      bevelEnabled: true,
      bevelThickness: 0.0032,
      bevelSize: 0.0025,
      bevelSegments: 3,
      curveSegments: 8,
    });
    vfGeo.rotateX(Math.PI / 2);
    vfGeo.center();
    const vfHousing = new THREE.Mesh(vfGeo, darkMetalMat);
    vfHousing.position.set(-0.028, -0.010, 0.003);
    this.bodyGroup.add(vfHousing);

    const vfChromeCap = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.003, 0.032), chromeMat);
    vfChromeCap.position.set(-0.028, 0.0028, 0.003);
    this.bodyGroup.add(vfChromeCap);

    // Recessed dark rubber eyecup surround + multi-coated cyan-emerald glass lens + subtle glint
    const eyecupMat = new THREE.MeshStandardMaterial({ color: 0x131619, roughness: 0.88, metalness: 0.05 });
    const eyecupFrame = new THREE.Mesh(new THREE.TorusGeometry(0.0105, 0.0028, 10, 24), eyecupMat);
    eyecupFrame.scale.set(1.22, 0.86, 1);
    eyecupFrame.position.set(-0.028, -0.010, 0.0242);
    this.bodyGroup.add(eyecupFrame);
    const vfGlass = new THREE.Mesh(new THREE.CircleGeometry(0.0096, 20), glassMat);
    vfGlass.scale.set(1.2, 0.84, 1);
    vfGlass.position.set(-0.028, -0.010, 0.0235);
    this.bodyGroup.add(vfGlass);
    const vfGlint = new THREE.Mesh(
      new THREE.CircleGeometry(0.0024, 10),
      new THREE.MeshBasicMaterial({ color: 0xb8f4e8, transparent: true, opacity: 0.52 })
    );
    vfGlint.position.set(-0.023, -0.0068, 0.0244);
    this.bodyGroup.add(vfGlint);

    // 4. Knurled rotating Exposure Compensation Dial (-2..+2 EV) with fluted rim ticks & engraved cap
    this.exposureDialPivot.position.set(-0.068, -0.013, 0.002);
    const dialDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.0148, 0.011, 24), darkMetalMat);
    const dialRimRing = new THREE.Mesh(new THREE.TorusGeometry(0.0138, 0.0012, 8, 24), chromeMat);
    dialRimRing.rotation.x = Math.PI / 2;
    dialRimRing.position.y = 0.0052;
    this.exposureDialPivot.add(dialDrum, dialRimRing);
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const flute = new THREE.Mesh(new THREE.BoxGeometry(0.0014, 0.0095, 0.0018), chromeMat);
      flute.position.set(Math.cos(a) * 0.0144, 0.0, Math.sin(a) * 0.0144);
      flute.rotation.y = -a;
      this.exposureDialPivot.add(flute);
    }
    const dialCapMat = new THREE.MeshStandardMaterial({
      color: pbr ? 0xffffff : 0x22262a,
      ...(pbr ? { map: pbr.dialMap } : {}),
      roughness: 0.36,
      metalness: 0.45,
    });
    const dialCap = new THREE.Mesh(new THREE.CircleGeometry(0.0128, 24), dialCapMat);
    dialCap.rotation.x = -Math.PI / 2;
    dialCap.position.y = 0.0059;
    const dialIndex = new THREE.Mesh(
      new THREE.BoxGeometry(0.0022, 0.0018, 0.0075),
      new THREE.MeshStandardMaterial({ color: 0xd93824, roughness: 0.38 })
    );
    dialIndex.position.set(0, 0.0064, -0.0085);
    this.exposureDialPivot.add(dialCap, dialIndex);
    this.bodyGroup.add(this.exposureDialPivot);

    // 5. Recessed dark satin-chrome shutter collar + domed brushed-brass Shutter Release Button
    const shutterCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.0115, 0.0132, 0.0065, 22), chromeMat);
    shutterCollar.position.set(0.068, -0.0155, 0.004);
    const shutterRecess = new THREE.Mesh(new THREE.TorusGeometry(0.0092, 0.0014, 8, 22), darkMetalMat);
    shutterRecess.rotation.x = Math.PI / 2;
    shutterRecess.position.set(0.068, -0.012, 0.004);
    this.bodyGroup.add(shutterCollar, shutterRecess);
    this.shutterBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.0074, 0.0078, 0.0105, 20), brassMat);
    this.shutterBtn.position.set(0.068, -0.011, 0.004);
    const shutterDome = new THREE.Mesh(new THREE.SphereGeometry(0.0074, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), brassMat);
    shutterDome.scale.set(1, 0.32, 1);
    shutterDome.position.y = 0.005;
    this.shutterBtn.add(shutterDome);
    this.bodyGroup.add(this.shutterBtn);

    // Subtle brushed chrome camera strap lug on left side
    const lug = new THREE.Mesh(new THREE.TorusGeometry(0.0065, 0.0016, 8, 16), chromeMat);
    lug.rotation.y = Math.PI / 2;
    lug.position.set(-0.095, -0.040, 0);
    this.bodyGroup.add(lug);

    // 6. Rotating front Focus Lens Barrel protruding along -Z
    this.focusBarrelPivot.position.set(0.004, -0.066, -0.028);
    const outerBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.029, 0.031, 0.028, 28), darkMetalMat);
    outerBarrel.rotation.x = Math.PI / 2;
    const chromeTrim = new THREE.Mesh(new THREE.TorusGeometry(0.0285, 0.0022, 10, 28), chromeMat);
    chromeTrim.position.z = -0.014;
    const focusGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.0305, 0.0305, 0.012, 24), leatherMat);
    focusGrip.rotation.x = Math.PI / 2;
    focusGrip.position.z = -0.003;
    const focusMarker = new THREE.Mesh(new THREE.BoxGeometry(0.0025, 0.005, 0.005), brassMat);
    focusMarker.position.set(0, 0.0305, -0.003);
    const objectiveGlass = new THREE.Mesh(new THREE.CircleGeometry(0.023, 24), glassMat);
    objectiveGlass.rotation.y = Math.PI;
    objectiveGlass.position.z = -0.0145;
    this.focusBarrelPivot.add(outerBarrel, chromeTrim, focusGrip, focusMarker, objectiveGlass);
    this.bodyGroup.add(this.focusBarrelPivot);

    // 7. Watertight matched curved glossy 3D Instant Print (0.0014 m parallel front/back/rim: ZERO arch-clip!)
    const cardEdgeMat = new THREE.MeshStandardMaterial({
      color: 0xeae3d4,
      roughness: 0.88,
      metalness: 0.0,
    });
    const printBackGeo = makeCurvedPrintPlane(0.092, 0.112, -0.0007, true);
    const printRimGeo = makeCurvedPrintRim(0.092, 0.112, 0.0007, -0.0007);
    const printBack = new THREE.Mesh(printBackGeo, cardEdgeMat);
    const printRim = new THREE.Mesh(printRimGeo, cardEdgeMat);
    this.printGroup.add(printBack, printRim);

    // Seed 1x1 cream DataTexture so USE_MAP stays active from initial shader compile (zero recompile)
    const creamSeed = new THREE.DataTexture(new Uint8Array([244, 239, 227, 255]), 1, 1);
    creamSeed.colorSpace = THREE.SRGBColorSpace;
    creamSeed.needsUpdate = true;

    const uDev = this.printDevelopUniform;
    const uSlotLip = this.printSlotLipUniform;
    this.printFaceMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: creamSeed,
      roughness: 0.14,
      metalness: 0.02,
      clearcoat: 0.88,
      clearcoatRoughness: 0.12,
      emissive: new THREE.Color(0x221f19),
      emissiveMap: creamSeed,
      emissiveIntensity: 0.36,
    });
    this.printFaceMat.onBeforeCompile = (shader) => {
      shader.uniforms.uDevelop = uDev;
      shader.uniforms.uSlotLip = uSlotLip;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vPrintUv;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvPrintUv = uv;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform float uDevelop;\nuniform float uSlotLip;\nvarying vec2 vPrintUv;'
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float pInX = step(0.062, vPrintUv.x) * step(vPrintUv.x, 0.938);
          float pInY = step(0.215, vPrintUv.y) * step(vPrintUv.y, 0.938);
          float pInPhoto = pInX * pInY;
          vec3 pMilky = vec3(0.76, 0.72, 0.60);
          float pLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          vec3 pMid = mix(vec3(0.40, 0.42, 0.36), vec3(pLuma * 1.04, pLuma * 0.92, pLuma * 0.74), 0.76);
          float pS1 = smoothstep(0.0, 0.38, uDevelop);
          float pS2 = smoothstep(0.22, 1.0, uDevelop);
          vec3 pDev = mix(mix(pMilky, pMid, pS1), diffuseColor.rgb, pS2);
          diffuseColor.rgb = mix(diffuseColor.rgb, pDev, pInPhoto);
          // Subtle recessed roller contact shadow at bottom edge where card emerges from camera slot
          float slotAO = 1.0 - (1.0 - smoothstep(0.0, 0.09, vPrintUv.y)) * 0.34 * uSlotLip;
          diffuseColor.rgb *= slotAO;`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float rInPhoto = step(0.062, vPrintUv.x) * step(vPrintUv.x, 0.938) * step(0.215, vPrintUv.y) * step(vPrintUv.y, 0.938);
          roughnessFactor = mix(0.84, roughnessFactor, rInPhoto);`
        );
    };

    const printFaceGeo = makeCurvedPrintPlane(0.092, 0.112, 0.0007, false);
    const printFace = new THREE.Mesh(printFaceGeo, this.printFaceMat);
    this.printGroup.add(printFace);

    this.printGroup.position.set(0.014, -0.072, -0.008);
    this.printGroup.visible = false;
    this.group.add(this.printGroup);

    this.group.position.set(0, -0.42, -0.25);
  }

  public setHeld(held: boolean): void {
    this.isHeld = held;
    if (held) this.group.visible = true;
  }

  public adjustExposure(deltaEv: number): number {
    this.exposureEv = Math.round(THREE.MathUtils.clamp(this.exposureEv + deltaEv, -2, 2) * 4) / 4;
    return this.exposureEv;
  }

  public getExposureEv(): number {
    return this.exposureEv;
  }

  public adjustFocus(delta: number): number {
    this.focusMeters = THREE.MathUtils.clamp(this.focusMeters + delta, 0.6, 100);
    return this.focusMeters;
  }

  public getFocusMeters(): number {
    return this.focusMeters;
  }

  public isPrintDeveloping(): boolean {
    return this.printActive;
  }

  public update(dt: number): void {
    const step = Math.min(Math.max(dt, 0), 0.05);
    const target = this.isHeld ? 1 : 0;
    this.holdAnim += (target - this.holdAnim) * Math.min(1, step * 11);

    if (!this.isHeld && this.holdAnim < 0.01 && !this.printActive) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;

    const s = this.holdAnim * this.holdAnim * (3 - 2 * this.holdAnim);
    this.group.position.set(0, THREE.MathUtils.lerp(-0.38, -0.105, s), -0.245);

    // Smoothly rotate physical Exposure Compensation Dial (-2..+2 EV -> -1.4..+1.4 rad)
    const targetDialRot = (this.exposureEv / 2) * 1.4;
    this.exposureDialPivot.rotation.y += (targetDialRot - this.exposureDialPivot.rotation.y) * Math.min(1, step * 14);

    // Smoothly rotate physical Focus Lens Barrel (log-mapped 0.6..100 m -> 0..1.85 rad)
    const focusNorm = Math.log(this.focusMeters / 0.6) / Math.log(100 / 0.6);
    const targetFocusRot = focusNorm * 1.85;
    this.focusBarrelPivot.rotation.z += (targetFocusRot - this.focusBarrelPivot.rotation.z) * Math.min(1, step * 14);

    // Mechanical shutter release button spring-back
    if (this.shutterPress > 0) {
      this.shutterPress = Math.max(0, this.shutterPress - step * 6.5);
    }
    this.shutterBtn.position.y = -0.011 - this.shutterPress * 0.0038;

    // Physical 3D developing instant print animation:
    //   0.00..0.46 s: slide upward out of the dark camera ejection slot (bottom edge stays seated
    //                 at y = -0.020 m inside the slot lip at y = -0.0168 m: ZERO floating gap!)
    //   0.00..4.00 s: chemically develop from warm milky cream to full crisp glossy print
    //   4.00..5.20 s: admire hold seated in camera slot
    //   5.20..5.85 s: pull cleanly free and tuck down-left into Journal
    if (this.printActive) {
      this.printAge += step;
      const ejectT = THREE.MathUtils.smoothstep(this.printAge, 0.0, 0.46);
      const developLin = THREE.MathUtils.clamp(this.printAge / 4.0, 0, 1);
      const earlyKick = THREE.MathUtils.smoothstep(this.printAge, 0.0, 0.24) * 0.22;
      this.printDevelopUniform.value = THREE.MathUtils.clamp(
        earlyKick + (1 - earlyKick) * Math.pow(developLin, 0.7),
        0,
        1
      );

      const tuckT = THREE.MathUtils.smoothstep(this.printAge, 5.2, 5.85);
      this.printSlotLipUniform.value = 1 - tuckT;

      // Print half-height = 0.056m -> center y = +0.0365m keeps bottom seated at -0.0195m inside slot!
      const baseY = THREE.MathUtils.lerp(-0.072, 0.0365, ejectT);
      const baseZ = -0.008;
      const wobble = Math.sin(this.printAge * 2.4) * 0.0008 * (1 - tuckT);

      this.printGroup.visible = true;
      this.printGroup.position.set(
        THREE.MathUtils.lerp(0.014, -0.14, tuckT) + wobble,
        THREE.MathUtils.lerp(baseY, -0.16, tuckT),
        THREE.MathUtils.lerp(baseZ, -0.02, tuckT)
      );
      this.printGroup.rotation.set(
        THREE.MathUtils.lerp(0.0, -0.035, ejectT) + tuckT * 0.45,
        THREE.MathUtils.lerp(0.0, -0.025, ejectT) - tuckT * 0.35,
        THREE.MathUtils.lerp(0.0, 0.012, ejectT) + tuckT * 0.25
      );

      if (this.printAge >= 5.85) {
        this.printActive = false;
        this.printGroup.visible = false;
      }
    }
  }

  /**
   * Captures a classic square instant-print photograph (cream archival border + warm instant-film
   * color grade + crisp untruncated handwritten date/trail caption), ejects the glossy curved 3D
   * print from the camera slot, and develops it over 4.0 seconds before tucking into the Journal.
   */
  public snapInstantPrint(
    sourceCanvas: HTMLCanvasElement,
    trailName: string,
    landmarkLabel?: string
  ): InstantPrintResult {
    const now = new Date();
    const timestampIso = now.toISOString();
    const caption = landmarkLabel ? `${landmarkLabel} — ${trailName}` : trailName;

    // Brief mechanical shutter blink & button press
    this.shutterPress = 1.0;
    if (this.shutterEl) {
      this.shutterEl.classList.remove('hidden');
      if (typeof window !== 'undefined') {
        window.setTimeout(() => this.shutterEl?.classList.add('hidden'), 110);
      }
    }

    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return { dataUrl: '', caption, timestampIso };
    }

    const w = 512;
    const h = 620;
    const card = document.createElement('canvas');
    card.width = w;
    card.height = h;
    const ctx = card.getContext?.('2d');
    if (!ctx) {
      return { dataUrl: '', caption, timestampIso };
    }

    // Warm archival Polaroid cardstock frame
    ctx.fillStyle = '#f4efe3';
    ctx.fillRect(0, 0, w, h);

    // Subtle paper fiber shading around border
    const borderGrad = ctx.createLinearGradient(0, 0, w, h);
    borderGrad.addColorStop(0, 'rgba(255,255,255,0.22)');
    borderGrad.addColorStop(1, 'rgba(130,112,86,0.10)');
    ctx.fillStyle = borderGrad;
    ctx.fillRect(0, 0, w, h);

    // Square photographic window (448 x 448 centered horizontally, wide cream caption strip below)
    const padX = 32;
    const padY = 34;
    const photoSize = 448;

    const srcW = sourceCanvas.width || 1;
    const srcH = sourceCanvas.height || 1;
    const crop = Math.min(srcW, srcH);
    const sx = Math.max(0, (srcW - crop) * 0.5);
    const sy = Math.max(0, (srcH - crop) * 0.5);

    ctx.save();
    ctx.beginPath();
    ctx.rect(padX, padY, photoSize, photoSize);
    ctx.clip();

    // Respect manual exposure compensation dial (-2..+2 EV) + subtle instant-film tonal warmth
    const expFactor = Math.pow(2, this.exposureEv * 0.42);
    const brightnessPct = Math.round(THREE.MathUtils.clamp(expFactor * 102, 48, 178));
    if ('filter' in ctx) {
      ctx.filter = `brightness(${brightnessPct}%) contrast(107%) saturate(110%) sepia(5%)`;
    }
    try {
      ctx.drawImage(sourceCanvas, sx, sy, crop, crop, padX, padY, photoSize, photoSize);
    } catch {
      const fb = ctx.createLinearGradient(padX, padY, padX, padY + photoSize);
      fb.addColorStop(0, '#8db4d2');
      fb.addColorStop(0.55, '#d5c095');
      fb.addColorStop(1, '#58673e');
      ctx.fillStyle = fb;
      ctx.fillRect(padX, padY, photoSize, photoSize);
    }
    if ('filter' in ctx) ctx.filter = 'none';

    // Gentle instant-film lens corner vignette
    const vig = ctx.createRadialGradient(
      padX + photoSize * 0.5,
      padY + photoSize * 0.5,
      photoSize * 0.34,
      padX + photoSize * 0.5,
      padY + photoSize * 0.5,
      photoSize * 0.72
    );
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(26,18,12,0.22)');
    ctx.fillStyle = vig;
    ctx.fillRect(padX, padY, photoSize, photoSize);
    ctx.restore();

    // Crisp recessed inner bezel shadow around the glossy emulsion square
    ctx.strokeStyle = 'rgba(38, 30, 20, 0.28)';
    ctx.lineWidth = 2;
    ctx.strokeRect(padX + 1, padY + 1, photoSize - 2, photoSize - 2);

    // Crisp, dark, auto-fitted handwritten ink caption & date (NEVER truncates with "...")
    const dateLabel = now.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const evTag =
      Math.abs(this.exposureEv) > 0.05
        ? ` · ${this.exposureEv > 0 ? '+' : ''}${this.exposureEv.toFixed(1)} EV`
        : '';

    const line1 = landmarkLabel || trailName;
    const line2 = landmarkLabel ? `${trailName} · ${dateLabel}${evTag}` : `${dateLabel}${evTag}`;
    const maxTextW = photoSize - 12;

    const drawAutoFit = (text: string, yPos: number, maxPx: number, minPx: number, weight: string, color: string) => {
      let px = maxPx;
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `italic ${weight} ${px}px "EB Garamond", Georgia, serif`;
      if (typeof ctx.measureText === 'function') {
        while (px > minPx && ctx.measureText(text).width > maxTextW) {
          px -= 1;
          ctx.font = `italic ${weight} ${px}px "EB Garamond", Georgia, serif`;
        }
      }
      ctx.fillText(text, w * 0.5, yPos, maxTextW);
    };

    drawAutoFit(line1, padY + photoSize + 44, 26, 17, '700', '#241b13');
    drawAutoFit(line2, padY + photoSize + 84, 19, 14, '600', '#4d3e2e');

    // Bind live CanvasTexture to the physical glossy 3D print mesh and start 4.0 s development!
    this.printTex?.dispose();
    this.printTex = new THREE.CanvasTexture(card);
    this.printTex.colorSpace = THREE.SRGBColorSpace;
    this.printTex.anisotropy = 4;
    this.printTex.needsUpdate = true;
    this.printFaceMat.map = this.printTex;
    this.printFaceMat.emissiveMap = this.printTex;
    this.printFaceMat.needsUpdate = true;
    this.printDevelopUniform.value = 0.0;

    this.printActive = true;
    this.printAge = 0;
    this.printGroup.visible = true;
    this.group.visible = true;

    let dataUrl = '';
    try {
      dataUrl = card.toDataURL('image/jpeg', 0.9);
    } catch {
      dataUrl = '';
    }
    return { dataUrl, caption, timestampIso };
  }

  /** Renders a clean photograph directly from the WebGL canvas and triggers a PNG download */
  public snapPhoto(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    trailSlug: string,
    renderFrame?: () => void
  ): void {
    // Temporarily hide camera viewmodel body so the photograph is pure unobstructed view!
    const wasVis = this.group.visible;
    this.group.visible = false;
    if (renderFrame) renderFrame();
    else renderer.render(scene, camera);
    const dataUrl = renderer.domElement.toDataURL('image/png');
    this.group.visible = wasVis;

    // Brief mechanical shutter blink
    this.shutterPress = 1.0;
    if (this.shutterEl) {
      this.shutterEl.classList.remove('hidden');
      if (typeof window !== 'undefined') {
        window.setTimeout(() => this.shutterEl?.classList.add('hidden'), 110);
      }
    }

    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      a.href = dataUrl;
      a.download = `bay-area-hike-${trailSlug}-${stamp}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  }
}
