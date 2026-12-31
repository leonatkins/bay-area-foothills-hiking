import * as THREE from 'three';
import { buildBinocularGripHands } from './humanArm';

/**
 * Physical 3D 8×42 field binoculars gripped in both sculpted human hands (`B`).
 * Smoothly lifts from chest height directly up against the hiker's eyes,
 * crossfading seamlessly into the dark-rubber figure-8 twin-eyecup optical view
 * with subtle breathing micro-sway and mouse-wheel focus/magnification adjustment.
 */
export class Binoculars3D {
  public readonly group = new THREE.Group();
  private readonly bodyGroup = new THREE.Group();
  private isRaised = false;
  private raiseAnim = 0; // 0 = lowered, 1 = pressed firmly against eyes
  private targetFov = 18;

  constructor() {
    this.group.name = 'Binoculars3D';
    this.group.visible = false;
    this.group.add(this.bodyGroup);

    const rubberMat = new THREE.MeshStandardMaterial({
      color: 0x1e221f,
      roughness: 0.86,
      metalness: 0.06,
    });
    const darkTrimMat = new THREE.MeshStandardMaterial({
      color: 0x0f1210,
      roughness: 0.92,
      metalness: 0.04,
    });
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0x5c6266,
      roughness: 0.34,
      metalness: 0.85,
    });
    const lensMat = new THREE.MeshPhysicalMaterial({
      color: 0x16322b,
      emissive: 0x081a15,
      emissiveIntensity: 0.35,
      roughness: 0.08,
      metalness: 0.2,
      clearcoat: 1.0,
      reflectivity: 0.9,
    });

    // Twin 8x42 roof-prism rubber-armored barrels spaced at natural interpupillary width (~64 mm)
    for (const side of [-1, 1] as const) {
      const bx = side * 0.034;

      // Objective front barrel section
      const frontBarrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.025, 0.027, 0.092, 24),
        rubberMat
      );
      frontBarrel.rotation.x = Math.PI / 2;
      frontBarrel.position.set(bx, 0, -0.048);
      this.bodyGroup.add(frontBarrel);

      // Subtle tactile armor grip ridge ring
      const ridge = new THREE.Mesh(
        new THREE.TorusGeometry(0.0265, 0.0022, 8, 24),
        darkTrimMat
      );
      ridge.position.set(bx, 0, -0.032);
      this.bodyGroup.add(ridge);

      // Objective beveled rim ring facing forward (-Z)
      const frontRim = new THREE.Mesh(
        new THREE.TorusGeometry(0.025, 0.003, 10, 24),
        darkTrimMat
      );
      frontRim.position.set(bx, 0, -0.094);
      this.bodyGroup.add(frontRim);

      // Tapered ocular neck
      const neck = new THREE.Mesh(
        new THREE.CylinderGeometry(0.019, 0.024, 0.036, 22),
        metalMat
      );
      neck.rotation.x = Math.PI / 2;
      neck.position.set(bx, 0, 0.012);
      this.bodyGroup.add(neck);

      // Twist-up soft rubber eyecup facing the hiker's eyes (+Z)
      const eyecup = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.0195, 0.022, 24, 1, true),
        darkTrimMat
      );
      eyecup.rotation.x = Math.PI / 2;
      eyecup.position.set(bx, 0, 0.038);
      this.bodyGroup.add(eyecup);

      const eyecupRim = new THREE.Mesh(
        new THREE.TorusGeometry(0.0215, 0.0032, 10, 24),
        darkTrimMat
      );
      eyecupRim.position.set(bx, 0, 0.049);
      this.bodyGroup.add(eyecupRim);

      // Emerald multi-coated anti-reflective ocular lens recessed inside eyecup
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.018, 24), lensMat);
      lens.position.set(bx, 0, 0.034);
      this.bodyGroup.add(lens);

      // Strap lug eyelet on outer barrel shoulder
      const lug = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.008, 0.012), metalMat);
      lug.position.set(side * 0.056, 0.006, 0.0);
      this.bodyGroup.add(lug);
    }

    // Center articulated hinge bridge & knurled focus wheel
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.018, 0.055), rubberMat);
    bridge.position.set(0, 0.002, -0.025);
    this.bodyGroup.add(bridge);

    const hingeShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.095, 16), metalMat);
    hingeShaft.rotation.x = Math.PI / 2;
    hingeShaft.position.set(0, 0.002, -0.032);
    this.bodyGroup.add(hingeShaft);

    const focusWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.02, 20), darkTrimMat);
    focusWheel.rotation.x = Math.PI / 2;
    focusWheel.position.set(0, 0.011, 0.0);
    this.bodyGroup.add(focusWheel);

    // Sculpted left & right human hands gripping the twin barrels
    const gripHands = buildBinocularGripHands();
    this.bodyGroup.add(gripHands);

    this.group.position.set(0, -0.34, -0.26);
  }

  public setRaised(raised: boolean): void {
    this.isRaised = raised;
    if (raised) this.group.visible = true;
    else this.targetFov = 18;
  }

  public adjustZoom(deltaY: number): void {
    const step = deltaY > 0 ? 1.5 : -1.5;
    this.targetFov = THREE.MathUtils.clamp(this.targetFov + step, 13, 26);
  }

  public getTargetFov(): number {
    return this.targetFov;
  }

  public getRaiseAnim(): number {
    return this.raiseAnim;
  }

  /** Smooth 0..1 optical FOV magnification ramp synchronized with raising barrels to eyes. */
  public getZoomBlend(): number {
    return THREE.MathUtils.smoothstep(this.raiseAnim, 0.35, 0.96);
  }

  /** Smooth 0..1 opacity for the twin-eyecup optical rubber mask once barrels reach the eyes. */
  public getMaskOpacity(): number {
    return THREE.MathUtils.smoothstep(this.raiseAnim, 0.72, 0.96);
  }

  public update(dt: number): void {
    const target = this.isRaised ? 1 : 0;
    const speed = this.isRaised ? 3.2 : 4.2; // Natural physical ~0.32s raise to eyes
    this.raiseAnim = THREE.MathUtils.clamp(
      this.raiseAnim + (target - this.raiseAnim) * Math.min(1, dt * speed * 2.4),
      0,
      1
    );
    if (Math.abs(target - this.raiseAnim) < 0.005) this.raiseAnim = target;

    if (!this.isRaised && this.raiseAnim <= 0.001) {
      this.group.visible = false;
      this.bodyGroup.visible = false;
      return;
    }

    this.group.visible = true;
    const s = this.raiseAnim * this.raiseAnim * (3 - 2 * this.raiseAnim);
    this.group.position.set(
      0,
      THREE.MathUtils.lerp(-0.36, -0.008, s),
      THREE.MathUtils.lerp(-0.36, -0.18, s)
    );
    this.group.rotation.set(
      THREE.MathUtils.lerp(0.38, 0.0, s),
      0,
      0
    );

    // Hide solid barrel mesh cleanly right as the hiker's eyes press into the rubber eyecups
    this.bodyGroup.visible = this.raiseAnim < 0.78;
  }
}
