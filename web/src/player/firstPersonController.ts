import * as THREE from 'three';
import { PlayerSnapshot, ResolvedLandmark, SurfaceKind } from '../types';
import { TrailTerrain } from '../world/terrain';
import { CollisionWorld } from '../world/colliders';

export interface ControllerCallbacks {
  onPointerLockChange?: (locked: boolean) => void;
  onFootstep?: (surface: SurfaceKind, isJogging: boolean) => void;
  onWalkStep?: (deltaMeters: number, deltaMilesDisplay: number, elevationFt: number, dt: number) => void;
}

export class FirstPersonController {
  public readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private terrain: TrailTerrain | null = null;
  private colliders: CollisionWorld | null = null;
  private callbacks: ControllerCallbacks;

  private pos = new THREE.Vector3(0, 2, 0);
  private velY = 0;
  private isGrounded = true;
  private yaw = 0;
  private pitch = 0;

  private readonly standingEyeHeight = 1.72;
  private readonly seatedEyeHeight = 1.16;
  private currentEyeHeight = 1.72;
  private readonly walkSpeed = 7.4;
  private readonly jogSpeed = 13.0;
  private readonly jumpSpeed = 7.2;
  private readonly gravity = 21.0;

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
  private lastStepHalfCycle = 0;
  private distanceWalkedMeters = 0;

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
    this.pos.set(seatPos.x, seatPos.y, seatPos.z);
    this.velY = 0;
    this.isGrounded = true;
    this.yaw = Math.atan2(-lookDirX, -lookDirZ);
    this.pitch = -0.02;
    this.moveEnabled = false;
    this.lookEnabled = true;
  }

  public standUpFromBench(): void {
    if (!this.isSeated) return;
    this.isSeated = false;
    // Step 1.3m forward off the bench seat and resolve clear of bench collider
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    let sx = this.pos.x + fx * 1.3;
    let sz = this.pos.z + fz * 1.3;
    if (this.colliders) {
      const res = this.colliders.resolvePosition(sx, sz, 0.45);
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
    this.currentEyeHeight = this.standingEyeHeight;
    const groundY = this.terrain.getHeight(x, z);
    this.pos.set(x, groundY, z);
    this.velY = 0;
    this.isGrounded = true;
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

  public update(dt: number, cutsceneOverride?: { position: THREE.Vector3; yaw: number; pitch: number } | null): void {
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

        const isJogging = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
        const baseSpeed = isJogging ? this.jogSpeed : this.walkSpeed;

        const fwdX = -Math.sin(this.yaw);
        const fwdZ = -Math.cos(this.yaw);
        const rightX = Math.cos(this.yaw);
        const rightZ = -Math.sin(this.yaw);

        const dirX = fwdX * moveForward + rightX * moveRight;
        const dirZ = fwdZ * moveForward + rightZ * moveRight;

        const currY = this.terrain.getHeight(this.pos.x, this.pos.z);
        const aheadY = this.terrain.getHeight(this.pos.x + dirX * 1.2, this.pos.z + dirZ * 1.2);
        const slope = (aheadY - currY) / 1.2;
        const slopeMult = THREE.MathUtils.clamp(1.0 - slope * 0.45, 0.56, 1.14);

        const step = baseSpeed * slopeMult * clampedDt;
        let nextX = THREE.MathUtils.clamp(
          this.pos.x + dirX * step,
          -(this.terrain.worldHalfSize - 12),
          this.terrain.worldHalfSize - 12
        );
        let nextZ = THREE.MathUtils.clamp(
          this.pos.z + dirZ * step,
          -(this.terrain.worldHalfSize - 12),
          this.terrain.worldHalfSize - 12
        );

        // Smooth physical collision sliding against tree trunks, boulders, buildings, fences & bulletins!
        if (this.colliders) {
          const resolved = this.colliders.resolvePosition(nextX, nextZ, 0.45);
          nextX = resolved.x;
          nextZ = resolved.z;
        }

        if (!this.terrain.isInsideWater(nextX, nextZ, -2.5)) {
          const moved = Math.hypot(nextX - this.pos.x, nextZ - this.pos.z);
          this.pos.x = nextX;
          this.pos.z = nextZ;
          this.distanceWalkedMeters += moved;
          moving = moved > 0.001;
          speedFactor = isJogging ? 1.45 : 1.0;

          if (moving) {
            const milesDelta = this.terrain.metersToDisplayMiles(moved);
            const elev = this.terrain.heightToElevationFt(this.pos.y);
            this.callbacks.onWalkStep?.(moved, milesDelta, elev, clampedDt);
          }
        }
      }

      if (this.keys.has('Space') && this.isGrounded) {
        this.velY = this.jumpSpeed;
        this.isGrounded = false;
      }
    }

    this.isMovingNow = moving && this.isGrounded;

    // Terrain grounding & jump gravity
    const groundY = this.terrain.getHeight(this.pos.x, this.pos.z);
    if (!this.isGrounded) {
      this.velY -= this.gravity * clampedDt;
      this.pos.y += this.velY * clampedDt;
      if (this.pos.y <= groundY) {
        this.pos.y = groundY;
        this.velY = 0;
        this.isGrounded = true;
        this.callbacks.onFootstep?.(this.terrain.getSurfaceAt(this.pos.x, this.pos.z), true);
      }
    } else {
      this.pos.y = groundY;
    }

    // Stride head-bob + synced surface-aware footsteps
    if (this.isMovingNow) {
      this.bobPhase += clampedDt * (7.4 * speedFactor);
      const halfCycle = Math.floor(this.bobPhase / Math.PI);
      if (halfCycle !== this.lastStepHalfCycle) {
        this.lastStepHalfCycle = halfCycle;
        const surface = this.terrain.getSurfaceAt(this.pos.x, this.pos.z);
        this.callbacks.onFootstep?.(surface, speedFactor > 1.2);
      }
    } else {
      this.bobPhase = Math.round(this.bobPhase / Math.PI) * Math.PI;
      this.lastStepHalfCycle = Math.floor(this.bobPhase / Math.PI);
    }

    const bobOffset = this.isMovingNow ? Math.sin(this.bobPhase) * 0.048 * speedFactor : 0;
    this.syncCamera(bobOffset, 0);
  }

  private syncCamera(bobOffset: number, cutscenePitchOffset: number): void {
    this.camera.position.set(
      this.pos.x,
      this.pos.y + this.currentEyeHeight + bobOffset,
      this.pos.z
    );
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = THREE.MathUtils.clamp(
      this.pitch + cutscenePitchOffset,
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
