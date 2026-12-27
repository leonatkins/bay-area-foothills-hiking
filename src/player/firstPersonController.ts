import * as THREE from 'three';
import { PlayerSnapshot, ResolvedLandmark } from '../types';
import { TrailTerrain } from '../world/terrain';

export interface ControllerCallbacks {
  onPointerLockChange?: (locked: boolean) => void;
}

export class FirstPersonController {
  public readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private terrain: TrailTerrain | null = null;
  private callbacks: ControllerCallbacks;

  private pos = new THREE.Vector3(0, 2, 0);
  private velY = 0;
  private isGrounded = true;
  private yaw = 0;
  private pitch = 0;

  private readonly eyeHeight = 1.72;
  private readonly walkSpeed = 8.2;
  private readonly jogSpeed = 14.5;
  private readonly jumpSpeed = 7.4;
  private readonly gravity = 21.0;

  private keys = new Set<string>();
  private isPointerLocked = false;
  private isDragging = false;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private enabled = false;

  private bobPhase = 0;
  private distanceWalkedMeters = 0;

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    callbacks: ControllerCallbacks = {}
  ) {
    this.camera = camera;
    this.camera.rotation.order = 'YXZ';
    this.domElement = domElement;
    this.callbacks = callbacks;

    this.bindEvents();
  }

  public setTerrain(terrain: TrailTerrain): void {
    this.terrain = terrain;
    this.distanceWalkedMeters = 0;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.keys.clear();
      this.isDragging = false;
      this.exitPointerLock();
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public requestPointerLock(): void {
    if (document.pointerLockElement !== this.domElement && this.domElement.requestPointerLock) {
      try {
        const res = this.domElement.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            // Pointer lock may be declined in embedded/automated browsers; drag-look remains active!
          });
        }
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

  public teleportToPoint(x: number, z: number, lookDirX: number, lookDirZ: number, pitchRad = -0.04): void {
    if (!this.terrain) return;
    const groundY = this.terrain.getHeight(x, z);
    this.pos.set(x, groundY, z);
    this.velY = 0;
    this.isGrounded = true;
    this.yaw = Math.atan2(-lookDirX, -lookDirZ);
    this.pitch = THREE.MathUtils.clamp(pitchRad, -1.35, 1.35);
    this.syncCamera(0);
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
          ? 0.29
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

  public update(dt: number): void {
    if (!this.terrain) return;
    const clampedDt = Math.min(dt, 0.05);

    let moving = false;
    let speedFactor = 0;

    if (this.enabled) {
      // Optional Q/E or Left/Right arrow turning for trackpad/keyboard-only hikers
      const turnSpeed = 1.9;
      if (this.keys.has('KeyQ')) this.yaw += turnSpeed * clampedDt;
      if (this.keys.has('KeyE')) this.yaw -= turnSpeed * clampedDt;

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

        // Forward & right vectors in XZ
        const fwdX = -Math.sin(this.yaw);
        const fwdZ = -Math.cos(this.yaw);
        const rightX = Math.cos(this.yaw);
        const rightZ = -Math.sin(this.yaw);

        const dirX = fwdX * moveForward + rightX * moveRight;
        const dirZ = fwdZ * moveForward + rightZ * moveRight;

        // Slope-aware hiking speed (slightly slower uphill, brisker on trail)
        const currY = this.terrain.getHeight(this.pos.x, this.pos.z);
        const aheadY = this.terrain.getHeight(this.pos.x + dirX * 1.2, this.pos.z + dirZ * 1.2);
        const slope = (aheadY - currY) / 1.2;
        const slopeMult = THREE.MathUtils.clamp(1.0 - slope * 0.45, 0.58, 1.15);

        const step = baseSpeed * slopeMult * clampedDt;
        const nextX = THREE.MathUtils.clamp(
          this.pos.x + dirX * step,
          -(this.terrain.worldHalfSize - 12),
          this.terrain.worldHalfSize - 12
        );
        const nextZ = THREE.MathUtils.clamp(
          this.pos.z + dirZ * step,
          -(this.terrain.worldHalfSize - 12),
          this.terrain.worldHalfSize - 12
        );

        // Keep hiker out of deep water centers
        if (!this.terrain.isInsideWater(nextX, nextZ, -2.5)) {
          const moved = Math.hypot(nextX - this.pos.x, nextZ - this.pos.z);
          this.pos.x = nextX;
          this.pos.z = nextZ;
          this.distanceWalkedMeters += moved;
          moving = moved > 0.001;
          speedFactor = isJogging ? 1.45 : 1.0;
        }
      }

      if (this.keys.has('Space') && this.isGrounded) {
        this.velY = this.jumpSpeed;
        this.isGrounded = false;
      }
    }

    // Vertical physics & terrain clamping
    const groundY = this.terrain.getHeight(this.pos.x, this.pos.z);
    if (!this.isGrounded) {
      this.velY -= this.gravity * clampedDt;
      this.pos.y += this.velY * clampedDt;
      if (this.pos.y <= groundY) {
        this.pos.y = groundY;
        this.velY = 0;
        this.isGrounded = true;
      }
    } else {
      this.pos.y = groundY;
    }

    // Gentle hiking stride head-bob
    if (moving && this.isGrounded) {
      this.bobPhase += clampedDt * (7.5 * speedFactor);
    } else {
      // Smoothly return bob to neutral
      this.bobPhase = Math.round(this.bobPhase / Math.PI) * Math.PI;
    }
    const bobOffset = moving && this.isGrounded ? Math.sin(this.bobPhase) * 0.055 * speedFactor : 0;

    this.syncCamera(bobOffset);
  }

  private syncCamera(bobOffset: number): void {
    this.camera.position.set(this.pos.x, this.pos.y + this.eyeHeight + bobOffset, this.pos.z);
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch;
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

    // Convert 3D meters to approximate feet for nearest landmark callout
    const nearestDistFt =
      this.terrain && Number.isFinite(bestDist)
        ? Math.round(this.terrain.metersToDisplayMiles(bestDist) * 5280)
        : 0;

    return {
      x: this.pos.x,
      y: this.pos.y,
      z: this.pos.z,
      yaw: this.yaw,
      elevationFt,
      distanceWalkedMiles,
      nearestLandmark: nearest,
      nearestLandmarkDistFt: nearestDistFt,
    };
  }

  private bindEvents(): void {
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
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
      if (!this.enabled || e.button !== 0) return;
      this.isDragging = true;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    });

    window.addEventListener('mouseup', () => {
      this.isDragging = false;
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.enabled) return;
      const sensitivity = 0.0022;
      if (this.isPointerLocked) {
        this.yaw -= e.movementX * sensitivity;
        this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * sensitivity, -1.35, 1.35);
      } else if (this.isDragging) {
        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        this.yaw -= dx * 0.0042;
        this.pitch = THREE.MathUtils.clamp(this.pitch - dy * 0.0042, -1.35, 1.35);
      }
    });
  }
}
