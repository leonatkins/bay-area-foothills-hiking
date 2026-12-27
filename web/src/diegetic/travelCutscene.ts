import * as THREE from 'three';
import { ResolvedLandmark, TrailDefinition } from '../types';
import { TrailTerrain } from '../world/terrain';

export interface CutsceneCameraPose {
  position: THREE.Vector3;
  yaw: number;
  pitch: number;
}

export interface SameTrailTravelSpec {
  kind: 'same-trail';
  terrain: TrailTerrain;
  startLabel: string;
  startX: number;
  startZ: number;
  startYaw: number;
  destLandmark: ResolvedLandmark;
}

export interface CrossTrailTravelSpec {
  kind: 'cross-trail';
  startTrail: TrailDefinition;
  endTrail: TrailDefinition;
  startPos: THREE.Vector3;
  startYaw: number;
}

export type TravelCutsceneSpec = SameTrailTravelSpec | CrossTrailTravelSpec;

function haversineMiles(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 3958.8;
  const dLat = THREE.MathUtils.degToRad(lat2 - lat1);
  const dLon = THREE.MathUtils.degToRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(THREE.MathUtils.degToRad(lat1)) *
      Math.cos(THREE.MathUtils.degToRad(lat2)) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function geoBearingRad(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLon = THREE.MathUtils.degToRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(THREE.MathUtils.degToRad(lat2));
  const x =
    Math.cos(THREE.MathUtils.degToRad(lat1)) * Math.sin(THREE.MathUtils.degToRad(lat2)) -
    Math.sin(THREE.MathUtils.degToRad(lat1)) *
      Math.cos(THREE.MathUtils.degToRad(lat2)) *
      Math.cos(dLon);
  return Math.atan2(y, x); // 0 = N, PI/2 = E
}

function compassLabel(rad: number): string {
  const deg = (((rad * 180) / Math.PI) % 360 + 360) % 360;
  const dirs = ['North', 'Northeast', 'East', 'Southeast', 'South', 'Southwest', 'West', 'Northwest'];
  return dirs[Math.round(deg / 45) % 8];
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Personalized Start -> End Fast Travel Cutscene:
 * - Same-trail travel: physically lifts and glides the camera along the real 3D trail spline
 *   from the hiker's exact starting spot to the chosen Landmark over the hills & trees!
 * - Cross-trail travel: turns & climbs toward the true real-world Bay Area compass bearing
 *   from start preserve to destination preserve, transitions through foothill haze, and descends
 *   cleanly onto the new Trailhead!
 */
export class TravelCutscene {
  private readonly veilEl: HTMLElement;
  private readonly routeEl: HTMLElement;
  private readonly captionEl: HTMLElement;

  private active = false;
  private elapsed = 0;
  private duration = 2.4;
  private swapped = false;
  private spec: TravelCutsceneSpec | null = null;
  private onSwap: (() => void) | null = null;
  private onComplete: (() => void) | null = null;

  // Same-trail cached spline endpoints
  private startT = 0;
  private deltaT = 0;
  private endYaw = 0;
  private endPitch = 0;

  // Cross-trail cached flight direction
  private flightYaw = 0;
  private arrivalPos = new THREE.Vector3();

  constructor() {
    this.veilEl = document.getElementById('cutscene-veil')!;
    this.routeEl = document.getElementById('cutscene-route')!;
    this.captionEl = document.getElementById('cutscene-caption')!;
  }

  public isActive(): boolean {
    return this.active;
  }

  public start(
    spec: TravelCutsceneSpec,
    onMidpointSwap: () => void,
    onComplete: () => void
  ): void {
    this.active = true;
    this.elapsed = 0;
    this.swapped = false;
    this.spec = spec;
    this.onSwap = onMidpointSwap;
    this.onComplete = onComplete;

    if (spec.kind === 'same-trail') {
      const q = spec.terrain.queryTrail(spec.startX, spec.startZ);
      this.startT = q.t;
      const endT = spec.destLandmark.def.t;
      let dt = endT - this.startT;
      if (spec.terrain.trail.isLoop) {
        if (dt > 0.5) dt -= 1;
        if (dt < -0.5) dt += 1;
      }
      this.deltaT = dt;

      // Compute final resting look yaw/pitch matching teleportToLandmark
      const lm = spec.destLandmark;
      const dx = lm.propPos.x - lm.teleportPos.x;
      const dz = lm.propPos.z - lm.teleportPos.z;
      const dist = Math.hypot(dx, dz);
      const lookProp = ['dish', 'mission-pole', 'barn', 'lake', 'radio-tower', 'giant-redwood', 'mine-ruins', 'rock-cairn', 'summit-marker'].includes(lm.def.kind);
      if (lookProp && dist > 2.2) {
        this.endYaw = Math.atan2(-(dx / dist), -(dz / dist));
        this.endPitch = lm.def.kind === 'dish' ? 0.28 : lm.def.kind === 'mission-pole' ? 0.08 : -0.02;
      } else {
        this.endYaw = Math.atan2(-lm.tangent.x, -lm.tangent.z);
        this.endPitch = -0.04;
      }

      const miSpan = Math.abs(dt) * spec.terrain.trail.distanceMiles;
      this.duration = Math.max(1.85, Math.min(2.9, 1.7 + miSpan * 0.45));
      this.routeEl.textContent = `${spec.startLabel}  →  ${lm.def.name}  (${miSpan.toFixed(1)} mi)`;
      this.captionEl.textContent = lm.def.name;
    } else {
      const mi = haversineMiles(
        spec.startTrail.lat,
        spec.startTrail.lon,
        spec.endTrail.lat,
        spec.endTrail.lon
      );
      const bearing = geoBearingRad(
        spec.startTrail.lat,
        spec.startTrail.lon,
        spec.endTrail.lat,
        spec.endTrail.lon
      );
      // World forward (-sin(yaw), -cos(yaw)) matches bearing (sin(b), -cos(b)) when yaw = -bearing!
      this.flightYaw = -bearing;
      this.duration = 2.45;
      this.routeEl.textContent = `${spec.startTrail.city}  →  ${spec.endTrail.city}  •  ${mi.toFixed(1)} mi ${compassLabel(bearing)}`;
      this.captionEl.textContent = spec.endTrail.name;
    }

    this.veilEl.classList.remove('hidden');
    this.veilEl.style.opacity = '0';
  }

  public setCrossTrailArrival(pos: THREE.Vector3, yaw: number): void {
    this.arrivalPos.copy(pos);
    this.endYaw = yaw;
  }

  /** Returns personalized 3D camera pose during cutscene, or null when inactive */
  public update(dt: number): CutsceneCameraPose | null {
    if (!this.active || !this.spec) return null;
    this.elapsed += dt;
    const u = Math.min(1, this.elapsed / this.duration);

    if (this.spec.kind === 'same-trail') {
      // Smooth cubic S-curve along the actual trail spline!
      const s = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      let curT = this.startT + this.deltaT * s;
      if (this.spec.terrain.trail.isLoop) {
        curT = ((curT % 1) + 1) % 1;
      } else {
        curT = Math.max(0, Math.min(0.999, curT));
      }

      const pt = this.spec.terrain.curve.getPointAt(curT);
      const tan = this.spec.terrain.curve.getTangentAt(curT);
      const tLen = Math.hypot(tan.x, tan.z) || 1;
      const travelSign = this.deltaT >= 0 ? 1 : -1;
      const splineYaw = Math.atan2(-(tan.x / tLen) * travelSign, -(tan.z / tLen) * travelSign);

      // Gentle aerial ridge-skim arc peaking at +16m above terrain mid-flight and descending smoothly to eye height
      const liftArc = Math.sin(u * Math.PI);
      const groundY = this.spec.terrain.getHeight(pt.x, pt.z);
      const camY = groundY + 1.72 + liftArc * liftArc * 17.0;

      // Subtle translucent caption haze at mid-glide (keeps the real hills & trees visible underneath!)
      this.veilEl.style.opacity = (liftArc * 0.42).toFixed(3);

      // Blend yaw from start -> spline forward -> final landmark facing
      let yaw: number;
      if (u < 0.22) {
        yaw = lerpAngle(this.spec.startYaw, splineYaw, u / 0.22);
      } else if (u > 0.75) {
        yaw = lerpAngle(splineYaw, this.endYaw, (u - 0.75) / 0.25);
      } else {
        yaw = splineYaw;
      }

      const pitch = THREE.MathUtils.lerp(-0.18 * liftArc, this.endPitch, u > 0.7 ? (u - 0.7) / 0.3 : 0);

      if (u >= 0.96 && !this.swapped) {
        this.swapped = true;
        this.onSwap?.();
      }

      if (u >= 1) {
        this.finish();
        return null;
      }

      return {
        position: new THREE.Vector3(pt.x, camY, pt.z),
        yaw,
        pitch,
      };
    }

    // Cross-Trail Regional Flight: lift toward real geographic Bay Area compass bearing -> swap preserve -> descend!
    const half = 0.5;
    if (u < half) {
      const f = u / half;
      const easeIn = f * f;
      this.veilEl.style.opacity = Math.min(1, f * f * 1.15).toFixed(3);
      const dirX = -Math.sin(this.flightYaw);
      const dirZ = -Math.cos(this.flightYaw);
      const pos = this.spec.startPos
        .clone()
        .add(new THREE.Vector3(dirX * easeIn * 45, 1.72 + easeIn * 28, dirZ * easeIn * 45));
      const yaw = lerpAngle(this.spec.startYaw, this.flightYaw, Math.min(1, f * 1.3));
      const pitch = easeIn * 0.24;
      return { position: pos, yaw, pitch };
    }

    if (!this.swapped) {
      this.swapped = true;
      this.onSwap?.();
    }

    const f2 = (u - half) / (1 - half);
    const easeOut = 1 - Math.pow(1 - f2, 3);
    this.veilEl.style.opacity = Math.max(0, 1 - easeOut * 1.1).toFixed(3);

    const dirX = -Math.sin(this.flightYaw);
    const dirZ = -Math.cos(this.flightYaw);
    const pos = this.arrivalPos
      .clone()
      .add(new THREE.Vector3(-dirX * (1 - easeOut) * 32, 1.72 + (1 - easeOut) * 20, -dirZ * (1 - easeOut) * 32));
    const yaw = lerpAngle(this.flightYaw, this.endYaw, easeOut);
    const pitch = (1 - easeOut) * -0.22;

    if (u >= 1) {
      this.finish();
      return null;
    }

    return { position: pos, yaw, pitch };
  }

  private finish(): void {
    this.active = false;
    this.veilEl.classList.add('hidden');
    this.veilEl.style.opacity = '0';
    const done = this.onComplete;
    this.spec = null;
    this.onSwap = null;
    this.onComplete = null;
    done?.();
  }
}
