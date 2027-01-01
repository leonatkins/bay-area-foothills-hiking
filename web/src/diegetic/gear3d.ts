import * as THREE from 'three';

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

    // Painted compass rose dial
    const dialTex = this.createCompassDialTexture();
    const dial = new THREE.Mesh(
      new THREE.CircleGeometry(0.05, 28),
      new THREE.MeshStandardMaterial({
        map: dialTex,
        emissiveMap: dialTex,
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

  private createCompassDialTexture(): THREE.CanvasTexture {
    const size = 512;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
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

/**
 * Physical 3D Handheld 35mm Camera viewmodel & clean PNG photograph capture.
 */
export class FieldCamera3D {
  public readonly group = new THREE.Group();
  private readonly shutterEl: HTMLElement;
  private isHeld = false;
  private holdAnim = 0;

  constructor() {
    this.group.name = 'FieldCamera3D';
    this.group.visible = false;
    this.shutterEl = document.getElementById('camera-shutter-flash')!;

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x222528, roughness: 0.58 });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xd0d6dc,
      roughness: 0.25,
      metalness: 0.85,
    });

    // Camera lower silhouette framing bottom of view like raising a real viewfinder
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.075, 0.045), bodyMat);
    body.position.set(0, -0.08, 0);
    this.group.add(body);

    const topPlate = new THREE.Mesh(new THREE.BoxGeometry(0.182, 0.018, 0.046), chromeMat);
    topPlate.position.set(0, -0.036, 0);
    this.group.add(topPlate);

    const shutterBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.012, 12), chromeMat);
    shutterBtn.position.set(0.062, -0.022, 0);
    this.group.add(shutterBtn);

    const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.01, 14), chromeMat);
    dial.position.set(-0.056, -0.024, 0);
    this.group.add(dial);

    this.group.position.set(0, -0.42, -0.26);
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
    const s = this.holdAnim * this.holdAnim * (3 - 2 * this.holdAnim);
    this.group.position.set(0, THREE.MathUtils.lerp(-0.38, -0.1, s), -0.25);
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
    this.shutterEl.classList.remove('hidden');
    window.setTimeout(() => this.shutterEl.classList.add('hidden'), 110);

    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    a.href = dataUrl;
    a.download = `bay-area-hike-${trailSlug}-${stamp}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}
