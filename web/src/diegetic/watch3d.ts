import * as THREE from 'three';
import { PacificTimeParts } from '../weather/liveWeather';
import { materialLibrary } from '../world/materialLibrary';
import { buildWatchLeftArm } from './humanArm';

/**
 * Physical 3D 40 mm Field Wristwatch mounted on the hiker's sculpted left wrist & hand (`T`).
 * Realistic human forearm/wrist/hand proportions, conforming stitched saddle-leather strap,
 * brushed steel case + lugs, anti-reflective crystal, and crisp high-contrast matte dial.
 */
export class Watch3D {
  public readonly group = new THREE.Group();
  private readonly hourHand: THREE.Group;
  private readonly minuteHand: THREE.Group;
  private readonly secondHand: THREE.Group;
  private readonly dialMat: THREE.MeshStandardMaterial;
  private readonly lumeHandMat: THREE.MeshStandardMaterial;
  private readonly secHandMat: THREE.MeshStandardMaterial;

  private isRaised = false;
  private raiseAnim = 0;

  constructor() {
    this.group.name = 'AnalogWatch3D';
    this.group.visible = false;

    const leatherPBR = materialLibrary.getLeather();
    const strapMat = new THREE.MeshStandardMaterial({
      color: 0x6f4528,
      map: leatherPBR.map,
      normalMap: leatherPBR.normalMap,
      roughness: 0.78,
      metalness: 0.0,
    });
    const stitchMat = new THREE.MeshStandardMaterial({
      color: 0xcab896,
      roughness: 0.9,
      metalness: 0.0,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0xc4ccd2,
      roughness: 0.34,
      metalness: 0.84,
    });
    const bezelDarkMat = new THREE.MeshStandardMaterial({
      color: 0x262b2d,
      roughness: 0.42,
      metalness: 0.7,
    });

    // Sculpted left forearm + bare anatomical wrist + full dorsal left hand & fingers
    const arm = buildWatchLeftArm();
    this.group.add(arm);

    // Conforming oval saddle-leather watch strap hugging the 58 mm x 37 mm wrist cross-section
    // Wrist seat sits at local (0, 0, 0) dorsal; wrist axis runs along X, width along Y, thickness along Z.
    const strapGeo = this.buildConformingStrapGeo(0.02, 0.0285, 0.0188, 0.0028);
    const strapMesh = new THREE.Mesh(strapGeo, strapMat);
    strapMesh.position.set(0, 0, -0.019);
    this.group.add(strapMesh);

    // Subtle leather keeper loop flush on lower strap edge
    const keeper = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.0218, 0.0042), strapMat);
    keeper.position.set(0, -0.0298, -0.019);
    this.group.add(keeper);

    // Subtle cream saddle stitching ticks running along both top/bottom strap edges approaching lugs
    for (const sy of [-1, 1]) {
      for (const sx of [-0.0085, 0.0085]) {
        for (let k = 0; k < 2; k++) {
          const st = new THREE.Mesh(new THREE.BoxGeometry(0.0011, 0.0032, 0.0011), stitchMat);
          st.position.set(sx, sy * (0.022 + k * 0.0052), -0.0015 - k * 0.004);
          st.rotation.x = sy * (0.65 + k * 0.35);
          this.group.add(st);
        }
      }
    }

    // Real-world 40 mm field watch case (bezel radius = 0.0205 m, lug-to-lug = 0.049 m, height = 0.010 m)
    const caseGroup = new THREE.Group();
    caseGroup.position.set(0.0, 0.0, 0.0042);
    this.group.add(caseGroup);

    // 4 brushed steel contoured lugs connecting case cleanly to the leather strap
    for (const lx of [-0.0112, 0.0112]) {
      for (const ly of [-0.0212, 0.0212]) {
        const lug = new THREE.Mesh(new THREE.BoxGeometry(0.0034, 0.0088, 0.0056), steelMat);
        lug.position.set(lx, ly, -0.0015);
        lug.rotation.x = ly > 0 ? 0.14 : -0.14;
        caseGroup.add(lug);
      }
    }

    // Brushed stainless steel mid-case & stepped bezel ring
    const caseBody = new THREE.Mesh(new THREE.CylinderGeometry(0.0205, 0.0212, 0.0084, 40), steelMat);
    caseBody.rotation.x = Math.PI / 2;
    caseGroup.add(caseBody);

    const bezelRing = new THREE.Mesh(new THREE.TorusGeometry(0.0195, 0.0019, 12, 40), bezelDarkMat);
    bezelRing.position.z = 0.0042;
    caseGroup.add(bezelRing);

    // Knurled winding crown at 3 o'clock
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0028, 0.0048, 16), steelMat);
    crown.rotation.z = Math.PI / 2;
    crown.position.set(0.0222, 0, 0.0005);
    caseGroup.add(crown);

    // Crisp 1024x1024 matte anti-glare field watch dial (deep slate/olive + bold ivory indices)
    const dialTex = this.createDialTexture();
    this.dialMat = new THREE.MeshStandardMaterial({
      map: dialTex,
      emissiveMap: dialTex,
      emissive: new THREE.Color(0x465947),
      emissiveIntensity: 0.18,
      roughness: 0.88,
      metalness: 0.0,
    });
    const dial = new THREE.Mesh(new THREE.CircleGeometry(0.0182, 40), this.dialMat);
    dial.position.z = 0.0045;
    caseGroup.add(dial);

    // Subtle anti-reflective domed sapphire crystal (never turns into a white glare disc!)
    const crystal = new THREE.Mesh(
      new THREE.CircleGeometry(0.0184, 40),
      new THREE.MeshPhysicalMaterial({
        color: 0xdcebf0,
        transparent: true,
        opacity: 0.055,
        roughness: 0.12,
        metalness: 0.05,
        clearcoat: 0.35,
        depthWrite: false,
      })
    );
    crystal.position.z = 0.0074;
    caseGroup.add(crystal);

    this.lumeHandMat = new THREE.MeshStandardMaterial({
      color: 0xf4f0dc,
      emissive: 0x8fb886,
      emissiveIntensity: 0.22,
      roughness: 0.45,
      metalness: 0.1,
    });
    this.secHandMat = new THREE.MeshStandardMaterial({
      color: 0xd63e28,
      emissive: 0x6b1d14,
      emissiveIntensity: 0.2,
      roughness: 0.4,
    });

    // Hour hand (tapered sword silhouette)
    this.hourHand = new THREE.Group();
    this.hourHand.position.z = 0.0054;
    const hShape = new THREE.Mesh(new THREE.BoxGeometry(0.0022, 0.0102, 0.0006), this.lumeHandMat);
    hShape.position.y = 0.0044;
    this.hourHand.add(hShape);
    caseGroup.add(this.hourHand);

    // Minute hand
    this.minuteHand = new THREE.Group();
    this.minuteHand.position.z = 0.0061;
    const mShape = new THREE.Mesh(new THREE.BoxGeometry(0.0015, 0.0148, 0.0006), this.lumeHandMat);
    mShape.position.y = 0.0065;
    this.minuteHand.add(mShape);
    caseGroup.add(this.minuteHand);

    // Sweeping second hand with counterweight & bright red tip
    this.secondHand = new THREE.Group();
    this.secondHand.position.z = 0.0067;
    const sBar = new THREE.Mesh(new THREE.BoxGeometry(0.0007, 0.0185, 0.0005), this.secHandMat);
    sBar.position.y = 0.0058;
    this.secondHand.add(sBar);
    caseGroup.add(this.secondHand);

    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.0014, 0.0014, 0.0028, 12), steelMat);
    pin.rotation.x = Math.PI / 2;
    pin.position.z = 0.006;
    caseGroup.add(pin);

    this.group.position.set(-0.08, -0.45, -0.26);
  }

  /** Builds a rectangular-profile leather strap band wrapping snugly around the oval wrist cross-section. */
  private buildConformingStrapGeo(widthX: number, radiusY: number, radiusZ: number, thickness: number): THREE.BufferGeometry {
    const segs = 36;
    const halfW = widthX * 0.5;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    // 4-point cross-section around the band loop: [outer-left, outer-right, inner-right, inner-left]
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const theta = u * Math.PI * 2;
      const cy = Math.cos(theta);
      const sz = Math.sin(theta);
      const oy = cy * (radiusY + thickness);
      const oz = sz * (radiusZ + thickness);
      const iy = cy * radiusY;
      const iz = sz * radiusZ;

      positions.push(
        -halfW, oy, oz,
        halfW, oy, oz,
        halfW, iy, iz,
        -halfW, iy, iz
      );
      uvs.push(0, u * 3, 1, u * 3, 1, u * 3, 0, u * 3);
    }

    for (let i = 0; i < segs; i++) {
      const a = i * 4;
      const b = (i + 1) * 4;
      for (let k = 0; k < 4; k++) {
        const k2 = (k + 1) % 4;
        indices.push(a + k, b + k, a + k2, a + k2, b + k, b + k2);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  private createDialTexture(): THREE.CanvasTexture {
    const size = 1024;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const cx = size / 2;
    const cy = size / 2;

    // Deep matte slate-olive field dial with subtle radial vignette
    const bg = ctx.createRadialGradient(cx, cy, 40, cx, cy, 500);
    bg.addColorStop(0, '#1e2723');
    bg.addColorStop(1, '#101613');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(cx, cy, 500, 0, Math.PI * 2);
    ctx.fill();

    // Outer railroad minute chapter ring
    ctx.strokeStyle = 'rgba(222, 232, 206, 0.42)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, 472, 0, Math.PI * 2);
    ctx.stroke();

    // Minute & luminous hour ticks
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
      const isHour = i % 5 === 0;
      const rOuter = 468;
      const rInner = isHour ? 412 : 444;
      ctx.strokeStyle = isHour ? '#eef4dc' : 'rgba(220, 232, 200, 0.65)';
      ctx.lineWidth = isHour ? 12 : 5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * rInner, cy + Math.sin(a) * rInner);
      ctx.lineTo(cx + Math.cos(a) * rOuter, cy + Math.sin(a) * rOuter);
      ctx.stroke();
    }

    // Crisp 12-hour bold field numerals
    ctx.fillStyle = '#f5f6e6';
    ctx.font = 'bold 74px "EB Garamond", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let h = 1; h <= 12; h++) {
      const a = (h / 12) * Math.PI * 2 - Math.PI / 2;
      ctx.fillText(String(h), cx + Math.cos(a) * 336, cy + Math.sin(a) * 336);
    }

    // Inner 24-hour military field track (13-24)
    ctx.fillStyle = 'rgba(210, 224, 194, 0.68)';
    ctx.font = 'bold 30px system-ui, sans-serif';
    for (let h = 1; h <= 12; h++) {
      const a = (h / 12) * Math.PI * 2 - Math.PI / 2;
      ctx.fillText(String(h + 12), cx + Math.cos(a) * 238, cy + Math.sin(a) * 238);
    }

    // Minimalist field branding
    ctx.fillStyle = 'rgba(228, 236, 212, 0.78)';
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.fillText('FOOTHILLS FIELD', cx, cy - 122);
    ctx.fillStyle = 'rgba(212, 168, 102, 0.85)';
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.fillText('PACIFIC TIME', cx, cy + 128);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  public setRaised(raised: boolean): void {
    this.isRaised = raised;
    if (raised) this.group.visible = true;
  }

  public update(dt: number, pacificTime: PacificTimeParts, isNightFactor = 0): void {
    const target = this.isRaised ? 1 : 0;
    this.raiseAnim += (target - this.raiseAnim) * Math.min(1, dt * 11);
    if (!this.isRaised && this.raiseAnim < 0.01) {
      this.group.visible = false;
      return;
    }

    const s = this.raiseAnim * this.raiseAnim * (3 - 2 * this.raiseAnim);
    // Raised closer at a natural wrist-checking angle so the 40 mm dial is clear and framed by full wrist/hand/arm
    this.group.position.set(
      THREE.MathUtils.lerp(-0.2, -0.012, s),
      THREE.MathUtils.lerp(-0.34, -0.022, s),
      THREE.MathUtils.lerp(-0.22, -0.175, s)
    );
    this.group.rotation.set(
      THREE.MathUtils.lerp(0.65, -0.04, s),
      THREE.MathUtils.lerp(0.35, 0.08, s),
      THREE.MathUtils.lerp(0.24, 0.12, s)
    );

    // Subtle Super-LumiNova glow boost at night without blowing out white
    this.dialMat.emissiveIntensity = THREE.MathUtils.lerp(0.14, 0.78, isNightFactor);
    this.lumeHandMat.emissiveIntensity = THREE.MathUtils.lerp(0.18, 0.95, isNightFactor);
    this.secHandMat.emissiveIntensity = THREE.MathUtils.lerp(0.16, 0.62, isNightFactor);

    const secAngle = -((pacificTime.seconds / 60) * Math.PI * 2);
    const minAngle = -(((pacificTime.minutes + pacificTime.seconds / 60) / 60) * Math.PI * 2);
    const hrAngle = -((((pacificTime.hours24 % 12) + pacificTime.minutes / 60) / 12) * Math.PI * 2);

    this.secondHand.rotation.z = secAngle;
    this.minuteHand.rotation.z = minAngle;
    this.hourHand.rotation.z = hrAngle;
  }
}
