import * as THREE from 'three';

/**
 * Approximate geomagnetic declination (degrees East positive) across the San Francisco Bay Area.
 * ~13.0°E at Stanford Dish (37.4085°N, 122.1795°W) with a realistic WMM-style regional gradient.
 */
export function bayAreaDeclinationDeg(lat: number, lon: number): number {
  return 13.0 + (lat - 37.41) * 0.35 + (lon + 122.18) * 0.18;
}

function hasCanvas2D(): boolean {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

function formatDeclinationLabel(deg: number): string {
  const absDeg = Math.abs(deg);
  const rounded = Math.abs(absDeg - Math.round(absDeg)) < 0.05 ? absDeg.toFixed(0) : absDeg.toFixed(1);
  return `${rounded}°${deg >= 0 ? 'E' : 'W'}`;
}

/**
 * Physical 3D Handheld Brass Magnetic Compass.
 * Needle swings with fluid damping toward Magnetic North, incorporating Bay Area declination (~13.0°E),
 * an anti-reflective glass lens dome, and a luminous night phosphor index & tip.
 */
export class BrassCompass3D {
  public readonly group = new THREE.Group();
  private readonly needlePivot = new THREE.Group();
  private readonly dialMat: THREE.MeshStandardMaterial;
  private readonly northPhosphorMat: THREE.MeshStandardMaterial;
  private readonly northPipMat: THREE.MeshStandardMaterial;
  private dialTex: THREE.CanvasTexture | null = null;
  private readonly sharedGeos: THREE.BufferGeometry[] = [];
  private readonly sharedMats: THREE.Material[] = [];

  private declinationDeg = 13.0;
  private renderedDeclinationDeg = NaN;
  private currentNeedleAngle = 0;
  private needleVel = 0;
  private isHeld = false;
  private holdAnim = 0;

  constructor() {
    this.group.name = 'BrassCompass3D';
    this.group.visible = false;

    const brassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc89d49,
        roughness: 0.52,
        metalness: 0.72,
      })
    );
    const darkBrass = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x6e5322,
        roughness: 0.56,
        metalness: 0.68,
      })
    );
    const mirrorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9aa8b2,
        roughness: 0.14,
        metalness: 0.88,
      })
    );

    // Compass case lying flat in palm, tilted cleanly toward hiker's eyes
    const base = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.06, 0.062, 0.019, 64)), brassMat);
    this.group.add(base);

    const lowerChamfer = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.059, 0.0028, 12, 64)),
      darkBrass
    );
    lowerChamfer.rotation.x = Math.PI / 2;
    lowerChamfer.position.y = -0.008;
    this.group.add(lowerChamfer);

    const rim = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(0.057, 0.0052, 16, 64)), darkBrass);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.0095;
    this.group.add(rim);

    // Softly fluted bezel grip ridges around the compass bezel (satin finish to avoid specular pin-pricks)
    const notchGeo = this.trackGeo(new THREE.CylinderGeometry(0.0013, 0.0013, 0.0042, 8));
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const notch = new THREE.Mesh(notchGeo, darkBrass);
      notch.position.set(Math.sin(a) * 0.0612, 0.0085, Math.cos(a) * 0.0612);
      this.group.add(notch);
    }

    // Lanyard thumb ring at near edge (+Z)
    const ringPost = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.004, 0.004, 0.012, 12)),
      darkBrass
    );
    ringPost.rotation.x = Math.PI / 2;
    ringPost.position.set(0, 0.001, 0.065);
    this.group.add(ringPost);

    const lanyardRing = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.01, 0.0018, 10, 24)),
      brassMat
    );
    lanyardRing.rotation.x = Math.PI / 2;
    lanyardRing.position.set(0, 0.001, 0.077);
    this.group.add(lanyardRing);

    // Flush-seated 3-knuckle brass hinge anchored to the north (-Z) bezel edge
    const hingePos = new THREE.Vector3(0, 0.012, -0.059);
    const caseHingeLug = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.032, 0.010, 0.010)),
      darkBrass
    );
    caseHingeLug.position.set(0, 0.0075, -0.059);
    this.group.add(caseHingeLug);

    const outerKnuckleGeo = this.trackGeo(new THREE.CylinderGeometry(0.0048, 0.0048, 0.008, 16));
    for (const side of [-1, 1]) {
      const knuckle = new THREE.Mesh(outerKnuckleGeo, darkBrass);
      knuckle.rotation.z = Math.PI / 2;
      knuckle.position.set(side * 0.0125, hingePos.y, hingePos.z);
      this.group.add(knuckle);
    }
    const hingePin = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.0024, 0.0024, 0.036, 12)),
      brassMat
    );
    hingePin.rotation.z = Math.PI / 2;
    hingePin.position.copy(hingePos);
    this.group.add(hingePin);

    // Hinged lid pivot: at rotation.x = 0 the lid lies flat over the dial; negative X opens it upward
    const lidPivot = new THREE.Group();
    lidPivot.position.copy(hingePos);
    lidPivot.rotation.x = -1.92;
    this.group.add(lidPivot);

    const centerKnuckle = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.0048, 0.0048, 0.016, 16)),
      brassMat
    );
    centerKnuckle.rotation.z = Math.PI / 2;
    lidPivot.add(centerKnuckle);

    const lidHingeTab = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.024, 0.0044, 0.012)),
      brassMat
    );
    lidHingeTab.position.set(0, 0.0018, 0.005);
    lidPivot.add(lidHingeTab);

    const lid = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.058, 0.058, 0.004, 64)), brassMat);
    lid.position.set(0, 0.002, 0.059);
    lidPivot.add(lid);

    const lidInnerLip = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.0565, 0.0024, 10, 64)),
      darkBrass
    );
    lidInnerLip.rotation.x = Math.PI / 2;
    lidInnerLip.position.set(0, -0.0018, 0);
    lid.add(lidInnerLip);

    // Inner sighting mirror faces -Y when lid is closed (faces hiker when open)
    const mirror = new THREE.Mesh(
      this.trackGeo(new THREE.CircleGeometry(0.050, 48)),
      mirrorMat
    );
    mirror.position.set(0, -0.0022, 0);
    mirror.rotation.x = Math.PI / 2;
    lid.add(mirror);

    // Sighting hairline etched down the mirror
    const sightLine = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.0016, 0.001, 0.094)),
      darkBrass
    );
    sightLine.position.set(0, -0.0026, 0);
    lid.add(sightLine);

    // Painted compass rose dial with declination engraving
    this.dialMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: new THREE.Color(0x2d3b2c),
        emissiveIntensity: 0.1,
        roughness: 0.74,
        metalness: 0.02,
      })
    );
    this.refreshDialTexture();

    const dial = new THREE.Mesh(this.trackGeo(new THREE.CircleGeometry(0.0535, 64)), this.dialMat);
    dial.rotation.x = -Math.PI / 2;
    dial.position.y = 0.0098;
    this.group.add(dial);

    // Subtle luminous lubber pip at 0° (True North reference index on inner bezel)
    this.northPipMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9ef0ba,
        emissive: new THREE.Color(0x4dff8c),
        emissiveIntensity: 0.05,
        roughness: 0.35,
        metalness: 0.05,
      })
    );
    const northPip = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.0028, 0.0018, 0.006)), this.northPipMat);
    northPip.position.set(0, 0.0118, -0.0525);
    this.group.add(northPip);

    // Articulated red/silver magnetic needle (-Z = North tip, +Z = South tip).
    // Note: At 01_closeup_flora_trail the hiker faces S 12.2° W toward Stanford Dish, so real
    // Magnetic North (13°E) lies directly behind them (+Z / near S on the fixed dial).
    this.needlePivot.position.y = 0.0124;
    this.group.add(this.needlePivot);

    const northTip = new THREE.Mesh(
      this.trackGeo(new THREE.ConeGeometry(0.0060, 0.042, 4)),
      this.trackMat(new THREE.MeshStandardMaterial({ color: 0xd12c20, roughness: 0.36, metalness: 0.22 }))
    );
    northTip.rotation.x = -Math.PI / 2;
    northTip.scale.set(1, 1, 0.45);
    northTip.position.z = -0.021;
    this.needlePivot.add(northTip);

    this.northPhosphorMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x9cf7bb,
        emissive: new THREE.Color(0x4eff8f),
        emissiveIntensity: 0.06,
        roughness: 0.32,
        metalness: 0.05,
      })
    );
    const phosphorTip = new THREE.Mesh(
      this.trackGeo(new THREE.ConeGeometry(0.0026, 0.008, 4)),
      this.northPhosphorMat
    );
    phosphorTip.rotation.x = -Math.PI / 2;
    phosphorTip.scale.set(1, 1, 0.48);
    phosphorTip.position.set(0, 0.0005, -0.040);
    this.needlePivot.add(phosphorTip);

    const southTip = new THREE.Mesh(
      this.trackGeo(new THREE.ConeGeometry(0.0054, 0.041, 4)),
      this.trackMat(new THREE.MeshStandardMaterial({ color: 0xc8d2dc, roughness: 0.42, metalness: 0.65 }))
    );
    southTip.rotation.x = Math.PI / 2;
    southTip.scale.set(1, 1, 0.45);
    southTip.position.z = 0.0205;
    this.needlePivot.add(southTip);

    const pin = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.0042, 0.0048, 0.0055, 16)), brassMat);
    pin.position.y = 0.0006;
    this.needlePivot.add(pin);

    // Anti-reflective coated glass lens disc & inner retaining gasket ring
    const glassRetainer = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.0535, 0.0017, 12, 64)),
      brassMat
    );
    glassRetainer.rotation.x = Math.PI / 2;
    glassRetainer.position.y = 0.0152;
    this.group.add(glassRetainer);

    const glassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc2dfee,
        transparent: true,
        opacity: 0.09,
        roughness: 0.12,
        metalness: 0.1,
        depthWrite: false,
      })
    );
    const glassLens = new THREE.Mesh(this.trackGeo(new THREE.CircleGeometry(0.0532, 64)), glassMat);
    glassLens.rotation.x = -Math.PI / 2;
    glassLens.position.y = 0.0168;
    glassLens.renderOrder = 2;
    this.group.add(glassLens);

    this.group.position.set(-0.082, -0.42, -0.29);
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.sharedGeos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.sharedMats.push(m);
    return m;
  }

  public setDeclinationDeg(deg: number): void {
    this.declinationDeg = deg;
    if (!Number.isFinite(this.renderedDeclinationDeg) || Math.abs(deg - this.renderedDeclinationDeg) >= 0.05) {
      this.refreshDialTexture();
    }
  }

  private refreshDialTexture(): void {
    if (!hasCanvas2D()) {
      this.dialMat.color.setHex(0xefe5cc);
      this.renderedDeclinationDeg = this.declinationDeg;
      return;
    }
    const nextTex = this.createCompassDialTexture(this.declinationDeg);
    if (this.dialTex) this.dialTex.dispose();
    this.dialTex = nextTex;
    this.dialMat.map = nextTex;
    this.dialMat.emissiveMap = nextTex;
    this.dialMat.needsUpdate = true;
    this.renderedDeclinationDeg = this.declinationDeg;
  }

  private createCompassDialTexture(declinationDeg: number): THREE.CanvasTexture {
    const size = 512;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const cx = size / 2;
    const cy = size / 2;

    // Aged ivory parchment card with subtle radial vignette
    const grad = ctx.createRadialGradient(cx, cy, 40, cx, cy, 254);
    grad.addColorStop(0, '#f4ebd4');
    grad.addColorStop(0.82, '#ebe0c2');
    grad.addColorStop(1, '#d2c3a0');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, 252, 0, Math.PI * 2);
    ctx.fill();

    // Inner hairline bezel circles
    ctx.strokeStyle = 'rgba(72, 56, 36, 0.32)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 194, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 118, 0, Math.PI * 2);
    ctx.stroke();

    // Compact engraved 8-point compass rose star (frees clean parchment for bold 13°E & MAG engravings)
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 - Math.PI / 2;
      const isCard = i % 2 === 0;
      const tipR = isCard ? 62 : 42;
      const halfSpread = 0.24;
      // Shaded half
      ctx.fillStyle = isCard ? '#3b3022' : '#74624a';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * tipR, cy + Math.sin(a) * tipR);
      ctx.lineTo(cx + Math.cos(a - halfSpread) * 18, cy + Math.sin(a - halfSpread) * 18);
      ctx.closePath();
      ctx.fill();
      // Light half
      ctx.fillStyle = isCard ? '#a8926e' : '#c8b695';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * tipR, cy + Math.sin(a) * tipR);
      ctx.lineTo(cx + Math.cos(a + halfSpread) * 18, cy + Math.sin(a + halfSpread) * 18);
      ctx.closePath();
      ctx.fill();
    }

    // Crisp degree ticks every 5°
    for (let deg = 0; deg < 360; deg += 5) {
      const a = (deg * Math.PI) / 180 - Math.PI / 2;
      const major = deg % 45 === 0;
      const med = deg % 15 === 0;
      const r0 = major ? 196 : med ? 210 : 226;
      ctx.strokeStyle = deg === 0 ? '#a61e12' : major ? '#1c150e' : '#5e4e3a';
      ctx.lineWidth = deg === 0 ? 7 : major ? 5 : med ? 2.8 : 1.8;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * 242, cy + Math.sin(a) * 242);
      ctx.stroke();
    }

    // Numeric azimuth labels at 30° intervals (skipping cardinals)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 18px Georgia, serif';
    ctx.fillStyle = '#473726';
    for (let deg = 30; deg < 360; deg += 30) {
      if (deg % 90 === 0) continue;
      const a = (deg * Math.PI) / 180 - Math.PI / 2;
      ctx.fillText(String(deg), cx + Math.cos(a) * 184, cy + Math.sin(a) * 184);
    }

    // Declination arc & crisp red/amber index line (Bay Area ~13°E)
    const decLabel = formatDeclinationLabel(declinationDeg);
    const northAngle = -Math.PI / 2;
    const decAngle = (declinationDeg * Math.PI) / 180 - Math.PI / 2;
    const ccw = declinationDeg < 0;

    ctx.strokeStyle = '#c24a12';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, cy, 206, northAngle, decAngle, ccw);
    ctx.stroke();

    // Red/amber radial declination index line + outer wedge pointer
    ctx.strokeStyle = '#b92614';
    ctx.lineWidth = 5.5;
    ctx.setLineDash([8, 5]);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(decAngle) * 108, cy + Math.sin(decAngle) * 108);
    ctx.lineTo(cx + Math.cos(decAngle) * 238, cy + Math.sin(decAngle) * 238);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#c42d16';
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(decAngle) * 248, cy + Math.sin(decAngle) * 248);
    ctx.lineTo(cx + Math.cos(decAngle - 0.085) * 212, cy + Math.sin(decAngle - 0.085) * 212);
    ctx.lineTo(cx + Math.cos(decAngle + 0.085) * 212, cy + Math.sin(decAngle + 0.085) * 212);
    ctx.closePath();
    ctx.fill();

    // Bold declination callout tucked cleanly on upper parchment beside the red dashed index
    ctx.font = 'bold 31px Georgia, serif';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#f4ebd4';
    ctx.fillStyle = '#a41e10';
    const tagX = cx + (declinationDeg >= 0 ? 64 : -64);
    const tagY = cy - 72;
    ctx.strokeText(decLabel, tagX, tagY);
    ctx.fillText(decLabel, tagX, tagY);

    // Bold engraved lower dial stamp: MAG 13°E
    ctx.font = 'bold 35px Georgia, serif';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#f4ebd4';
    ctx.fillStyle = '#8b1c10';
    ctx.strokeText(`MAG ${decLabel}`, cx, cy + 92);
    ctx.fillText(`MAG ${decLabel}`, cx, cy + 92);

    // Cardinal labels (top of circle maps to -Z when rotated -PI/2 around X)
    const labels: [string, number, string][] = [
      ['N', 0, '#9b1a10'],
      ['NE', 45, '#4c3c2a'],
      ['E', 90, '#16100a'],
      ['SE', 135, '#4c3c2a'],
      ['S', 180, '#16100a'],
      ['SW', 225, '#4c3c2a'],
      ['W', 270, '#16100a'],
      ['NW', 315, '#4c3c2a'],
    ];
    for (const [txt, deg, col] of labels) {
      const a = (deg * Math.PI) / 180 - Math.PI / 2;
      const isCard = deg % 90 === 0;
      ctx.fillStyle = col;
      ctx.font = `${isCard ? 'bold 52px' : 'bold 22px'} Georgia, serif`;
      ctx.fillText(txt, cx + Math.cos(a) * (isCard ? 150 : 150), cy + Math.sin(a) * (isCard ? 150 : 150));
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

  public update(dt: number, playerYaw: number, isNightFactor = 0): void {
    const target = this.isHeld ? 1 : 0;
    this.holdAnim += (target - this.holdAnim) * Math.min(1, dt * 11);
    if (!this.isHeld && this.holdAnim < 0.01) {
      this.group.visible = false;
      return;
    }

    const s = this.holdAnim * this.holdAnim * (3 - 2 * this.holdAnim);
    this.group.position.set(
      THREE.MathUtils.lerp(-0.18, -0.082, s),
      THREE.MathUtils.lerp(-0.36, -0.038, s),
      THREE.MathUtils.lerp(-0.26, -0.29, s)
    );
    this.group.rotation.set(THREE.MathUtils.lerp(0.28, 0.98, s), THREE.MathUtils.lerp(0.06, 0.10, s), 0);

    // Scale luminous night phosphor elements smoothly with darkness
    const night = THREE.MathUtils.clamp(isNightFactor, 0, 1);
    this.northPhosphorMat.emissiveIntensity = THREE.MathUtils.lerp(0.06, 1.85, night);
    this.northPipMat.emissiveIntensity = THREE.MathUtils.lerp(0.05, 1.35, night);
    this.dialMat.emissiveIntensity = THREE.MathUtils.lerp(0.08, 0.42, night);

    // Player's forward is (-sin(yaw), -cos(yaw)); True North (-Z) is at -playerYaw.
    // East declination (+13°E) points clockwise toward +X (right of True N) in local XZ,
    // which is negative rotation around +Y in Three.js so the needle aligns with the engraved 13°E mark.
    const targetAngle = -playerYaw - THREE.MathUtils.degToRad(this.declinationDeg);
    let diff = targetAngle - this.currentNeedleAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    // Realistic fluid-damped magnetic needle swing
    this.needleVel += diff * 34 * dt;
    this.needleVel *= Math.exp(-5.8 * dt);
    this.currentNeedleAngle += this.needleVel * dt;
    this.needlePivot.rotation.y = this.currentNeedleAngle;
  }

  public dispose(): void {
    if (this.dialTex) {
      this.dialTex.dispose();
      this.dialTex = null;
    }
    for (const g of this.sharedGeos) g.dispose();
    for (const m of this.sharedMats) m.dispose();
  }
}

/**
 * Physical 3D Handheld Vintage Instant-Film Rangefinder Camera & developing instant Print card.
 * Retains full PNG download support while ejecting a physical print that develops over ~4.2 s.
 */
export class FieldCamera3D {
  public readonly group = new THREE.Group();
  private readonly shutterEl: HTMLElement | null;
  private readonly shutterBtn: THREE.Mesh;
  private readonly shutterBaseY = 0.019;
  private readonly printPivot = new THREE.Group();
  private readonly printPhotoMat: THREE.MeshStandardMaterial;
  private readonly printChemMat: THREE.MeshStandardMaterial;
  private readonly printChemMesh: THREE.Mesh;
  private readonly sharedGeos: THREE.BufferGeometry[] = [];
  private readonly sharedMats: THREE.Material[] = [];
  private readonly ownedTexs: THREE.Texture[] = [];

  private printTex: THREE.CanvasTexture | null = null;
  private captureSeq = 0;
  private isHeld = false;
  private holdAnim = 0;
  private shutterRecoil = 0;
  private printActive = false;
  private printEjectTime = 0;
  private printDevelopTime = 0;
  private readonly printEjectDuration = 0.65;
  private readonly printDevelopDuration = 4.2;

  constructor() {
    this.group.name = 'FieldCamera3D';
    this.group.visible = false;
    this.shutterEl =
      typeof document !== 'undefined' && typeof document.getElementById === 'function'
        ? document.getElementById('camera-shutter-flash')
        : null;

    const leatherTex = this.createLeatheretteTexture();
    const chromeTex = this.createBrushedChromeTexture();

    const leatherMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: leatherTex ? 0xffffff : 0x34383f,
        map: leatherTex,
        bumpMap: leatherTex,
        bumpScale: 0.0028,
        roughness: 0.68,
        metalness: 0.12,
      })
    );
    const chromeMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd4d9df,
        map: chromeTex,
        roughness: 0.24,
        metalness: 0.88,
      })
    );
    const anodizedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2b3038,
        roughness: 0.38,
        metalness: 0.72,
      })
    );
    const vfFrameMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x22262d,
        roughness: 0.58,
        metalness: 0.35,
      })
    );
    const vfCavityMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x0c0e11,
        roughness: 0.95,
        metalness: 0.0,
      })
    );
    const rubberMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x26292e,
        roughness: 0.85,
        metalness: 0.04,
      })
    );
    const redAccentMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb42a22,
        roughness: 0.32,
        metalness: 0.35,
      })
    );
    const coatedGlassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x243f4f,
        emissive: new THREE.Color(0x112531),
        emissiveIntensity: 0.25,
        roughness: 0.07,
        metalness: 0.82,
      })
    );
    const viewfinderGlassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e3340,
        transparent: true,
        opacity: 0.36,
        roughness: 0.08,
        metalness: 0.55,
        depthWrite: false,
      })
    );

    // Main leatherette-wrapped rangefinder body
    const body = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.172, 0.074, 0.048)), leatherMat);
    body.position.set(0, -0.044, 0);
    this.group.add(body);

    // Rounded leatherette shoulder grip strips on left & right ends
    const sideCapGeo = this.trackGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.074, 18));
    const leftGrip = new THREE.Mesh(sideCapGeo, leatherMat);
    leftGrip.position.set(-0.086, -0.044, 0);
    this.group.add(leftGrip);
    const rightGrip = new THREE.Mesh(sideCapGeo, leatherMat);
    rightGrip.position.set(0.086, -0.044, 0);
    this.group.add(rightGrip);

    // Brushed chrome top deck & bottom base plate
    const topPlate = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.174, 0.017, 0.05)), chromeMat);
    topPlate.position.set(0, 0.001, 0);
    this.group.add(topPlate);

    const topCapGeo = this.trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 0.017, 18));
    const topCapL = new THREE.Mesh(topCapGeo, chromeMat);
    topCapL.position.set(-0.086, 0.001, 0);
    this.group.add(topCapL);
    const topCapR = new THREE.Mesh(topCapGeo, chromeMat);
    topCapR.position.set(0.086, 0.001, 0);
    this.group.add(topCapR);

    const bottomPlate = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.174, 0.01, 0.05)), chromeMat);
    bottomPlate.position.set(0, -0.085, 0);
    this.group.add(bottomPlate);

    const botCapGeo = this.trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 0.01, 18));
    const botCapL = new THREE.Mesh(botCapGeo, chromeMat);
    botCapL.position.set(-0.086, -0.085, 0);
    this.group.add(botCapL);
    const botCapR = new THREE.Mesh(botCapGeo, chromeMat);
    botCapR.position.set(0.086, -0.085, 0);
    this.group.add(botCapR);

    // Instant-film ejection slot nestled cleanly on the top-front deck
    const slotHousing = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.104, 0.006, 0.012)), anodizedMat);
    slotHousing.position.set(0, 0.011, 0.006);
    this.group.add(slotHousing);

    const slotMouth = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.096, 0.003, 0.005)), rubberMat);
    slotMouth.position.set(0, 0.0135, 0.006);
    this.group.add(slotMouth);

    // Knurled film-advance dial (top-right) & rewind/speed dial (top-left)
    const advanceDial = this.createKnurledDial(0.0135, 0.011, 20, chromeMat, anodizedMat);
    advanceDial.position.set(0.072, 0.0145, 0.002);
    this.group.add(advanceDial);

    const speedDial = this.createKnurledDial(0.0115, 0.009, 16, anodizedMat, chromeMat);
    speedDial.position.set(-0.064, 0.0135, 0.001);
    this.group.add(speedDial);

    // Shutter release button with red anodized collar (presses inward on snapPhoto)
    const shutterCollar = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.0095, 0.0105, 0.005, 18)),
      anodizedMat
    );
    shutterCollar.position.set(0.056, 0.012, -0.011);
    this.group.add(shutterCollar);

    this.shutterBtn = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.0072, 0.0072, 0.012, 16)),
      chromeMat
    );
    this.shutterBtn.position.set(0.056, this.shutterBaseY, -0.011);
    this.group.add(this.shutterBtn);

    const shutterDot = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.0034, 0.0034, 0.002, 12)),
      redAccentMat
    );
    shutterDot.position.set(0, 0.0062, 0);
    this.shutterBtn.add(shutterDot);

    // Subtle strap lugs on both chrome edges
    const lugGeo = this.trackGeo(new THREE.TorusGeometry(0.006, 0.0014, 6, 12));
    const lugL = new THREE.Mesh(lugGeo, chromeMat);
    lugL.position.set(-0.111, -0.004, 0);
    this.group.add(lugL);
    const lugR = new THREE.Mesh(lugGeo, chromeMat);
    lugR.position.set(0.111, -0.004, 0);
    this.group.add(lugR);

    // Rear (+Z) recessed optical rangefinder eyepiece & thumb grip facing the hiker
    const rearVfX = -0.044;
    const rearVfY = -0.018;
    const rearVfCavity = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.026, 0.016, 0.002)),
      vfCavityMat
    );
    rearVfCavity.position.set(rearVfX, rearVfY, 0.0242);
    this.group.add(rearVfCavity);

    const rearOpticRing = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.0054, 0.0008, 8, 20)),
      anodizedMat
    );
    rearOpticRing.position.set(rearVfX, rearVfY, 0.0255);
    this.group.add(rearOpticRing);

    const rearEyeGlass = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(0.025, 0.015)),
      viewfinderGlassMat
    );
    rearEyeGlass.position.set(rearVfX, rearVfY, 0.0268);
    rearEyeGlass.renderOrder = 2;
    this.group.add(rearEyeGlass);

    const rearFrameTop = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.032, 0.0032, 0.006)), vfFrameMat);
    rearFrameTop.position.set(rearVfX, rearVfY + 0.009, 0.0265);
    const rearFrameBot = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.032, 0.0032, 0.006)), vfFrameMat);
    rearFrameBot.position.set(rearVfX, rearVfY - 0.009, 0.0265);
    const rearFrameL = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.0034, 0.016, 0.006)), vfFrameMat);
    rearFrameL.position.set(rearVfX - 0.0143, rearVfY, 0.0265);
    const rearFrameR = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.0034, 0.016, 0.006)), vfFrameMat);
    rearFrameR.position.set(rearVfX + 0.0143, rearVfY, 0.0265);
    this.group.add(rearFrameTop, rearFrameBot, rearFrameL, rearFrameR);

    const thumbRidge = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.022, 0.008, 0.007)),
      rubberMat
    );
    thumbRidge.position.set(0.072, -0.022, 0.025);
    this.group.add(thumbRidge);

    // Subtle flash-ready amber jewel on rear top-right deck
    const readyLamp = new THREE.Mesh(
      this.trackGeo(new THREE.SphereGeometry(0.0026, 8, 8)),
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xd98a4a,
          emissive: new THREE.Color(0xc96920),
          emissiveIntensity: 0.35,
          roughness: 0.25,
        })
      )
    );
    readyLamp.position.set(0.036, 0.004, 0.0255);
    this.group.add(readyLamp);

    // Front (-Z) recessed optical rangefinder bright-line window, metering cell & signature red dot
    const frontVfX = -0.044;
    const frontVfY = -0.001;
    const frontVfCavity = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.027, 0.016, 0.002)),
      vfCavityMat
    );
    frontVfCavity.position.set(frontVfX, frontVfY, -0.0246);
    this.group.add(frontVfCavity);

    const vfFrontGlass = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(0.026, 0.015)),
      viewfinderGlassMat
    );
    vfFrontGlass.rotation.y = Math.PI;
    vfFrontGlass.position.set(frontVfX, frontVfY, -0.0268);
    vfFrontGlass.renderOrder = 2;
    this.group.add(vfFrontGlass);

    const frontFrameTop = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.034, 0.0032, 0.006)), vfFrameMat);
    frontFrameTop.position.set(frontVfX, frontVfY + 0.009, -0.0265);
    const frontFrameBot = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.034, 0.0032, 0.006)), vfFrameMat);
    frontFrameBot.position.set(frontVfX, frontVfY - 0.009, -0.0265);
    const frontFrameL = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.0036, 0.016, 0.006)), vfFrameMat);
    frontFrameL.position.set(frontVfX - 0.0152, frontVfY, -0.0265);
    const frontFrameR = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.0036, 0.016, 0.006)), vfFrameMat);
    frontFrameR.position.set(frontVfX + 0.0152, frontVfY, -0.0265);
    this.group.add(frontFrameTop, frontFrameBot, frontFrameL, frontFrameR);

    const meterWin = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.014, 0.012, 0.004)),
      chromeMat
    );
    meterWin.position.set(0.056, -0.001, -0.025);
    this.group.add(meterWin);

    const badgeDot = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.0055, 0.0055, 0.003, 16)),
      redAccentMat
    );
    badgeDot.rotation.x = Math.PI / 2;
    badgeDot.position.set(-0.068, -0.026, -0.025);
    this.group.add(badgeDot);

    // Protruding anodized stepped lens barrel + knurled focus ring + coated front glass (-Z)
    const barrelMount = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.035, 0.037, 0.018, 28)),
      chromeMat
    );
    barrelMount.rotation.x = Math.PI / 2;
    barrelMount.position.set(0.004, -0.039, -0.03);
    this.group.add(barrelMount);

    const barrelCore = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.031, 0.033, 0.034, 28)),
      anodizedMat
    );
    barrelCore.rotation.x = Math.PI / 2;
    barrelCore.position.set(0.004, -0.039, -0.052);
    this.group.add(barrelCore);

    const focusRing = this.createKnurledRing(0.033, 0.012, 28, rubberMat, anodizedMat);
    focusRing.rotation.x = Math.PI / 2;
    focusRing.position.set(0.004, -0.039, -0.052);
    this.group.add(focusRing);

    const filterBezel = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(0.0295, 0.0022, 8, 28)),
      chromeMat
    );
    filterBezel.position.set(0.004, -0.039, -0.069);
    this.group.add(filterBezel);

    const lensGlass = new THREE.Mesh(
      this.trackGeo(new THREE.CircleGeometry(0.028, 28)),
      coatedGlassMat
    );
    lensGlass.rotation.y = Math.PI;
    lensGlass.position.set(0.004, -0.039, -0.067);
    this.group.add(lensGlass);

    // Physical 3D Instant Print card ejecting upward/forward from the top film slot
    this.printPivot.visible = false;
    this.printPivot.position.set(0, -0.03, 0.006);
    this.printPivot.rotation.x = 0;
    this.group.add(this.printPivot);

    // Classic cream matte instant-print frame with thicker lower chin border
    const paperMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4efe4,
        emissive: new THREE.Color(0x28241d),
        emissiveIntensity: 0.14,
        roughness: 0.9,
        metalness: 0.0,
      })
    );
    const cardFrame = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.092, 0.108, 0.0016)),
      paperMat
    );
    this.printPivot.add(cardFrame);

    // Recessed glossy/matte developing emulsion window
    this.printPhotoMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2c343d,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.02,
        roughness: 0.25,
        metalness: 0.02,
      })
    );
    const photoPlane = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(0.08, 0.072)),
      this.printPhotoMat
    );
    photoPlane.position.set(0, 0.01, 0.001);
    this.printPivot.add(photoPlane);

    // Dark chemical slate film overlay fading out smoothly over ~4.2 s
    this.printChemMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x171b22,
        roughness: 0.24,
        metalness: 0.06,
        transparent: true,
        opacity: 0.94,
        depthWrite: false,
      })
    );
    this.printChemMesh = new THREE.Mesh(
      this.trackGeo(new THREE.PlaneGeometry(0.0802, 0.0722)),
      this.printChemMat
    );
    this.printChemMesh.position.set(0, 0.01, 0.0014);
    this.printChemMesh.renderOrder = 3;
    this.printPivot.add(this.printChemMesh);

    this.group.position.set(-0.058, -0.42, -0.32);
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.sharedGeos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.sharedMats.push(m);
    return m;
  }

  private createKnurledDial(
    radius: number,
    height: number,
    knurls: number,
    bodyMat: THREE.Material,
    capMat: THREE.Material
  ): THREE.Group {
    const g = new THREE.Group();
    const core = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(radius, radius, height, 20)), bodyMat);
    g.add(core);
    const cap = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(radius * 0.72, radius * 0.72, height + 0.0016, 16)),
      capMat
    );
    g.add(cap);
    const toothGeo = this.trackGeo(new THREE.BoxGeometry(0.0016, height * 0.92, 0.0018));
    for (let i = 0; i < knurls; i++) {
      const a = (i / knurls) * Math.PI * 2;
      const tooth = new THREE.Mesh(toothGeo, bodyMat);
      tooth.position.set(Math.sin(a) * radius, 0, Math.cos(a) * radius);
      tooth.rotation.y = a;
      g.add(tooth);
    }
    return g;
  }

  private createKnurledRing(
    radius: number,
    length: number,
    ribs: number,
    mat: THREE.Material,
    accentMat: THREE.Material
  ): THREE.Group {
    const g = new THREE.Group();
    const base = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(radius, radius, length, 24)), mat);
    g.add(base);
    const ribGeo = this.trackGeo(new THREE.BoxGeometry(0.0022, length * 0.94, 0.0022));
    for (let i = 0; i < ribs; i++) {
      const a = (i / ribs) * Math.PI * 2;
      const rib = new THREE.Mesh(ribGeo, accentMat);
      rib.position.set(Math.sin(a) * (radius + 0.0005), 0, Math.cos(a) * (radius + 0.0005));
      rib.rotation.y = a;
      g.add(rib);
    }
    return g;
  }

  private createLeatheretteTexture(): THREE.CanvasTexture | null {
    if (!hasCanvas2D()) return null;
    const size = 256;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    // Deep charcoal leatherette crevices (no double-multiply with white leatherMat color)
    ctx.fillStyle = '#2d3138';
    ctx.fillRect(0, 0, size, size);
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < 1600; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 1.6 + rand() * 2.4;
      // Subtle crevice halo around each raised pebble
      ctx.fillStyle = '#1f2228';
      ctx.beginPath();
      ctx.arc(x, y, r + 0.7, 0, Math.PI * 2);
      ctx.fill();

      const v = Math.floor(54 + rand() * 34);
      ctx.fillStyle = `rgb(${v},${v + 4},${v + 9})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 2);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.ownedTexs.push(tex);
    return tex;
  }

  private createBrushedChromeTexture(): THREE.CanvasTexture | null {
    if (!hasCanvas2D()) return null;
    const w = 256;
    const h = 64;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#d4d9df';
    ctx.fillRect(0, 0, w, h);
    let seed = 4242;
    const rand = () => {
      seed = (seed * 48271) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let y = 0; y < h; y++) {
      const v = Math.floor(194 + rand() * 34);
      ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
      ctx.fillRect(0, y, w, 1);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.ownedTexs.push(tex);
    return tex;
  }

  public setHeld(held: boolean): void {
    this.isHeld = held;
    if (held) this.group.visible = true;
  }

  public update(dt: number): void {
    const target = this.isHeld ? 1 : 0;
    this.holdAnim += (target - this.holdAnim) * Math.min(1, dt * 11);
    if (!this.isHeld && this.holdAnim < 0.01) {
      this.group.visible = false;
      return;
    }

    // Smooth shutter button depression + subtle mechanical kickback recoil
    if (this.shutterRecoil > 0) {
      this.shutterRecoil = Math.max(0, this.shutterRecoil - dt * 6.2);
    }
    this.shutterBtn.position.y = this.shutterBaseY - this.shutterRecoil * 0.0052;

    const s = this.holdAnim * this.holdAnim * (3 - 2 * this.holdAnim);
    this.group.position.set(
      THREE.MathUtils.lerp(-0.04, -0.058, s),
      THREE.MathUtils.lerp(-0.38, -0.06, s),
      THREE.MathUtils.lerp(-0.3, -0.32, s) + this.shutterRecoil * 0.008
    );
    this.group.rotation.set(
      THREE.MathUtils.lerp(0.02, 0.12, s) + this.shutterRecoil * 0.032,
      THREE.MathUtils.lerp(0.0, 0.08, s),
      0
    );

    // Ejecting instant print animation + ~4.2 s dark-slate chemical development curve
    if (this.printActive) {
      this.printEjectTime = Math.min(this.printEjectDuration, this.printEjectTime + dt);
      this.printDevelopTime = Math.min(this.printDevelopDuration, this.printDevelopTime + dt);

      const eRaw = this.printEjectTime / this.printEjectDuration;
      const eEase = 1 - Math.pow(1 - eRaw, 3);
      this.printPivot.visible = true;
      // Card half-height is 0.054; y=0.058 keeps its bottom edge (y=0.004) seated inside the top slot (y=0.014).
      this.printPivot.position.set(
        0,
        THREE.MathUtils.lerp(-0.03, 0.058, eEase),
        0.006
      );
      this.printPivot.rotation.x = THREE.MathUtils.lerp(0.0, -0.05, eEase);

      const dRaw = this.printDevelopTime / this.printDevelopDuration;
      const dSmooth = dRaw * dRaw * (3 - 2 * dRaw);
      // Faster early ghost emergence so the image emerges out of dark chemical slate right away
      const reveal = Math.pow(dSmooth, 0.65);

      const tintR = THREE.MathUtils.lerp(0.2, 1.0, reveal);
      const tintG = THREE.MathUtils.lerp(0.25, 1.0, reveal);
      const tintB = THREE.MathUtils.lerp(0.32, 1.0, reveal);
      this.printPhotoMat.color.setRGB(tintR, tintG, tintB);
      this.printPhotoMat.emissiveIntensity = THREE.MathUtils.lerp(0.01, 0.14, reveal);
      this.printPhotoMat.roughness = THREE.MathUtils.lerp(0.22, 0.86, dSmooth);

      this.printChemMat.opacity = Math.max(0, 0.94 * (1 - Math.pow(dRaw, 0.62)));
      this.printChemMesh.visible = this.printChemMat.opacity > 0.005;
    }
  }

  /** Renders a clean photograph directly from the WebGL canvas, ejects a developing 3D Print, and downloads a PNG. */
  public snapPhoto(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    trailSlug: string,
    renderFrame?: () => void
  ): void {
    // Temporarily hide camera viewmodel & prior print card so the photograph is pure unobstructed view!
    const wasVis = this.group.visible;
    this.group.visible = false;
    if (renderFrame) renderFrame();
    else renderer.render(scene, camera);
    const dataUrl = renderer.domElement.toDataURL('image/png');
    this.group.visible = wasVis;

    // Trigger mechanical shutter press recoil + brief screen blink
    this.shutterRecoil = 1.0;
    if (this.shutterEl) {
      this.shutterEl.classList.remove('hidden');
      window.setTimeout(() => this.shutterEl?.classList.add('hidden'), 110);
    }

    // Reset instant print card immediately and decode captured PNG onto a fresh CanvasTexture
    this.disposePrintTexture();
    this.printActive = true;
    this.printEjectTime = 0;
    this.printDevelopTime = 0;
    this.printPivot.visible = true;
    this.printPivot.position.set(0, -0.03, 0.006);
    this.printPivot.rotation.x = 0;
    this.printPhotoMat.color.setRGB(0.2, 0.25, 0.32);
    this.printPhotoMat.emissiveIntensity = 0.01;
    this.printPhotoMat.roughness = 0.22;
    this.printChemMat.opacity = 0.94;
    this.printChemMesh.visible = true;

    const seq = ++this.captureSeq;
    if (hasCanvas2D() && typeof Image === 'function') {
      const img = new Image();
      img.onload = () => {
        if (seq !== this.captureSeq) return;
        const tw = 384;
        const th = 346;
        const canvas = document.createElement('canvas');
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        // Center-crop image into the classic instant-film window aspect ratio
        const targetAspect = tw / th;
        const srcAspect = img.width / Math.max(1, img.height);
        let sx = 0;
        let sy = 0;
        let sw = img.width;
        let sh = img.height;
        if (srcAspect > targetAspect) {
          sw = img.height * targetAspect;
          sx = (img.width - sw) * 0.5;
        } else {
          sh = img.width / targetAspect;
          sy = (img.height - sh) * 0.5;
        }
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, tw, th);

        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        this.disposePrintTexture();
        this.printTex = tex;
        this.printPhotoMat.map = tex;
        this.printPhotoMat.emissiveMap = tex;
        this.printPhotoMat.needsUpdate = true;
      };
      img.src = dataUrl;
    }

    if (hasCanvas2D() && document.body) {
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      a.href = dataUrl;
      a.download = `bay-area-hike-${trailSlug}-${stamp}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  }

  private disposePrintTexture(): void {
    if (this.printTex) {
      this.printTex.dispose();
      this.printTex = null;
    }
    this.printPhotoMat.map = null;
    this.printPhotoMat.emissiveMap = null;
    this.printPhotoMat.needsUpdate = true;
  }

  public dispose(): void {
    this.captureSeq++;
    this.disposePrintTexture();
    for (const t of this.ownedTexs) t.dispose();
    for (const g of this.sharedGeos) g.dispose();
    for (const m of this.sharedMats) m.dispose();
  }
}
