import * as THREE from 'three';
import { WeatherCondition } from '../types';
import { buildPointingRightArm } from './humanArm';

/**
 * Anatomically sculpted right pointing hand + full continuous forearm/upper-arm extending
 * seamlessly off the bottom-right edge (continuous C2-lofted palm/wrist/forearm/elbow/upper-arm,
 * smoothly seated fingers, dorsal extensor tendons, curved fingernails, rolled olive-canvas cuff).
 * Local origin (0, 0, 0) stays pinned at the pad of the pointing index fingertip at all tilt angles.
 */
export class PointerHand3D {
  public readonly group = new THREE.Group();
  private readonly targetPos = new THREE.Vector3(0.15, -0.18, -0.45);

  constructor() {
    this.group.name = 'PointerHand3D';
    const sculpted = buildPointingRightArm();
    this.group.add(sculpted);
    this.group.visible = false;
  }

  public setTargetLocal(pos: THREE.Vector3, visible = true): void {
    this.targetPos.copy(pos);
    this.group.visible = visible;
  }

  public hide(): void {
    this.group.visible = false;
  }

  public update(dt: number): void {
    if (!this.group.visible) return;
    const t = 1 - Math.exp(-18 * Math.min(Math.max(dt, 0), 0.05));
    this.group.position.lerp(this.targetPos, t);
    const dx = this.group.position.x - 0.15;
    const dy = this.group.position.y - (-0.18);
    // Smooth right-shoulder-anchored tilt pivoting around the index fingertip at local (0, 0, 0):
    // reaching extreme top-left angles the forearm toward the right shoulder (+X, -Y) while keeping
    // the upper-arm sleeve ahead of the near-clip plane and exiting cleanly off bottom-right.
    const targetRotZ = THREE.MathUtils.clamp(-dx * 0.42 - dy * 0.16, -0.34, 0.36);
    const targetRotX = THREE.MathUtils.clamp(dy * 0.34, -0.20, 0.28);
    const targetRotY = THREE.MathUtils.clamp(-dx * 0.22, -0.18, 0.22);
    this.group.rotation.x += (targetRotX - this.group.rotation.x) * t;
    this.group.rotation.y += (targetRotY - this.group.rotation.y) * t;
    this.group.rotation.z += (targetRotZ - this.group.rotation.z) * t;
  }
}

/**
 * Camera-attached 3D viewmodel root holding all diegetic physical gear, paper maps,
 * journal, watch, backpack, binoculars, and the player's headlamp spotlight.
 */
export class HandRig {
  public readonly root = new THREE.Group();
  public readonly pointerHand: PointerHand3D;
  public readonly headlampSpot: THREE.SpotLight;
  public readonly headlampTarget: THREE.Object3D;
  public readonly paperReadFill: THREE.PointLight;

  private headlampOn = false;
  private readonly warmTint = new THREE.Color(0xfff0d6);
  private readonly moonTint = new THREE.Color(0xc2d5ec);
  private readonly overcastTint = new THREE.Color(0xf2efe6);

  constructor(camera: THREE.PerspectiveCamera) {
    this.root.name = 'DiegeticHandRig';
    camera.add(this.root);

    this.pointerHand = new PointerHand3D();
    this.root.add(this.pointerHand.group);

    // Position headlamp beam forward past all held gear (z <= -0.52) so it lights the Trail ahead
    // without casting a blinding inverse-square flash onto maps, forecast sheets, watch, or hands!
    this.headlampSpot = new THREE.SpotLight(0xfff0d4, 0, 62, Math.PI * 0.27, 0.58, 1.35);
    this.headlampSpot.position.set(0, 0.06, -0.62);
    this.headlampSpot.castShadow = false;
    this.headlampTarget = new THREE.Object3D();
    this.headlampTarget.position.set(0, -0.28, -9.0);
    this.root.add(this.headlampSpot);
    this.root.add(this.headlampTarget);
    this.headlampSpot.target = this.headlampTarget;

    // Gentle side-raking reading light with decay=0 so paper, watch, and skin stay richly shaded
    // and clearly legible across day, golden hour, fog, rain, and night with zero flash blowout!
    this.paperReadFill = new THREE.PointLight(0xfff0d6, 0.14, 1.35, 0);
    this.paperReadFill.position.set(0.18, 0.2, -0.05);
    this.root.add(this.paperReadFill);
  }

  public isHeadlampOn(): boolean {
    return this.headlampOn;
  }

  public setHeadlamp(on: boolean): void {
    this.headlampOn = on;
    this.headlampSpot.intensity = on ? 7.2 : 0;
  }

  public toggleHeadlamp(): boolean {
    this.setHeadlamp(!this.headlampOn);
    return this.headlampOn;
  }

  /** Ensures held paper maps, forecast sheets, Journal, watch, and hands remain legible in all weather & lighting. */
  public updateLighting(isNightFactor: number, weatherCondition: WeatherCondition): void {
    const weatherDim =
      weatherCondition === 'fog' ||
      weatherCondition === 'overcast' ||
      weatherCondition === 'rain' ||
      weatherCondition === 'drizzle';

    if (this.headlampOn) {
      this.paperReadFill.color.copy(this.warmTint);
      this.paperReadFill.intensity = THREE.MathUtils.lerp(0.18, 1.65, isNightFactor);
    } else {
      const dayLevel = weatherDim ? 0.35 : 0.1;
      this.paperReadFill.color
        .copy(weatherDim ? this.overcastTint : this.warmTint)
        .lerp(this.moonTint, isNightFactor);
      this.paperReadFill.intensity = THREE.MathUtils.lerp(dayLevel, 0.62, isNightFactor);
    }
  }

  public update(dt: number, elapsed: number, isWalking: boolean): void {
    this.pointerHand.update(dt);
    const amp = isWalking ? 0.0055 : 0.0014;
    const freq = isWalking ? 7.2 : 1.4;
    this.root.position.y = Math.sin(elapsed * freq) * amp;
    this.root.position.x = Math.cos(elapsed * freq * 0.5) * amp * 0.5;
  }
}
