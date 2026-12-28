import * as THREE from 'three';
import type { TrailSample } from './terrain';

export const DISTANCE_RANGE_M = 8;

// One byte per texel. Limit work to each segment's immediate neighborhood.
// Rows follow world Z, as in the height field. The GPU interpolates distance
// instead of a coverage mask so narrow edges survive the coarse terrain mesh.
export function trailDistances(samples: TrailSample[], size: number, resolution = 2048) {
  const values = new Uint8Array(resolution * resolution).fill(255);
  const scale = resolution / size;
  const offset = (resolution - 1) / 2;
  const radius = DISTANCE_RANGE_M * scale;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    const ax = a.x * scale + offset, az = a.z * scale + offset;
    const bx = b.x * scale + offset, bz = b.z * scale + offset;
    const dx = bx - ax, dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    if (lenSq === 0) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - radius));
    const z0 = Math.max(0, Math.floor(Math.min(az, bz) - radius));
    const x1 = Math.min(resolution - 1, Math.ceil(Math.max(ax, bx) + radius));
    const z1 = Math.min(resolution - 1, Math.ceil(Math.max(az, bz) + radius));
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const t = THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / lenSq, 0, 1);
        const distance = Math.hypot(x - ax - t * dx, z - az - t * dz);
        const idx = z * resolution + x;
        values[idx] = Math.min(values[idx], Math.round(255 * distance / radius));
      }
    }
  }
  const texture = new THREE.DataTexture(values, resolution, resolution, THREE.RedFormat);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}
