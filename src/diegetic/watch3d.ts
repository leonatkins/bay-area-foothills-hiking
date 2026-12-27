import * as THREE from 'three';
import { PacificTimeParts } from '../weather/liveWeather';
import { materialLibrary } from '../world/materialLibrary';

/**
 * Physical 3D Analog Field Wristwatch raised on the hiker's left wrist (`T`).
 * Realistic skin-textured wrist, stitched saddle-leather strap, brushed steel case + lugs,
 * subtle glass crystal, and unobstructed luminous analog dial showing Pacific Time.
 */
export class Watch3D {
  public readonly group = new THREE.Group();
  private readonly hourHand: THREE.Group;
  private readonly minuteHand: THREE.Group;
  private readonly secondHand: THREE.Group;

  private isRaised = false;
  private raiseAnim = 0;

  constructor() {
    this.group.name = 'AnalogWatch3D';
    this.group.visible = false;

    const skinPBR = materialLibrary.getSkin();
    const skinMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: skinPBR.map,
      normalMap: skinPBR.normalMap,
      roughnessMap: skinPBR.roughnessMap,
      roughness: 0.62,
    });
    const sleevePBR = materialLibrary.getCanvasFabric();
    const sleeveMat = new THREE.MeshStandardMaterial({
      color: 0x475a48,
      map: sleevePBR.map,
      normalMap: sleevePBR.normalMap,
      roughness: 0.92,
    });
    const leatherPBR = materialLibrary.getLeather();
    const strapMat = new THREE.MeshStandardMaterial({
      color: 0x7a5030,
      map: leatherPBR.map,
      normalMap: leatherPBR.normalMap,
      roughness: 0.72,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0xd4dbe0,
      roughness: 0.24,
      metalness: 0.88,
    });

    // Jacket sleeve pulled cleanly back to the left (x = -0.19) so it NEVER clips the watch face!
    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.044, 0.24, 16), sleeveMat);
    forearm.rotation.z = Math.PI / 2;
    forearm.position.set(-0.2, 0, -0.008);
    this.group.add(forearm);

    // Tapered skin-textured bare wrist flowing seamlessly into back of left hand (no cut stump!)
    const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.16, 18), skinMat);
    wrist.rotation.z = Math.PI / 2;
    wrist.scale.set(0.78, 1.0, 1.0);
    wrist.position.set(-0.01, 0, -0.006);
    this.group.add(wrist);

    const backHand = new THREE.Mesh(new THREE.SphereGeometry(0.042, 16, 14), skinMat);
    backHand.scale.set(1.35, 0.85, 0.56);
    backHand.position.set(0.095, -0.004, -0.006);
    this.group.add(backHand);

    // Visible stitched saddle-leather watch band wrapping snugly OUTSIDE the wrist + lug straps
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.0085, 10, 28), strapMat);
    strap.rotation.y = Math.PI / 2;
    strap.scale.set(1.02, 0.86, 1.65);
    strap.position.set(0.0, 0.0, -0.004);
    this.group.add(strap);

    for (const sy of [-0.034, 0.034]) {
      const lugStrap = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.024, 0.012), strapMat);
      lugStrap.position.set(0, sy, 0.028);
      lugStrap.rotation.x = sy > 0 ? 0.52 : -0.52;
      this.group.add(lugStrap);
    }

    // Watch case sitting prominently atop the wrist facing camera (+Z)
    const caseGroup = new THREE.Group();
    caseGroup.position.set(0.0, 0.0, 0.036);
    this.group.add(caseGroup);

    // 4 brushed steel watch lugs connecting case to leather band
    for (const lx of [-0.022, 0.022]) {
      for (const ly of [-0.038, 0.038]) {
        const lug = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.016, 0.012), steelMat);
        lug.position.set(lx, ly, -0.002);
        caseGroup.add(lug);
      }
    }

    const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.044, 0.014, 32), steelMat);
    bezel.rotation.x = Math.PI / 2;
    caseGroup.add(bezel);

    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.01, 12), steelMat);
    crown.rotation.z = Math.PI / 2;
    crown.position.set(0.046, 0, 0);
    caseGroup.add(crown);

    // Luminous field watch dial (100% clear of sleeve!)
    const dialTex = this.createDialTexture();
    const dial = new THREE.Mesh(
      new THREE.CircleGeometry(0.0375, 32),
      new THREE.MeshStandardMaterial({
        map: dialTex,
        emissiveMap: dialTex,
        emissive: new THREE.Color(0x28362a),
        emissiveIntensity: 0.45,
        roughness: 0.42,
      })
    );
    dial.position.z = 0.0076;
    caseGroup.add(dial);

    // Subtle reflective sapphire glass crystal dome
    const crystal = new THREE.Mesh(
      new THREE.CircleGeometry(0.038, 32),
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.14,
        roughness: 0.06,
        metalness: 0.1,
        clearcoat: 1.0,
      })
    );
    crystal.position.z = 0.0132;
    caseGroup.add(crystal);

    const lumeHandMat = new THREE.MeshStandardMaterial({
      color: 0xf4f2dc,
      emissive: 0x6f8c68,
      emissiveIntensity: 0.42,
      roughness: 0.35,
    });
    const secMat = new THREE.MeshStandardMaterial({
      color: 0xd9452c,
      emissive: 0x5c1c12,
      emissiveIntensity: 0.35,
      roughness: 0.35,
    });

    this.hourHand = new THREE.Group();
    this.hourHand.position.z = 0.0092;
    const hBar = new THREE.Mesh(new THREE.BoxGeometry(0.0042, 0.02, 0.0012), lumeHandMat);
    hBar.position.y = 0.009;
    this.hourHand.add(hBar);
    caseGroup.add(this.hourHand);

    this.minuteHand = new THREE.Group();
    this.minuteHand.position.z = 0.0106;
    const mBar = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.029, 0.0012), lumeHandMat);
    mBar.position.y = 0.013;
    this.minuteHand.add(mBar);
    caseGroup.add(this.minuteHand);

    this.secondHand = new THREE.Group();
    this.secondHand.position.z = 0.0118;
    const sBar = new THREE.Mesh(new THREE.BoxGeometry(0.0013, 0.033, 0.001), secMat);
    sBar.position.y = 0.012;
    this.secondHand.add(sBar);
    caseGroup.add(this.secondHand);

    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0028, 0.005, 10), steelMat);
    pin.rotation.x = Math.PI / 2;
    pin.position.z = 0.011;
    caseGroup.add(pin);

    this.group.position.set(-0.08, -0.45, -0.26);
  }

  private createDialTexture(): THREE.CanvasTexture {
    const size = 512;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const cx = size / 2;
    const cy = size / 2;

    ctx.fillStyle = '#1b201e';
    ctx.beginPath();
    ctx.arc(cx, cy, 250, 0, Math.PI * 2);
    ctx.fill();

    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
      const isHour = i % 5 === 0;
      const rOuter = 236;
      const rInner = isHour ? 204 : 222;
      ctx.strokeStyle = isHour ? '#dce8c5' : 'rgba(220, 232, 197, 0.45)';
      ctx.lineWidth = isHour ? 6 : 2.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * rInner, cy + Math.sin(a) * rInner);
      ctx.lineTo(cx + Math.cos(a) * rOuter, cy + Math.sin(a) * rOuter);
      ctx.stroke();
    }

    ctx.fillStyle = '#eef4dc';
    ctx.font = 'bold 34px "EB Garamond", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let h = 1; h <= 12; h++) {
      const a = (h / 12) * Math.PI * 2 - Math.PI / 2;
      const r = 166;
      ctx.fillText(String(h), cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }

    ctx.fillStyle = 'rgba(218, 228, 206, 0.6)';
    ctx.font = 'bold 14px system-ui, sans-serif';
    ctx.fillText('FOOTHILLS FIELD', cx, cy - 64);
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillText('PACIFIC TIME', cx, cy + 72);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  public setRaised(raised: boolean): void {
    this.isRaised = raised;
    if (raised) this.group.visible = true;
  }

  public update(dt: number, pacificTime: PacificTimeParts): void {
    const target = this.isRaised ? 1 : 0;
    this.raiseAnim += (target - this.raiseAnim) * Math.min(1, dt * 11);
    if (!this.isRaised && this.raiseAnim < 0.01) {
      this.group.visible = false;
      return;
    }

    const s = this.raiseAnim * this.raiseAnim * (3 - 2 * this.raiseAnim);
    this.group.position.set(
      THREE.MathUtils.lerp(-0.18, 0.0, s),
      THREE.MathUtils.lerp(-0.36, -0.03, s),
      THREE.MathUtils.lerp(-0.22, -0.24, s)
    );
    this.group.rotation.set(
      THREE.MathUtils.lerp(0.65, -0.05, s),
      THREE.MathUtils.lerp(0.35, 0.06, s),
      THREE.MathUtils.lerp(0.2, 0.02, s)
    );

    const secAngle = -((pacificTime.seconds / 60) * Math.PI * 2);
    const minAngle = -(((pacificTime.minutes + pacificTime.seconds / 60) / 60) * Math.PI * 2);
    const hrAngle = -((((pacificTime.hours24 % 12) + pacificTime.minutes / 60) / 12) * Math.PI * 2);

    this.secondHand.rotation.z = secAngle;
    this.minuteHand.rotation.z = minAngle;
    this.hourHand.rotation.z = hrAngle;
  }
}
