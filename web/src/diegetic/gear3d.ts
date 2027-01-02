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

/**
 * Physical 3D Face-Held Vintage Instant-Print Camera ("Bay Instant 600") with leatherette grip,
 * chrome top plate, optical viewfinder window housing, rotating exposure compensation dial
 * (-2..+2 EV), rotating focus lens barrel (0.6..100 m), film ejection slot, and physical 3D
 * developing Polaroid Print animation (4.0 s chemical develop before tucking into the Journal).
 */
export class FieldCamera3D {
  public readonly group = new THREE.Group();
  public readonly modelDef: GearModelDef = getDefaultGearModel('camera');
  private readonly bodyGroup = new THREE.Group();
  private readonly exposureDialPivot = new THREE.Group();
  private readonly focusBarrelPivot = new THREE.Group();
  private readonly shutterBtn: THREE.Mesh;
  private readonly printGroup = new THREE.Group();
  private readonly printShaderMat: THREE.ShaderMaterial;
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

    const leatherMat = new THREE.MeshStandardMaterial({
      color: 0x1c1f22,
      roughness: 0.84,
      metalness: 0.04,
    });
    const darkMetalMat = new THREE.MeshStandardMaterial({
      color: 0x262a2e,
      roughness: 0.44,
      metalness: 0.72,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xd4dadf,
      roughness: 0.24,
      metalness: 0.88,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xc9a04e,
      roughness: 0.3,
      metalness: 0.85,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x17342f,
      emissive: 0x081916,
      emissiveIntensity: 0.28,
      roughness: 0.08,
      metalness: 0.18,
      clearcoat: 1.0,
      reflectivity: 0.92,
    });

    // Sculpted vintage instant-print body framing bottom of view when held to eye
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.186, 0.082, 0.052), leatherMat);
    chassis.position.set(0, -0.078, 0);
    this.bodyGroup.add(chassis);

    // Ergonomic sculpted right-hand leatherette grip bolster
    const rightGrip = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.054, 6, 12), leatherMat);
    rightGrip.position.set(0.086, -0.078, 0.004);
    this.bodyGroup.add(rightGrip);

    // Subtle vintage Bay Foothills tricolor stripe across lower front leatherette
    const stripeColors = [0xc95f2b, 0xd89c3a, 0x4b7352];
    stripeColors.forEach((col, i) => {
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(0.172, 0.0032, 0.002),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.62 })
      );
      strip.position.set(0, -0.098 - i * 0.0036, -0.0265);
      this.bodyGroup.add(strip);
    });

    // Brushed satin-chrome top plate
    const topPlate = new THREE.Mesh(new THREE.BoxGeometry(0.188, 0.020, 0.054), chromeMat);
    topPlate.position.set(0, -0.031, 0);
    this.bodyGroup.add(topPlate);

    // Recessed dark rubber-lipped instant film ejection slot along the top plate
    const slotRim = new THREE.Mesh(new THREE.BoxGeometry(0.102, 0.005, 0.011), darkMetalMat);
    slotRim.position.set(0, -0.020, -0.008);
    this.bodyGroup.add(slotRim);
    const slotVoid = new THREE.Mesh(
      new THREE.BoxGeometry(0.094, 0.003, 0.0045),
      new THREE.MeshBasicMaterial({ color: 0x060708 })
    );
    slotVoid.position.set(0, -0.0185, -0.008);
    this.bodyGroup.add(slotVoid);

    // Optical viewfinder housing hump + recessed viewing window
    const vfHousing = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.024, 0.044), chromeMat);
    vfHousing.position.set(-0.028, -0.013, 0.002);
    this.bodyGroup.add(vfHousing);
    const vfBezel = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.018, 0.006), darkMetalMat);
    vfBezel.position.set(-0.028, -0.013, 0.024);
    this.bodyGroup.add(vfBezel);
    const vfGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.022, 0.013), glassMat);
    vfGlass.position.set(-0.028, -0.013, 0.0275);
    this.bodyGroup.add(vfGlass);

    // Knurled rotating Exposure Compensation Dial (-2..+2 EV) on top-left shoulder
    this.exposureDialPivot.position.set(-0.070, -0.017, 0.002);
    const dialDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.0135, 0.014, 0.011, 20), darkMetalMat);
    const dialCap = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.0122, 20), chromeMat);
    const dialIndex = new THREE.Mesh(
      new THREE.BoxGeometry(0.0024, 0.002, 0.009),
      new THREE.MeshStandardMaterial({ color: 0xc93524, roughness: 0.45 })
    );
    dialIndex.position.set(0, 0.0065, -0.005);
    this.exposureDialPivot.add(dialDrum, dialCap, dialIndex);
    this.bodyGroup.add(this.exposureDialPivot);

    // Brass-accented mechanical Shutter Release Button on right shoulder
    const shutterCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.0115, 0.006, 16), chromeMat);
    shutterCollar.position.set(0.068, -0.019, 0.004);
    this.bodyGroup.add(shutterCollar);
    this.shutterBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.0072, 0.0072, 0.011, 16), brassMat);
    this.shutterBtn.position.set(0.068, -0.014, 0.004);
    this.bodyGroup.add(this.shutterBtn);

    // Rotating front Focus Lens Barrel protruding along -Z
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

    // Physical 3D Instant Print sliding upward out of the ejection slot and developing over 4.0 s
    const cardBackMat = new THREE.MeshStandardMaterial({
      color: 0xf3ede1,
      roughness: 0.9,
      metalness: 0.0,
    });
    const printBacking = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.112, 0.0014), cardBackMat);
    this.printGroup.add(printBacking);

    this.printShaderMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: null },
        uHasMap: { value: 0.0 },
        uDevelop: { value: 0.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform float uHasMap;
        uniform float uDevelop;
        varying vec2 vUv;
        void main() {
          vec3 cream = vec3(0.89, 0.85, 0.76);
          vec3 texCol = uHasMap > 0.5 ? texture2D(uMap, vUv).rgb : cream;
          // Inside the square Polaroid emulsion window (border stays crisp archival cream!)
          float inX = step(0.062, vUv.x) * step(vUv.x, 0.938);
          float inY = step(0.215, vUv.y) * step(vUv.y, 0.938);
          float inPhoto = inX * inY;

          // Chemical instant-film development curve: milky warm emulsion -> ghostly cyan-sepia -> full print
          vec3 milky = vec3(0.76, 0.72, 0.59);
          float luma = dot(texCol, vec3(0.2126, 0.7152, 0.0722));
          vec3 midChem = mix(vec3(0.42, 0.47, 0.41), vec3(luma * 0.94, luma * 0.89, luma * 0.76), 0.65);
          float stage1 = smoothstep(0.0, 0.45, uDevelop);
          float stage2 = smoothstep(0.28, 1.0, uDevelop);
          vec3 developed = mix(mix(milky, midChem, stage1), texCol, stage2);

          vec3 finalCol = mix(texCol, developed, inPhoto);
          gl_FragColor = vec4(finalCol, 1.0);
          #include <colorspace_fragment>
        }
      `,
    });

    const printFace = new THREE.Mesh(new THREE.PlaneGeometry(0.092, 0.112), this.printShaderMat);
    printFace.position.z = 0.00085;
    this.printGroup.add(printFace);

    this.printGroup.position.set(0, -0.045, -0.008);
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
    this.shutterBtn.position.y = -0.014 - this.shutterPress * 0.0038;

    // Physical 3D developing instant print animation:
    //   0.00..0.42 s: slide upward out of ejection slot into clear lower-center view
    //   0.00..4.00 s: chemically develop from warm milky cream to full crisp archival print
    //   4.00..5.20 s: admire hold in-hand
    //   5.20..5.85 s: tuck neatly down-left into Journal
    if (this.printActive) {
      this.printAge += step;
      const ejectT = THREE.MathUtils.smoothstep(this.printAge, 0.0, 0.42);
      const developLin = THREE.MathUtils.clamp(this.printAge / 4.0, 0, 1);
      // Fast initial chemical appearance so silhouette is visible as soon as the print emerges
      const developVal = Math.pow(developLin, 0.72);
      this.printShaderMat.uniforms.uDevelop.value = developVal;

      const tuckT = THREE.MathUtils.smoothstep(this.printAge, 5.2, 5.85);
      const baseY = THREE.MathUtils.lerp(-0.042, 0.072, ejectT);
      const baseZ = THREE.MathUtils.lerp(-0.008, 0.024, ejectT);
      const wobble = Math.sin(this.printAge * 2.4) * 0.0018 * (1 - tuckT);

      this.printGroup.visible = true;
      this.printGroup.position.set(
        THREE.MathUtils.lerp(0.0, -0.14, tuckT) + wobble,
        THREE.MathUtils.lerp(baseY, -0.16, tuckT),
        THREE.MathUtils.lerp(baseZ, -0.02, tuckT)
      );
      this.printGroup.rotation.set(
        THREE.MathUtils.lerp(0.0, -0.10, ejectT) + tuckT * 0.45,
        THREE.MathUtils.lerp(0.0, -0.04, ejectT) - tuckT * 0.35,
        THREE.MathUtils.lerp(0.0, 0.025, ejectT) + tuckT * 0.25
      );

      if (this.printAge >= 5.85) {
        this.printActive = false;
        this.printGroup.visible = false;
      }
    }
  }

  /**
   * Captures a classic square instant-print photograph (cream archival border + warm instant-film
   * color grade + handwritten date/trail caption), ejects the physical 3D print from the camera
   * slot, and develops it over 4.0 seconds before tucking it neatly into the Journal.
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
      ctx.filter = `brightness(${brightnessPct}%) contrast(106%) saturate(108%) sepia(6%)`;
    }
    try {
      ctx.drawImage(sourceCanvas, sx, sy, crop, crop, padX, padY, photoSize, photoSize);
    } catch {
      // Fallback gradient if sourceCanvas cannot be drawn in restricted/headless contexts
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
    ctx.strokeStyle = 'rgba(42, 34, 24, 0.24)';
    ctx.lineWidth = 2;
    ctx.strokeRect(padX + 1, padY + 1, photoSize - 2, photoSize - 2);

    // Handwritten sepia-ink caption & date on the wide lower cream strip
    const dateLabel = now.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const evTag =
      Math.abs(this.exposureEv) > 0.05
        ? ` · ${this.exposureEv > 0 ? '+' : ''}${this.exposureEv.toFixed(1)} EV`
        : '';
    const trimmedCaption = caption.length > 36 ? `${caption.slice(0, 35)}…` : caption;

    ctx.fillStyle = '#33281d';
    ctx.font = 'italic 600 24px "EB Garamond", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(trimmedCaption, w * 0.5, padY + photoSize + 48);

    ctx.fillStyle = '#6c5a45';
    ctx.font = '500 16px "EB Garamond", Georgia, serif';
    ctx.fillText(`${dateLabel}${evTag}`, w * 0.5, padY + photoSize + 84);

    // Bind live CanvasTexture to the physical 3D print mesh and start 4.0 s development!
    this.printTex?.dispose();
    this.printTex = new THREE.CanvasTexture(card);
    this.printTex.colorSpace = THREE.SRGBColorSpace;
    this.printTex.anisotropy = 4;
    this.printTex.needsUpdate = true;
    this.printShaderMat.uniforms.uMap.value = this.printTex;
    this.printShaderMat.uniforms.uHasMap.value = 1.0;
    this.printShaderMat.uniforms.uDevelop.value = 0.0;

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
