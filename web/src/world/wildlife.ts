import * as THREE from 'three';
import { WildlifeSpecies } from '../types';
import { TrailTerrain } from './terrain';
import { SeededRandom } from '../utils/prng';

export interface SpottedWildlifeTarget {
  species: WildlifeSpecies;
  displayName: string;
  position: THREE.Vector3;
  distanceMeters: number;
}

const SPECIES_LABELS: Record<WildlifeSpecies, string> = {
  'red-tailed-hawk': 'Red-Tailed Hawk',
  'mule-deer': 'California Mule Deer',
  'wild-turkey': 'Wild Turkey',
  'monarch-butterfly': 'Monarch Butterfly',
};

interface HawkAgent {
  group: THREE.Group;
  wingL: THREE.Mesh;
  wingR: THREE.Mesh;
  centerX: number;
  centerZ: number;
  radius: number;
  altitude: number;
  speed: number;
  angle: number;
  flapPhase: number;
}

interface DeerAgent {
  group: THREE.Group;
  neckPivot: THREE.Group;
  legs: THREE.Mesh[];
  x: number;
  z: number;
  yaw: number;
  homeX: number;
  homeZ: number;
  walkPhase: number;
  grazePhase: number;
  fleeTimer: number;
}

interface TurkeyAgent {
  group: THREE.Group;
  headPivot: THREE.Group;
  x: number;
  z: number;
  yaw: number;
  homeX: number;
  homeZ: number;
  phase: number;
}

interface ButterflyAgent {
  group: THREE.Group;
  wingL: THREE.Mesh;
  wingR: THREE.Mesh;
  homeX: number;
  homeY: number;
  homeZ: number;
  phase: number;
  radius: number;
}

export class WildlifeSystem {
  public readonly group = new THREE.Group();
  private readonly terrain: TrailTerrain;
  private readonly hawks: HawkAgent[] = [];
  private readonly deer: DeerAgent[] = [];
  private readonly turkeys: TurkeyAgent[] = [];
  private readonly butterflies: ButterflyAgent[] = [];
  private hawkCallTimer = 18;

  constructor(terrain: TrailTerrain) {
    this.terrain = terrain;
    this.group.name = 'WildlifeGroup';

    const cfg = terrain.trail.wildlife;
    const rng = new SeededRandom(terrain.trail.seed ^ 0x717171);

    this.spawnHawks(cfg.hawks, rng);
    this.spawnDeer(cfg.deer, rng);
    this.spawnTurkeys(cfg.turkeys, rng);
    this.spawnButterflies(cfg.butterflies, rng);
  }

  private spawnHawks(count: number, rng: SeededRandom): void {
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x5c3e2a, roughness: 0.85 });
    const tailMat = new THREE.MeshStandardMaterial({ color: 0xa6422a, roughness: 0.85 });

    for (let i = 0; i < count; i++) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.ConeGeometry(0.24, 1.15, 7), bodyMat);
      body.rotation.x = Math.PI / 2;
      g.add(body);

      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.05, 0.45), tailMat);
      tail.position.set(0, 0, 0.65);
      g.add(tail);

      const wingGeo = new THREE.BoxGeometry(1.45, 0.05, 0.48);
      wingGeo.translate(-0.7, 0, 0);
      const wingL = new THREE.Mesh(wingGeo, bodyMat);
      wingL.position.set(-0.1, 0.04, -0.05);
      g.add(wingL);

      const wingRGeo = new THREE.BoxGeometry(1.45, 0.05, 0.48);
      wingRGeo.translate(0.7, 0, 0);
      const wingR = new THREE.Mesh(wingRGeo, bodyMat);
      wingR.position.set(0.1, 0.04, -0.05);
      g.add(wingR);

      g.scale.setScalar(1.35);
      this.group.add(g);

      const cx = rng.range(-95, 95);
      const cz = rng.range(-95, 95);
      const baseH = this.terrain.getHeight(cx, cz);
      this.hawks.push({
        group: g,
        wingL,
        wingR,
        centerX: cx,
        centerZ: cz,
        radius: rng.range(38, 78),
        altitude: baseH + rng.range(36, 58),
        speed: rng.range(0.16, 0.26) * (i % 2 === 0 ? 1 : -1),
        angle: rng.range(0, Math.PI * 2),
        flapPhase: rng.range(0, 10),
      });
    }
  }

  private spawnDeer(count: number, rng: SeededRandom): void {
    const coatMat = new THREE.MeshStandardMaterial({ color: 0x8d6e52, roughness: 0.9 });
    const bellyMat = new THREE.MeshStandardMaterial({ color: 0xcabaa4, roughness: 0.92 });
    const antlerMat = new THREE.MeshStandardMaterial({ color: 0xd6ccb8, roughness: 0.78 });

    for (let i = 0; i < count; i++) {
      // Pick scenic meadow spot off-trail but within view
      const sample = rng.pick(this.terrain.samples);
      const angle = rng.range(0, Math.PI * 2);
      const dist = rng.range(12, 34);
      const x = THREE.MathUtils.clamp(sample.x + Math.cos(angle) * dist, -195, 195);
      const z = THREE.MathUtils.clamp(sample.z + Math.sin(angle) * dist, -195, 195);
      if (this.terrain.isInsideWater(x, z, 3)) continue;

      const g = new THREE.Group();
      const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 0.95, 6, 10), coatMat);
      torso.rotation.x = Math.PI / 2;
      torso.position.set(0, 1.02, 0);
      torso.castShadow = true;
      g.add(torso);

      const rump = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.14), bellyMat);
      rump.position.set(0, 1.02, -0.58);
      g.add(rump);

      const legs: THREE.Mesh[] = [];
      const legOffsets: [number, number][] = [
        [-0.17, 0.42],
        [0.17, 0.42],
        [-0.17, -0.42],
        [0.17, -0.42],
      ];
      const legGeo = new THREE.CylinderGeometry(0.06, 0.045, 0.92, 6);
      legGeo.translate(0, -0.42, 0);
      for (const [lx, lz] of legOffsets) {
        const leg = new THREE.Mesh(legGeo, coatMat);
        leg.position.set(lx, 0.9, lz);
        leg.castShadow = true;
        g.add(leg);
        legs.push(leg);
      }

      const neckPivot = new THREE.Group();
      neckPivot.position.set(0, 1.12, 0.48);
      g.add(neckPivot);

      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.62, 7), coatMat);
      neck.position.set(0, 0.24, 0.14);
      neck.rotation.x = 0.45;
      neckPivot.add(neck);

      const head = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.2, 0.36), coatMat);
      head.position.set(0, 0.5, 0.32);
      neckPivot.add(head);

      // Iconic Mule Deer large ears
      for (const side of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.2, 0.09), coatMat);
        ear.position.set(side * 0.14, 0.64, 0.22);
        ear.rotation.z = -side * 0.45;
        neckPivot.add(ear);
      }

      // Antlers on some bucks
      if (i % 2 === 0) {
        for (const side of [-1, 1]) {
          const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.42, 5), antlerMat);
          ant.position.set(side * 0.11, 0.72, 0.28);
          ant.rotation.z = -side * 0.35;
          neckPivot.add(ant);
        }
      }

      g.position.set(x, this.terrain.getHeight(x, z), z);
      this.group.add(g);

      this.deer.push({
        group: g,
        neckPivot,
        legs,
        x,
        z,
        yaw: rng.range(0, Math.PI * 2),
        homeX: x,
        homeZ: z,
        walkPhase: 0,
        grazePhase: rng.range(0, 10),
        fleeTimer: 0,
      });
    }
  }

  private spawnTurkeys(count: number, rng: SeededRandom): void {
    const featherMat = new THREE.MeshStandardMaterial({ color: 0x3b2d24, roughness: 0.88 });
    const fanMat = new THREE.MeshStandardMaterial({ color: 0x5c4331, roughness: 0.9 });
    const wattleMat = new THREE.MeshStandardMaterial({ color: 0xb5342a, roughness: 0.7 });

    for (let i = 0; i < count; i++) {
      const sample = rng.pick(this.terrain.samples);
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(8, 22);
      const x = THREE.MathUtils.clamp(sample.x + Math.cos(a) * d, -195, 195);
      const z = THREE.MathUtils.clamp(sample.z + Math.sin(a) * d, -195, 195);
      if (this.terrain.isInsideWater(x, z, 2)) continue;

      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), featherMat);
      body.scale.set(0.85, 0.92, 1.25);
      body.position.set(0, 0.48, 0);
      body.castShadow = true;
      g.add(body);

      const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.1, 0.06, 9, 1, false, 0, Math.PI), fanMat);
      fan.rotation.x = Math.PI / 2 - 0.25;
      fan.position.set(0, 0.62, -0.35);
      g.add(fan);

      const headPivot = new THREE.Group();
      headPivot.position.set(0, 0.58, 0.28);
      g.add(headPivot);

      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.34, 6), wattleMat);
      neck.position.set(0, 0.16, 0.06);
      headPivot.add(neck);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.08, 7, 7), wattleMat);
      head.position.set(0, 0.34, 0.09);
      headPivot.add(head);

      g.position.set(x, this.terrain.getHeight(x, z), z);
      this.group.add(g);

      this.turkeys.push({
        group: g,
        headPivot,
        x,
        z,
        yaw: rng.range(0, Math.PI * 2),
        homeX: x,
        homeZ: z,
        phase: rng.range(0, 12),
      });
    }
  }

  private spawnButterflies(count: number, rng: SeededRandom): void {
    const wingMat = new THREE.MeshBasicMaterial({
      color: 0xf48b1c,
      side: THREE.DoubleSide,
    });
    const wingGeo = new THREE.PlaneGeometry(0.14, 0.1);
    wingGeo.translate(-0.07, 0, 0);
    const wingRGeo = new THREE.PlaneGeometry(0.14, 0.1);
    wingRGeo.translate(0.07, 0, 0);

    for (let i = 0; i < count; i++) {
      const sample = rng.pick(this.terrain.samples);
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(3, 18);
      const x = sample.x + Math.cos(a) * d;
      const z = sample.z + Math.sin(a) * d;
      const y = this.terrain.getHeight(x, z) + rng.range(0.7, 2.2);

      const g = new THREE.Group();
      const wingL = new THREE.Mesh(wingGeo, wingMat);
      const wingR = new THREE.Mesh(wingRGeo, wingMat);
      g.add(wingL, wingR);
      g.position.set(x, y, z);
      this.group.add(g);

      this.butterflies.push({
        group: g,
        wingL,
        wingR,
        homeX: x,
        homeY: y,
        homeZ: z,
        phase: rng.range(0, Math.PI * 2),
        radius: rng.range(1.6, 4.2),
      });
    }
  }

  public update(
    dt: number,
    elapsed: number,
    playerX: number,
    playerZ: number,
    isNightFactor: number,
    onHawkCry?: () => void
  ): void {
    // 1. Red-Tailed Hawks soaring overhead
    for (const h of this.hawks) {
      h.angle += h.speed * dt;
      const nx = h.centerX + Math.cos(h.angle) * h.radius;
      const nz = h.centerZ + Math.sin(h.angle) * h.radius;
      const tx = -Math.sin(h.angle) * Math.sign(h.speed);
      const tz = Math.cos(h.angle) * Math.sign(h.speed);
      const ny = h.altitude + Math.sin(elapsed * 0.6 + h.flapPhase) * 2.2;

      h.group.position.set(nx, ny, nz);
      h.group.rotation.y = Math.atan2(tx, tz);
      h.group.rotation.z = -Math.sign(h.speed) * 0.24; // Bank into thermal turn

      // Occasional gentle wingbeat between glides
      const beat = Math.sin(elapsed * 0.7 + h.flapPhase) > 0.75 ? Math.sin(elapsed * 8.5) * 0.35 : 0.08;
      h.wingL.rotation.z = beat;
      h.wingR.rotation.z = -beat;
    }

    if (this.hawks.length > 0 && isNightFactor < 0.4) {
      this.hawkCallTimer -= dt;
      if (this.hawkCallTimer <= 0) {
        this.hawkCallTimer = 28 + Math.random() * 25;
        onHawkCry?.();
      }
    }

    // 2. Mule Deer grazing & gentle alert/trot away
    for (const d of this.deer) {
      const dx = d.x - playerX;
      const dz = d.z - playerZ;
      const dist = Math.hypot(dx, dz);

      if (dist < 11) {
        d.fleeTimer = 3.2;
      }

      if (d.fleeTimer > 0) {
        d.fleeTimer -= dt;
        const fleeAngle = Math.atan2(dx, dz);
        d.yaw = fleeAngle;
        const speed = 5.4;
        const nx = THREE.MathUtils.clamp(d.x + Math.sin(d.yaw) * speed * dt, -205, 205);
        const nz = THREE.MathUtils.clamp(d.z + Math.cos(d.yaw) * speed * dt, -205, 205);
        if (!this.terrain.isInsideWater(nx, nz, 2)) {
          d.x = nx;
          d.z = nz;
        }
        d.walkPhase += dt * 11;
        d.neckPivot.rotation.x = 0.0; // Head up alert
        d.legs[0].rotation.x = Math.sin(d.walkPhase) * 0.55;
        d.legs[1].rotation.x = -Math.sin(d.walkPhase) * 0.55;
        d.legs[2].rotation.x = -Math.sin(d.walkPhase) * 0.55;
        d.legs[3].rotation.x = Math.sin(d.walkPhase) * 0.55;
      } else {
        d.grazePhase += dt;
        for (const leg of d.legs) leg.rotation.x *= 0.85;
        if (dist < 18) {
          // Alert head-up looking toward hiker
          d.neckPivot.rotation.x += (0.05 - d.neckPivot.rotation.x) * Math.min(1, dt * 4);
        } else {
          // Peaceful grazing nod
          const targetPitch = Math.sin(d.grazePhase * 0.7) > 0 ? 0.95 : 0.15;
          d.neckPivot.rotation.x += (targetPitch - d.neckPivot.rotation.x) * Math.min(1, dt * 2);
        }
      }

      d.group.position.set(d.x, this.terrain.getHeight(d.x, d.z), d.z);
      d.group.rotation.y = d.yaw;
    }

    // 3. Wild Turkeys strutting & pecking
    for (const t of this.turkeys) {
      t.phase += dt;
      const dx = t.x - playerX;
      const dz = t.z - playerZ;
      const dist = Math.hypot(dx, dz);
      const speed = dist < 8 ? 3.2 : 0.6;
      if (dist < 8) {
        t.yaw = Math.atan2(dx, dz);
      } else {
        t.yaw += Math.sin(t.phase * 0.6) * dt * 0.5;
      }
      const nx = THREE.MathUtils.clamp(t.x + Math.sin(t.yaw) * speed * dt, -205, 205);
      const nz = THREE.MathUtils.clamp(t.z + Math.cos(t.yaw) * speed * dt, -205, 205);
      if (!this.terrain.isInsideWater(nx, nz, 1.5)) {
        t.x = nx;
        t.z = nz;
      }
      t.headPivot.rotation.x = dist < 8 ? 0 : Math.max(0, Math.sin(t.phase * 3.5)) * 0.65;
      t.group.position.set(t.x, this.terrain.getHeight(t.x, t.z), t.z);
      t.group.rotation.y = t.yaw;
    }

    // 4. Monarch Butterflies fluttering (sleep/hide at night)
    const showButterflies = isNightFactor < 0.6;
    for (const b of this.butterflies) {
      b.group.visible = showButterflies;
      if (!showButterflies) continue;
      b.phase += dt * 1.4;
      const bx = b.homeX + Math.cos(b.phase) * b.radius;
      const bz = b.homeZ + Math.sin(b.phase * 1.3) * b.radius;
      const by = b.homeY + Math.sin(b.phase * 2.7) * 0.45;
      b.group.position.set(bx, by, bz);
      b.group.rotation.y = -b.phase;
      const flap = Math.sin(elapsed * 18 + b.phase) * 0.95;
      b.wingL.rotation.y = flap;
      b.wingR.rotation.y = -flap;
    }
  }

  /** Finds wildlife currently centered in the hiker's Binoculars view */
  public findSpottedInView(camera: THREE.PerspectiveCamera): SpottedWildlifeTarget | null {
    const camPos = new THREE.Vector3();
    const camDir = new THREE.Vector3();
    camera.getWorldPosition(camPos);
    camera.getWorldDirection(camDir);

    const checkList: { species: WildlifeSpecies; pos: THREE.Vector3; maxDist: number; coneCos: number }[] = [];
    for (const h of this.hawks) {
      checkList.push({ species: 'red-tailed-hawk', pos: h.group.position, maxDist: 170, coneCos: 0.975 });
    }
    for (const d of this.deer) {
      checkList.push({ species: 'mule-deer', pos: d.group.position, maxDist: 110, coneCos: 0.982 });
    }
    for (const t of this.turkeys) {
      checkList.push({ species: 'wild-turkey', pos: t.group.position, maxDist: 80, coneCos: 0.985 });
    }
    for (const b of this.butterflies) {
      if (b.group.visible) {
        checkList.push({ species: 'monarch-butterfly', pos: b.group.position, maxDist: 28, coneCos: 0.985 });
      }
    }

    let best: SpottedWildlifeTarget | null = null;
    let bestScore = -1;
    const toTarget = new THREE.Vector3();

    for (const c of checkList) {
      toTarget.subVectors(c.pos, camPos);
      const dist = toTarget.length();
      if (dist > c.maxDist || dist < 1.5) continue;
      toTarget.divideScalar(dist);
      const dot = camDir.dot(toTarget);
      if (dot >= c.coneCos && dot > bestScore) {
        bestScore = dot;
        best = {
          species: c.species,
          displayName: SPECIES_LABELS[c.species],
          position: c.pos.clone(),
          distanceMeters: dist,
        };
      }
    }

    return best;
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry?.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material?.dispose();
      }
    });
  }
}
