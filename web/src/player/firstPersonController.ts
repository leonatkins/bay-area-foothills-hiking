import * as THREE from 'three';
import { PlayerSnapshot, ResolvedLandmark, SurfaceKind } from '../types';
import { TrailTerrain } from '../world/terrain';
import { CollisionWorld } from '../world/colliders';

export interface ControllerCallbacks {
  onPointerLockChange?: (locked: boolean) => void;
  onFootstep?: (surface: SurfaceKind, isJogging: boolean, wet?: boolean) => void;
  onWalkStep?: (deltaMeters: number, deltaMilesDisplay: number, elevationFt: number, dt: number) => void;
  onUphillExertion?: (intensity: number) => void;
}

// Tobler’s hiking function, normalized to preserve our chosen flat-ground speeds.
// Footing factors are gameplay estimates. Uphill and steep downhill slow the stride.
export const MAX_CLIMB_GRADE = 0.72;
export const MAX_STEP_OVER_M = 0.48;

export function hikingPace(base: number, grade: number, surface: SurfaceKind, wet: boolean): number {
  const slope = Math.exp(-3.5 * (Math.abs(grade + 0.05) - 0.05));
  const loose = surface === 'gravel' || surface === 'grass' || surface === 'redwood-duff';
  const grip = (loose ? 0.9 : 1) * (wet ? (surface === 'paved' ? 0.95 : 0.8) : 1);
  return base * slope * grip;
}

export class FirstPersonController {
  public readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private terrain: TrailTerrain | null = null;
  private colliders: CollisionWorld | null = null;
  private dynamicCollider:
    | ((x: number, z: number, r: number) => { x: number; z: number; collided: boolean })
    | null = null;
  private callbacks: ControllerCallbacks;

  private pos = new THREE.Vector3(0, 2, 0);
  private yaw = 0;
  private pitch = 0;

  private readonly standingEyeHeight = 1.72;
  private readonly seatedEyeHeight = 1.16;
  private currentEyeHeight = 1.72;
  private readonly walkSpeed = 1.5;
  private readonly jogSpeed = 3.2;

  private keys = new Set<string>();
  private isPointerLocked = false;
  private isDragging = false;
  private lastMouseX = 0;
  private lastMouseY = 0;

  private moveEnabled = true;
  private lookEnabled = true;
  private isSeated = false;
  private isMovingNow = false;

  private baseFov = 66;
  private targetFov = 66;
  private mouseSensitivity = 1.0;
  private invertY = false;

  private bobPhase = 0;
  private stepOverLift = 0;
  private lastStepHalfCycle = 0;
  private distanceWalkedMeters = 0;
  private uphillExertionTimer = 0;

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    callbacks: ControllerCallbacks = {}
  ) {
    this.camera = camera;
    this.camera.rotation.order = 'YXZ';
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    this.domElement = domElement;
    this.callbacks = callbacks;
    this.bindEvents();
  }

  public setTerrain(terrain: TrailTerrain, colliders: CollisionWorld): void {
    this.terrain = terrain;
    this.colliders = colliders;
    this.distanceWalkedMeters = 0;
    this.uphillExertionTimer = 0;
  }

  public setDynamicCollider(
    fn: ((x: number, z: number, r: number) => { x: number; z: number; collided: boolean }) | null
  ): void {
    this.dynamicCollider = fn;
  }

  public setSensitivity(sens: number, invertY: boolean): void {
    this.mouseSensitivity = sens;
    this.invertY = invertY;
  }

  public setControlMode(moveEnabled: boolean, lookEnabled: boolean): void {
    this.moveEnabled = moveEnabled;
    this.lookEnabled = lookEnabled;
    if (!moveEnabled) {
      this.keys.clear();
    }
    if (!lookEnabled) {
      this.isDragging = false;
      this.exitPointerLock();
    }
  }

  public setZoomFov(fovDeg: number): void {
    this.targetFov = fovDeg;
  }

  public resetZoom(): void {
    this.targetFov = this.baseFov;
  }

  public isWalking(): boolean {
    return this.isMovingNow;
  }

  public isPointerLockActive(): boolean {
    return this.isPointerLocked;
  }

  public requestPointerLock(): void {
    if (!this.lookEnabled) return;
    if (document.pointerLockElement !== this.domElement && this.domElement.requestPointerLock) {
      try {
        const res = this.domElement.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        // Fallback to drag-look seamlessly
      }
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement === this.domElement && document.exitPointerLock) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore
      }
    }
  }

  public sitOnBench(seatPos: THREE.Vector3, lookDirX: number, lookDirZ: number): void {
    this.isSeated = true;
    this.uphillExertionTimer = 0;
    this.pos.set(seatPos.x, seatPos.y, seatPos.z);
    this.yaw = Math.atan2(-lookDirX, -lookDirZ);
    this.pitch = -0.02;
    this.moveEnabled = false;
    this.lookEnabled = true;
  }

  public standUpFromBench(): void {
    if (!this.isSeated) return;
    this.isSeated = false;
    // Step 1.3m forward off the bench seat and resolve clear of bench & dynamic colliders
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    let sx = this.pos.x + fx * 1.3;
    let sz = this.pos.z + fz * 1.3;
    if (this.colliders) {
      const res = this.colliders.resolvePosition(sx, sz, 0.45);
      sx = res.x;
      sz = res.z;
    }
    if (this.dynamicCollider) {
      const res = this.dynamicCollider(sx, sz, 0.45);
      sx = res.x;
      sz = res.z;
    }
    this.pos.x = sx;
    this.pos.z = sz;
    if (this.terrain) {
      this.pos.y = this.terrain.getHeight(this.pos.x, this.pos.z);
    }
    this.moveEnabled = true;
    this.lookEnabled = true;
  }

  public teleportToPoint(
    x: number,
    z: number,
    lookDirX: number,
    lookDirZ: number,
    pitchRad = -0.03
  ): void {
    if (!this.terrain) return;
    this.isSeated = false;
    this.uphillExertionTimer = 0;
    this.currentEyeHeight = this.standingEyeHeight;
    const groundY = this.terrain.getHeight(x, z);
    this.pos.set(x, groundY, z);
    this.yaw = Math.atan2(-lookDirX, -lookDirZ);
    this.pitch = THREE.MathUtils.clamp(pitchRad, -1.35, 1.35);
    this.syncCamera(0, 0);
  }

  public teleportToLandmark(lm: ResolvedLandmark): void {
    const tx = lm.teleportPos.x;
    const tz = lm.teleportPos.z;
    const dx = lm.propPos.x - tx;
    const dz = lm.propPos.z - tz;
    const propDist = Math.hypot(dx, dz);

    const lookAtPropKinds = new Set([
      'dish',
      'mission-pole',
      'barn',
      'lake',
      'radio-tower',
      'giant-redwood',
      'mine-ruins',
      'rock-cairn',
      'summit-marker',
    ]);

    if (lookAtPropKinds.has(lm.def.kind) && propDist > 2.2) {
      const pitch =
        lm.def.kind === 'dish'
          ? 0.28
          : lm.def.kind === 'radio-tower' || lm.def.kind === 'giant-redwood'
          ? 0.16
          : lm.def.kind === 'mission-pole'
          ? 0.08
          : -0.05;
      this.teleportToPoint(tx, tz, dx / propDist, dz / propDist, pitch);
    } else {
      this.teleportToPoint(tx, tz, lm.tangent.x, lm.tangent.z, -0.04);
    }
  }

  public update(dt: number, cutsceneOverride?: { position: THREE.Vector3; yaw: number; pitch: number } | null, wet = false): void {
    if (!this.terrain) return;
    const clampedDt = Math.min(dt, 0.05);

    if (cutsceneOverride) {
      this.camera.position.copy(cutsceneOverride.position);
      this.camera.rotation.y = cutsceneOverride.yaw;
      this.camera.rotation.x = THREE.MathUtils.clamp(cutsceneOverride.pitch, -1.35, 1.35);
      return;
    }

    // Smooth optical FOV zoom for Binoculars
    if (Math.abs(this.camera.fov - this.targetFov) > 0.05) {
      this.camera.fov += (this.targetFov - this.camera.fov) * Math.min(1, clampedDt * 12);
      this.camera.updateProjectionMatrix();
    }

    // Smooth eye height between standing & seated on bench
    const targetEye = this.isSeated ? this.seatedEyeHeight : this.standingEyeHeight;
    this.currentEyeHeight += (targetEye - this.currentEyeHeight) * Math.min(1, clampedDt * 8);

    let moving = false;
    let speedFactor = 0;
    let isJogging = false;
    let activeSlope = 0;

    if (this.moveEnabled && !this.isSeated) {
      const turnSpeed = 1.85;
      if (this.keys.has('KeyQ')) this.yaw += turnSpeed * clampedDt;

      let moveForward = 0;
      let moveRight = 0;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveForward += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveForward -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveRight += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveRight -= 1;

      if (moveForward !== 0 || moveRight !== 0) {
        const len = Math.hypot(moveForward, moveRight);
        moveForward /= len;
        moveRight /= len;

        isJogging = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
        const baseSpeed = isJogging ? this.jogSpeed : this.walkSpeed;

        const fwdX = -Math.sin(this.yaw);
        const fwdZ = -Math.cos(this.yaw);
        const rightX = Math.cos(this.yaw);
        const rightZ = -Math.sin(this.yaw);

        const dirX = fwdX * moveForward + rightX * moveRight;
        const dirZ = fwdZ * moveForward + rightZ * moveRight;

        const currY = this.terrain.getHeight(this.pos.x, this.pos.z);
        const nearY = this.terrain.getHeight(this.pos.x + dirX * 0.55, this.pos.z + dirZ * 0.55);
        const farY = this.terrain.getHeight(this.pos.x + dirX * 1.25, this.pos.z + dirZ * 1.25);
        let moveDirX = dirX;
        let moveDirZ = dirZ;
        let slope = (farY - currY) / 1.25;
        let stepScale = 1;

        const riseNear = nearY - currY;
        const isStepOver =
          riseNear > 0.08 && riseNear <= MAX_STEP_OVER_M && (farY - nearY) / 0.7 < MAX_CLIMB_GRADE;
        if (isStepOver) {
          this.stepOverLift = Math.max(this.stepOverLift, 0.06);
          slope = Math.min(slope, 0.25);
        } else {
          const gx =
            (this.terrain.getHeight(this.pos.x + 0.6, this.pos.z) -
              this.terrain.getHeight(this.pos.x - 0.6, this.pos.z)) /
            1.2;
          const gz =
            (this.terrain.getHeight(this.pos.x, this.pos.z + 0.6) -
              this.terrain.getHeight(this.pos.x, this.pos.z - 0.6)) /
            1.2;
          const upGrade = gx * dirX + gz * dirZ;
          if (upGrade > MAX_CLIMB_GRADE) {
            const gLen = Math.hypot(gx, gz);
            if (gLen > 0.001) {
              const tx = -gz / gLen;
              const tz = gx / gLen;
              const proj = dirX * tx + dirZ * tz;
              const sDirX = tx * Math.sign(proj || 1);
              const sDirZ = tz * Math.sign(proj || 1);
              const sAheadY = this.terrain.getHeight(
                this.pos.x + sDirX * 1.2,
                this.pos.z + sDirZ * 1.2
              );
              const sGrade = (sAheadY - currY) / 1.2;
              if (Math.abs(proj) > 0.08 && sGrade <= MAX_CLIMB_GRADE) {
                moveDirX = sDirX;
                moveDirZ = sDirZ;
                slope = sGrade;
                stepScale = 0.65 * Math.abs(proj);
              } else {
                stepScale = 0;
              }
            } else {
              stepScale = 0;
            }
          }
        }

        const surface = this.terrain.getSurfaceAt(this.pos.x, this.pos.z);
        const speed = hikingPace(baseSpeed, slope, surface, wet) * stepScale;
        const step = speed * clampedDt;
        let nextX = THREE.MathUtils.clamp(
          this.pos.x + moveDirX * step,
          -(this.terrain.worldHalfSize - 12),
          this.terrain.worldHalfSize - 12
        );
        let nextZ = THREE.MathUtils.clamp(
          this.pos.z + moveDirZ * step,
          -(this.terrain.worldHalfSize - 12),
          this.terrain.worldHalfSize - 12
        );

        // Smooth physical collision sliding against tree trunks, boulders, buildings, fences, bulletins & wildlife!
        if (this.colliders) {
          const resolved = this.colliders.resolvePosition(nextX, nextZ, 0.45);
          nextX = resolved.x;
          nextZ = resolved.z;
        }
        if (this.dynamicCollider) {
          const resolved = this.dynamicCollider(nextX, nextZ, 0.45);
          nextX = resolved.x;
          nextZ = resolved.z;
        }

        if (!this.terrain.isInsideWater(nextX, nextZ, -2.5)) {
          const moved = Math.hypot(nextX - this.pos.x, nextZ - this.pos.z);
          this.pos.x = nextX;
          this.pos.z = nextZ;
          this.distanceWalkedMeters += moved;
          moving = moved > 0.001;
          speedFactor = Math.sqrt(speed / this.walkSpeed);

          if (moving) {
            activeSlope = slope;
            const milesDelta = this.terrain.metersToDisplayMiles(moved);
            const elev = this.terrain.heightToElevationFt(this.terrain.getHeight(nextX, nextZ));
            this.callbacks.onWalkStep?.(moved, milesDelta, elev, clampedDt);
          }
        }
      }
    }

    // Subtle diegetic uphill breath cue after sustained climbing (zero HUD / stamina bar)
    if (moving && activeSlope > 0.085) {
      this.uphillExertionTimer += clampedDt * (isJogging ? 1.5 : 1.0);
      if (this.uphillExertionTimer >= 2.6) {
        const intensity = THREE.MathUtils.clamp(
          (activeSlope - 0.085) * 3.2 + (isJogging ? 0.35 : 0.15),
          0.2,
          1.0
        );
        this.callbacks.onUphillExertion?.(intensity);
        this.uphillExertionTimer = 0;
      }
    } else {
      this.uphillExertionTimer = Math.max(0, this.uphillExertionTimer - clampedDt * 1.2);
    }

    this.stepOverLift *= Math.exp(-8 * clampedDt);
    this.isMovingNow = moving;
    if (!this.isSeated) this.pos.y = this.terrain.getHeight(this.pos.x, this.pos.z);

    // Stride head-bob + synced surface-aware footsteps
    if (this.isMovingNow) {
      this.bobPhase += clampedDt * (6.3 * speedFactor);
      const halfCycle = Math.floor(this.bobPhase / Math.PI);
      if (halfCycle !== this.lastStepHalfCycle) {
        this.lastStepHalfCycle = halfCycle;
        const surface = this.terrain.getSurfaceAt(this.pos.x, this.pos.z);
        this.callbacks.onFootstep?.(surface, isJogging, wet);
      }
    } else {
      this.bobPhase = Math.round(this.bobPhase / Math.PI) * Math.PI;
      this.lastStepHalfCycle = Math.floor(this.bobPhase / Math.PI);
    }

    const bobOffset = (this.isMovingNow ? Math.sin(this.bobPhase) * 0.026 * speedFactor : 0) + this.stepOverLift;
    this.syncCamera(bobOffset, 0);
  }

  private binoSwayStrength = 0;
  private binoSwayPhase = 0;

  public setBinocularSway(strength: number): void {
    this.binoSwayStrength = THREE.MathUtils.clamp(strength, 0, 1);
  }

  private syncCamera(bobOffset: number, cutscenePitchOffset: number): void {
    this.binoSwayPhase += 0.016;
    const swayMult = this.binoSwayStrength * (this.isSeated ? 0.3 : 1.0);
    const swayYaw = (Math.sin(this.binoSwayPhase * 1.15) * 0.0018 + Math.sin(this.binoSwayPhase * 2.7) * 0.0005) * swayMult;
    const swayPitch = (Math.sin(this.binoSwayPhase * 1.85 + 0.8) * 0.0015 + Math.cos(this.binoSwayPhase * 0.72) * 0.0006) * swayMult;

    this.camera.position.set(
      this.pos.x,
      this.pos.y + this.currentEyeHeight + bobOffset,
      this.pos.z
    );
    this.camera.rotation.y = this.yaw + swayYaw;
    this.camera.rotation.x = THREE.MathUtils.clamp(
      this.pitch + cutscenePitchOffset + swayPitch,
      -1.35,
      1.35
    );
  }

  public getSnapshot(): PlayerSnapshot {
    let nearest: ResolvedLandmark | null = null;
    let bestDist = Infinity;
    let elevationFt = 0;
    let distanceWalkedMiles = 0;

    if (this.terrain) {
      elevationFt = this.terrain.heightToElevationFt(this.pos.y);
      distanceWalkedMiles = this.terrain.metersToDisplayMiles(this.distanceWalkedMeters);
      for (const lm of this.terrain.landmarks) {
        const d = Math.hypot(this.pos.x - lm.teleportPos.x, this.pos.z - lm.teleportPos.z);
        if (d < bestDist) {
          bestDist = d;
          nearest = lm;
        }
      }
    }

    return {
      x: this.pos.x,
      y: this.pos.y,
      z: this.pos.z,
      yaw: this.yaw,
      pitch: this.pitch,
      elevationFt,
      distanceWalkedMiles,
      nearestLandmark: nearest,
      nearestLandmarkDistMeters: Number.isFinite(bestDist) ? bestDist : Infinity,
    };
  }

  private bindEvents(): void {
    window.addEventListener('keydown', (e) => {
      if (
        e.code === 'Space' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight'
      ) {
        e.preventDefault();
      }
      this.keys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.isDragging = false;
    });

    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = document.pointerLockElement === this.domElement;
      this.callbacks.onPointerLockChange?.(this.isPointerLocked);
    });

    this.domElement.addEventListener('mousedown', (e) => {
      if (!this.lookEnabled || e.button !== 0) return;
      this.isDragging = true;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    });

    window.addEventListener('mouseup', () => {
      this.isDragging = false;
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.lookEnabled) return;
      // Scale sensitivity proportionally to FOV zoom so Binoculars aim smoothly!
      const zoomScale = this.camera.fov / this.baseFov;
      const ySign = this.invertY ? -1 : 1;

      if (this.isPointerLocked) {
        const sens = 0.0021 * this.mouseSensitivity * zoomScale;
        this.yaw -= e.movementX * sens;
        this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * sens * ySign, -1.35, 1.35);
      } else if (this.isDragging) {
        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        const sens = 0.0038 * this.mouseSensitivity * zoomScale;
        this.yaw -= dx * sens;
        this.pitch = THREE.MathUtils.clamp(this.pitch - dy * sens * ySign, -1.35, 1.35);
      }
    });
  }
}
