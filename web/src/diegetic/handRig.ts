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

/** Creates a soft vertical-gradient alpha CanvasTexture for the additive headlamp scatter cone. */
function createHeadlampConeTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const w = 64;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext?.('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    // v = 0 near emitter apex (top of canvas -> +Y cylinder top), v = 1 far mouth (bottom)
    const v = y / (h - 1);
    const nearFade = THREE.MathUtils.smoothstep(v, 0.0, 0.14);
    const farFade = Math.pow(Math.max(0, 1 - THREE.MathUtils.clamp((v - 0.10) / 0.90, 0, 1)), 2.15);
    const axial = nearFade * farFade;
    for (let x = 0; x < w; x++) {
      // Gentle radial air-dust mist modulation around circumference
      const u = (x / w) * Math.PI * 2;
      const mist = 0.88 + 0.12 * Math.sin(u * 2 + v * 4.5);
      const a = THREE.MathUtils.clamp(Math.round(axial * mist * 255), 0, 255);
      const idx = (y * w + x) * 4;
      img.data[idx] = 255;
      img.data[idx + 1] = 242;
      img.data[idx + 2] = 216;
      img.data[idx + 3] = a;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Camera-attached 3D viewmodel root holding all diegetic physical gear, paper maps,
 * journal, watch, backpack, binoculars, and the player's headlamp spotlight + volumetric scatter cone.
 */
export class HandRig {
  public readonly root = new THREE.Group();
  public readonly pointerHand: PointerHand3D;
  public readonly headlampSpot: THREE.SpotLight;
  public readonly headlampTarget: THREE.Object3D;
  public readonly headlampCone: THREE.Mesh;
  public readonly paperReadFill: THREE.PointLight;

  private readonly headlampConeMat: THREE.MeshBasicMaterial;
  private headlampOn = false;
  private headlampDark = true;
  private lastNightFactor = 0;
  private lastWeatherDim = false;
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

    // Subtle additive translucent volumetric Tyndall light scatter cone visible at twilight/night/fog
    const coneTex = createHeadlampConeTexture();
    const coneGeo = new THREE.CylinderGeometry(0.055, 1.55, 7.8, 28, 1, true);
    this.headlampConeMat = new THREE.MeshBasicMaterial({
      color: 0xffe8be,
      ...(coneTex ? { map: coneTex } : {}),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.headlampCone = new THREE.Mesh(coneGeo, this.headlampConeMat);
    this.headlampCone.name = 'HeadlampVolumetricCone';
    this.headlampCone.rotation.x = Math.PI / 2 - 0.04;
    this.headlampCone.position.set(0, -0.12, -4.67);
    this.headlampCone.renderOrder = 6;
    this.headlampCone.frustumCulled = false;
    this.headlampCone.visible = false;
    this.root.add(this.headlampCone);

    // Gentle side-raking reading light with decay=0 so paper, watch, and skin stay richly shaded
    // and clearly legible across day, golden hour, fog, rain, and night with zero flash blowout!
    this.paperReadFill = new THREE.PointLight(0xfff0d6, 0.14, 1.35, 0);
    this.paperReadFill.position.set(0.18, 0.2, -0.05);
    this.root.add(this.paperReadFill);
  }

  public isHeadlampOn(): boolean {
    return this.headlampOn;
  }

  public setHeadlamp(on: boolean, isDark = true): void {
    this.headlampOn = on;
    this.headlampDark = isDark;
    this.headlampSpot.intensity = on ? 7.2 : 0;
    this.syncHeadlampCone();
  }

  public toggleHeadlamp(isDark = this.headlampDark): boolean {
    this.setHeadlamp(!this.headlampOn, isDark);
    return this.headlampOn;
  }

  private syncHeadlampCone(): void {
    const darkness = Math.max(this.lastNightFactor, this.headlampDark ? 0.82 : 0);
    const showCone =
      this.headlampOn && (this.headlampDark || this.lastNightFactor > 0.16 || this.lastWeatherDim);
    if (!showCone) {
      this.headlampCone.visible = false;
      this.headlampConeMat.opacity = 0;
      return;
    }
    this.headlampCone.visible = true;
    const baseOpacity = THREE.MathUtils.lerp(0.0, 0.088, darkness);
    const mistBoost = this.lastWeatherDim ? 0.032 : 0;
    this.headlampConeMat.opacity = THREE.MathUtils.clamp(baseOpacity + mistBoost, 0, 0.13);
  }

  /** Ensures held paper maps, forecast sheets, Journal, watch, and hands remain legible in all weather & lighting. */
  public updateLighting(isNightFactor: number, weatherCondition: WeatherCondition): void {
    const weatherDim =
      weatherCondition === 'fog' ||
      weatherCondition === 'overcast' ||
      weatherCondition === 'rain' ||
      weatherCondition === 'drizzle';

    this.lastNightFactor = isNightFactor;
    this.lastWeatherDim = weatherDim;
    this.syncHeadlampCone();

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
