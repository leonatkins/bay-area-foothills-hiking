export interface CircleCollider {
  kind: 'circle';
  x: number;
  z: number;
  radius: number;
}

export interface BoxCollider {
  kind: 'box';
  cx: number;
  cz: number;
  halfW: number;
  halfD: number;
  cosR: number;
  sinR: number;
}

export type WorldCollider = CircleCollider | BoxCollider;

/**
 * Spatial-hashed 2D XZ collision world supporting smooth sliding against
 * tree trunks, boulders, buildings, fences, kiosks, benches, bulletins, and bridge rails.
 */
export class CollisionWorld {
  private readonly cellSize = 16;
  private readonly grid = new Map<string, WorldCollider[]>();

  private key(gx: number, gz: number): string {
    return `${gx},${gz}`;
  }

  private insertAABB(col: WorldCollider, minX: number, maxX: number, minZ: number, maxZ: number): void {
    const gx0 = Math.floor(minX / this.cellSize);
    const gx1 = Math.floor(maxX / this.cellSize);
    const gz0 = Math.floor(minZ / this.cellSize);
    const gz1 = Math.floor(maxZ / this.cellSize);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const k = this.key(gx, gz);
        let bucket = this.grid.get(k);
        if (!bucket) {
          bucket = [];
          this.grid.set(k, bucket);
        }
        bucket.push(col);
      }
    }
  }

  public addCircle(x: number, z: number, radius: number): void {
    if (radius <= 0.05) return;
    const col: CircleCollider = { kind: 'circle', x, z, radius };
    this.insertAABB(col, x - radius, x + radius, z - radius, z + radius);
  }

  /**
   * Adds an oriented rectangle collider matching Three.js Object3D rotation.y = rotY.
   * Local +X maps to (cosR, -sinR), local +Z maps to (sinR, cosR).
   */
  public addOrientedBox(
    cx: number,
    cz: number,
    halfW: number,
    halfD: number,
    rotY = 0
  ): void {
    const cosR = Math.cos(rotY);
    const sinR = Math.sin(rotY);
    const col: BoxCollider = { kind: 'box', cx, cz, halfW, halfD, cosR, sinR };
    const extX = Math.abs(cosR) * halfW + Math.abs(sinR) * halfD;
    const extZ = Math.abs(sinR) * halfW + Math.abs(cosR) * halfD;
    this.insertAABB(col, cx - extX, cx + extX, cz - extZ, cz + extZ);
  }

  /** Helper to add a box specified in a parent landmark's local (lx, lz) frame */
  public addLocalBox(
    originX: number,
    originZ: number,
    parentRotY: number,
    lx: number,
    lz: number,
    halfW: number,
    halfD: number
  ): void {
    const c = Math.cos(parentRotY);
    const s = Math.sin(parentRotY);
    const wx = originX + lx * c + lz * s;
    const wz = originZ - lx * s + lz * c;
    this.addOrientedBox(wx, wz, halfW, halfD, parentRotY);
  }

  /** Helper to add a circle specified in a parent landmark's local (lx, lz) frame */
  public addLocalCircle(
    originX: number,
    originZ: number,
    parentRotY: number,
    lx: number,
    lz: number,
    radius: number
  ): void {
    const c = Math.cos(parentRotY);
    const s = Math.sin(parentRotY);
    const wx = originX + lx * c + lz * s;
    const wz = originZ - lx * s + lz * c;
    this.addCircle(wx, wz, radius);
  }

  /** Resolves player circle (x, z, playerRadius) smoothly against all nearby colliders */
  public resolvePosition(
    x: number,
    z: number,
    playerRadius = 0.45
  ): { x: number; z: number; collided: boolean } {
    let px = x;
    let pz = z;
    let collided = false;

    for (let iter = 0; iter < 3; iter++) {
      const gx0 = Math.floor((px - playerRadius - 1) / this.cellSize);
      const gx1 = Math.floor((px + playerRadius + 1) / this.cellSize);
      const gz0 = Math.floor((pz - playerRadius - 1) / this.cellSize);
      const gz1 = Math.floor((pz + playerRadius + 1) / this.cellSize);

      const visited = new Set<WorldCollider>();
      let movedAny = false;

      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gz = gz0; gz <= gz1; gz++) {
          const bucket = this.grid.get(this.key(gx, gz));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const col = bucket[i];
            if (visited.has(col)) continue;
            visited.add(col);

            if (col.kind === 'circle') {
              const dx = px - col.x;
              const dz = pz - col.z;
              const minDist = col.radius + playerRadius;
              const dSq = dx * dx + dz * dz;
              if (dSq < minDist * minDist) {
                const d = Math.sqrt(dSq);
                if (d > 1e-5) {
                  const push = minDist - d;
                  px += (dx / d) * push;
                  pz += (dz / d) * push;
                } else {
                  px += minDist;
                }
                collided = true;
                movedAny = true;
              }
            } else {
              // Transform player delta into box local coordinates
              // World = origin + lx*(cosR, -sinR) + lz*(sinR, cosR)
              // Inverse: lx = dx*cosR - dz*sinR, lz = dx*sinR + dz*cosR
              const dx = px - col.cx;
              const dz = pz - col.cz;
              const lx = dx * col.cosR - dz * col.sinR;
              const lz = dx * col.sinR + dz * col.cosR;

              const clampedX = Math.max(-col.halfW, Math.min(col.halfW, lx));
              const clampedZ = Math.max(-col.halfD, Math.min(col.halfD, lz));
              const diffX = lx - clampedX;
              const diffZ = lz - clampedZ;
              const dSq = diffX * diffX + diffZ * diffZ;

              if (dSq < playerRadius * playerRadius) {
                let pushLx = 0;
                let pushLz = 0;
                if (dSq > 1e-6) {
                  const d = Math.sqrt(dSq);
                  const pen = playerRadius - d;
                  pushLx = (diffX / d) * pen;
                  pushLz = (diffZ / d) * pen;
                } else {
                  // Player center is inside the box; push out along shortest axis
                  const penX = col.halfW - Math.abs(lx) + playerRadius;
                  const penZ = col.halfD - Math.abs(lz) + playerRadius;
                  if (penX < penZ) {
                    pushLx = lx >= 0 ? penX : -penX;
                  } else {
                    pushLz = lz >= 0 ? penZ : -penZ;
                  }
                }
                // Transform push back to world XZ
                px += pushLx * col.cosR + pushLz * col.sinR;
                pz += -pushLx * col.sinR + pushLz * col.cosR;
                collided = true;
                movedAny = true;
              }
            }
          }
        }
      }

      if (!movedAny) break;
    }

    return { x: px, z: pz, collided };
  }
}
