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
  'turkey-vulture': 'Turkey Vulture',
  'california-scrub-jay': 'California Scrub-Jay',
  'california-quail': 'California Quail',
  'western-meadowlark': 'Western Meadowlark',
  'mule-deer': 'California Mule Deer',
  'wild-turkey': 'Wild Turkey',
  'monarch-butterfly': 'Monarch Butterfly',
};

export interface ArticulatedBirdRig {
  group: THREE.Group;
  innerWingL: THREE.Group;
  outerWingL: THREE.Group;
  innerWingR: THREE.Group;
  outerWingR: THREE.Group;
  tailPivot: THREE.Group;
  headPivot: THREE.Group;
}

/**
 * Shared articulated 2-joint bird builder with swept 3D-faired airfoil inner/outer wings,
 * overlapped rounded shoulder/carpal/neck/rump joint collars (zero breaks at any flap or fold
 * angle), deeply seated splayed primary feathers, fanned tilting tail, sculpted torso, and head/beak.
 */
function buildArticulatedBird(opts: {
  bodyColor: number;
  bellyColor: number;
  wingColor: number;
  tipColor: number;
  tailColor: number;
  headColor: number;
  beakColor: number;
  innerSpan: number;
  outerSpan: number;
  chord: number;
  bodyLen: number;
  bodyR: number;
  tailLen: number;
  tailW: number;
  primaries?: number;
  topknot?: boolean;
  crestColor?: number;
}): ArticulatedBirdRig {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: opts.bodyColor, roughness: 0.84 });
  const bellyMat = new THREE.MeshStandardMaterial({ color: opts.bellyColor, roughness: 0.88 });
  const wingMat = new THREE.MeshStandardMaterial({ color: opts.wingColor, roughness: 0.82, side: THREE.DoubleSide });
  const tipMat = new THREE.MeshStandardMaterial({ color: opts.tipColor, roughness: 0.86, side: THREE.DoubleSide });
  const tailMat = new THREE.MeshStandardMaterial({ color: opts.tailColor, roughness: 0.84, side: THREE.DoubleSide });
  const headMat = new THREE.MeshStandardMaterial({ color: opts.headColor, roughness: 0.80 });
  const beakMat = new THREE.MeshStandardMaterial({ color: opts.beakColor, roughness: 0.55 });

  // Streamlined dorsal body + pale breast/belly
  const torso = new THREE.Mesh(new THREE.SphereGeometry(opts.bodyR, 14, 10), bodyMat);
  torso.scale.set(0.88, 0.82, opts.bodyLen / (opts.bodyR * 2));
  g.add(torso);
  const belly = new THREE.Mesh(new THREE.SphereGeometry(opts.bodyR * 0.92, 12, 8), bellyMat);
  belly.scale.set(0.82, 0.58, opts.bodyLen / (opts.bodyR * 2.15));
  belly.position.set(0, -opts.bodyR * 0.22, opts.bodyLen * 0.04);
  g.add(belly);

  // Articulated neck + head + beak (+ optional California Quail topknot plume)
  // Pivot sits deeply inside the upper chest wrapped in a feathered neck-base collar so
  // pitching or yawing never reveals a gap between head and torso.
  const headPivot = new THREE.Group();
  headPivot.position.set(0, opts.bodyR * 0.16, opts.bodyLen * 0.34);

  const neckCollar = new THREE.Mesh(new THREE.SphereGeometry(opts.bodyR * 0.56, 10, 8), bodyMat);
  neckCollar.scale.set(0.88, 0.86, 1.06);
  headPivot.add(neckCollar);

  const neckShaft = new THREE.Mesh(
    new THREE.CapsuleGeometry(opts.bodyR * 0.43, opts.bodyLen * 0.16, 6, 10),
    headMat
  );
  neckShaft.rotation.x = Math.PI / 2 - 0.52;
  neckShaft.position.set(0, opts.bodyR * 0.07, opts.bodyLen * 0.075);
  headPivot.add(neckShaft);

  const head = new THREE.Mesh(new THREE.SphereGeometry(opts.bodyR * 0.58, 12, 10), headMat);
  head.position.set(0, opts.bodyR * 0.14, opts.bodyLen * 0.155);
  headPivot.add(head);

  const beak = new THREE.Mesh(new THREE.ConeGeometry(opts.bodyR * 0.21, opts.bodyR * 0.84, 8), beakMat);
  beak.rotation.x = Math.PI / 2;
  beak.position.set(0, opts.bodyR * 0.10, opts.bodyLen * 0.155 + opts.bodyR * 0.62);
  headPivot.add(beak);

  if (opts.topknot) {
    const crestMat = new THREE.MeshStandardMaterial({ color: opts.crestColor ?? 0x1a1a1d, roughness: 0.9 });
    const plume = new THREE.Mesh(
      new THREE.CylinderGeometry(opts.bodyR * 0.11, opts.bodyR * 0.045, opts.bodyR * 0.92, 6),
      crestMat
    );
    plume.position.set(0, opts.bodyR * 0.66, opts.bodyLen * 0.155 + opts.bodyR * 0.24);
    plume.rotation.x = 0.58;
    headPivot.add(plume);
    const plumeTip = new THREE.Mesh(new THREE.SphereGeometry(opts.bodyR * 0.13, 6, 6), crestMat);
    plumeTip.scale.set(0.75, 1.25, 0.9);
    plumeTip.position.set(0, opts.bodyR * 1.02, opts.bodyLen * 0.155 + opts.bodyR * 0.48);
    headPivot.add(plumeTip);
  }
  g.add(headPivot);

  // Fanned tail feathers on tilting pivot wrapped in a feathered rump/tail-covert collar
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, opts.bodyR * 0.04, -opts.bodyLen * 0.38);

  const rumpCollar = new THREE.Mesh(new THREE.SphereGeometry(opts.bodyR * 0.48, 10, 8), bodyMat);
  rumpCollar.scale.set(0.94, 0.56, 1.26);
  tailPivot.add(rumpCollar);

  const tailOverlap = opts.bodyLen * 0.14;
  const tailTotalLen = opts.tailLen + opts.bodyLen * 0.06;
  const tShape = new THREE.Shape();
  tShape.moveTo(-opts.tailW * 0.24, -tailOverlap);
  tShape.lineTo(opts.tailW * 0.24, -tailOverlap);
  tShape.lineTo(opts.tailW * 0.62, tailTotalLen);
  tShape.quadraticCurveTo(0, tailTotalLen * 1.14, -opts.tailW * 0.62, tailTotalLen);
  tShape.closePath();
  const tailGeo = new THREE.ShapeGeometry(tShape, 5);
  tailGeo.rotateX(-Math.PI / 2);
  const tail = new THREE.Mesh(tailGeo, tailMat);
  tailPivot.add(tail);
  g.add(tailPivot);

  // Swept 2-joint wings with overlapped rounded shoulder & carpal-wrist fairings so
  // flapping, gliding, and perched folding articulate cleanly with zero gaps or breaks.
  const makeWing = (side: -1 | 1) => {
    const inner = new THREE.Group();
    inner.position.set(side * opts.bodyR * 0.56, opts.bodyR * 0.14, opts.bodyLen * 0.06);

    // Rounded feathered shoulder socket rolling smoothly inside the torso flank
    const shoulderFairing = new THREE.Mesh(new THREE.SphereGeometry(opts.bodyR * 0.46, 10, 8), wingMat);
    shoulderFairing.scale.set(0.95, 0.54, Math.max(0.85, (opts.chord * 0.56) / (opts.bodyR * 0.46)));
    shoulderFairing.position.set(0, 0, opts.chord * 0.08);
    inner.add(shoulderFairing);

    // 3D cambered leading-edge arm spar giving solid shoulder-to-wrist continuity
    // Capsule local Y -> rotated to X (span); local X -> world Y (thickness); local Z -> world Z (chord)
    const innerSpar = new THREE.Mesh(
      new THREE.CapsuleGeometry(opts.chord * 0.085, Math.max(0.01, opts.innerSpan * 0.94), 5, 8),
      wingMat
    );
    innerSpar.rotation.z = Math.PI / 2;
    innerSpar.scale.set(0.42, 1, 1);
    innerSpar.position.set(side * opts.innerSpan * 0.48, 0.0, opts.chord * 0.24);
    inner.add(innerSpar);

    // Inner wing membrane rooted deeply inside torso (-side*bodyR*0.36) and overlapping carpal joint
    const rootIn = -side * opts.bodyR * 0.36;
    const wristOver = side * (opts.innerSpan + opts.outerSpan * 0.05);
    const inShape = new THREE.Shape();
    inShape.moveTo(rootIn, -opts.chord * 0.38);
    inShape.lineTo(wristOver, -opts.chord * 0.22);
    inShape.lineTo(wristOver, opts.chord * 0.48);
    inShape.quadraticCurveTo(side * opts.innerSpan * 0.45, opts.chord * 0.60, rootIn, opts.chord * 0.52);
    inShape.closePath();
    const inGeo = new THREE.ShapeGeometry(inShape, 5);
    inGeo.rotateX(Math.PI / 2);
    inner.add(new THREE.Mesh(inGeo, wingMat));

    // Outer hand-wing seated flush at the exact innerSpan wrist axis (zero Y/Z step!)
    const outer = new THREE.Group();
    outer.position.set(side * opts.innerSpan, 0, 0);

    // Rounded feathered carpal/wrist fairing capsule bridging inner & outer wings at any bend angle
    // Rotation X=PI/2 maps local Y -> Z (chord), local Z -> -Y (vertical thickness)
    const wristFairing = new THREE.Mesh(
      new THREE.CapsuleGeometry(opts.chord * 0.085, opts.chord * 0.46, 5, 8),
      wingMat
    );
    wristFairing.rotation.x = Math.PI / 2;
    wristFairing.scale.set(0.92, 1, 0.44);
    wristFairing.position.set(0, 0, opts.chord * 0.14);
    outer.add(wristFairing);

    // Tapered leading-edge hand-wing spar extending smoothly out from the carpal fairing
    const outerSpar = new THREE.Mesh(
      new THREE.CapsuleGeometry(opts.chord * 0.064, Math.max(0.01, opts.outerSpan * 0.78), 5, 8),
      tipMat
    );
    outerSpar.rotation.z = Math.PI / 2;
    outerSpar.scale.set(0.42, 1, 1);
    outerSpar.position.set(side * opts.outerSpan * 0.40, 0, opts.chord * 0.26);
    outer.add(outerSpar);

    // Outer wing membrane overlapping inward past the wrist pivot so zero crack opens during flap
    const outRootIn = -side * opts.innerSpan * 0.14;
    const outShape = new THREE.Shape();
    outShape.moveTo(outRootIn, -opts.chord * 0.22);
    outShape.quadraticCurveTo(side * opts.outerSpan * 0.55, -opts.chord * 0.14, side * opts.outerSpan, opts.chord * 0.12);
    outShape.lineTo(side * opts.outerSpan * 0.86, opts.chord * 0.42);
    outShape.lineTo(outRootIn, opts.chord * 0.48);
    outShape.closePath();
    const outGeo = new THREE.ShapeGeometry(outShape, 5);
    outGeo.rotateX(Math.PI / 2);
    outer.add(new THREE.Mesh(outGeo, tipMat));

    // Splayed primary feathers deeply seated inside the outer wing tip (flush, zero float!)
    const primCount = opts.primaries ?? 4;
    const featherFlat = THREE.MathUtils.clamp(0.012 / Math.max(0.02, opts.chord * 0.09), 0.22, 0.42);
    for (let i = 0; i < primCount; i++) {
      const frac = i / Math.max(1, primCount - 1);
      const f = new THREE.Mesh(
        new THREE.CapsuleGeometry(opts.chord * 0.045, opts.outerSpan * 0.36, 3, 6),
        tipMat
      );
      f.rotation.z = Math.PI / 2;
      f.scale.set(featherFlat, 1, 1);
      const ang = -0.34 + frac * 0.68;
      f.position.set(
        side * opts.outerSpan * (0.90 - frac * 0.06),
        i * 0.0012,
        opts.chord * (0.24 - frac * 0.34)
      );
      f.rotation.y = side * ang;
      outer.add(f);
    }

    inner.add(outer);
    g.add(inner);
    return { inner, outer };
  };

  const wL = makeWing(-1);
  const wR = makeWing(1);
  return {
    group: g,
    innerWingL: wL.inner,
    outerWingL: wL.outer,
    innerWingR: wR.inner,
    outerWingR: wR.outer,
    tailPivot,
    headPivot,
  };
}

interface HawkAgent {
  rig: ArticulatedBirdRig;
  centerX: number;
  centerZ: number;
  radius: number;
  altitude: number;
  speed: number;
  angle: number;
  state: 'soar' | 'climb' | 'glide';
  stateTimer: number;
  flapPhase: number;
}

interface VultureAgent {
  rig: ArticulatedBirdRig;
  centerX: number;
  centerZ: number;
  radius: number;
  altitude: number;
  speed: number;
  angle: number;
  rockPhase: number;
}

interface ScrubJayAgent {
  rig: ArticulatedBirdRig;
  perches: THREE.Vector3[];
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  curIdx: number;
  state: 'perch' | 'fly';
  stateTimer: number;
  flyDur: number;
  phase: number;
}

interface QuailAgent {
  rig: ArticulatedBirdRig;
  x: number;
  y: number;
  z: number;
  yaw: number;
  startPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  state: 'forage' | 'flush';
  flushT: number;
  phase: number;
  coveyId: number;
}

interface MeadowlarkAgent {
  rig: ArticulatedBirdRig;
  homeX: number;
  homeZ: number;
  radius: number;
  phase: number;
  state: 'perch' | 'songflight';
  stateTimer: number;
}

interface DeerAgent {
  group: THREE.Group;
  neckPivot: THREE.Group;
  legs: THREE.Group[];
  knees: THREE.Group[];
  x: number;
  z: number;
  yaw: number;
  walkPhase: number;
  grazePhase: number;
  fleeTimer: number;
}

interface CattleAgent {
  group: THREE.Group;
  neckPivot: THREE.Group;
  tailPivot: THREE.Group;
  x: number;
  z: number;
  yaw: number;
  grazePhase: number;
}

interface TurkeyAgent {
  group: THREE.Group;
  headPivot: THREE.Group;
  x: number;
  z: number;
  yaw: number;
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

/**
 * Pure deterministic pasture generator for authentic Stanford Dish grazing cattle.
 * Strictly keeps every cow > 18m off paved road, outside the Dish compound, and outside
 * the Shot 02/06 ridge skyline box so silhouettes stay natural in lower grassy basins.
 */
export function generateDishCattleSites(
  terrain: TrailTerrain,
  seed = 42042
): { x: number; z: number; yaw: number; breed: 'angus' | 'hereford' }[] {
  const rng = new SeededRandom(seed);
  const sites: { x: number; z: number; yaw: number; breed: 'angus' | 'hereford' }[] = [];
  const dishX = 10;
  const dishZ = 140; // Three.js z = -north (-(-140) = +140)

  for (let i = 0; i < 600 && sites.length < 10; i++) {
    const x = rng.range(-480, 480);
    const z = rng.range(-480, 480);
    // Avoid Shot 02/06 ridge skyline corridor
    if (x >= -20 && x <= 125 && z >= 65 && z <= 160) continue;
    // Stay outside Dish antenna fence compound
    if (Math.hypot(x - dishX, z - dishZ) < 55) continue;
    // Strictly > 18m off paved trail
    if (terrain.queryTrail(x, z).dist <= 18) continue;
    // Keep modest spacing between cattle
    if (sites.some((s) => Math.hypot(s.x - x, s.z - z) < 12)) continue;
    sites.push({
      x,
      z,
      yaw: rng.range(0, Math.PI * 2),
      breed: sites.length % 3 === 0 ? 'hereford' : 'angus',
    });
  }
  return sites;
}

function makeMonarchWingTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 96;
  const ctx = c.getContext?.('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#eb7b16';
  ctx.fillRect(0, 0, 128, 96);
  ctx.strokeStyle = '#181412';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 120, 88);
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.moveTo(0, 48);
    ctx.lineTo(128, 8 + i * 16);
    ctx.stroke();
  }
  ctx.fillStyle = '#f8f5ee';
  for (let y = 12; y < 86; y += 16) {
    ctx.beginPath(); ctx.arc(121, y, 2.5, 0, Math.PI * 2); ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class WildlifeSystem {
  public readonly group = new THREE.Group();
  private readonly terrain: TrailTerrain;
  private readonly hawks: HawkAgent[] = [];
  private readonly vultures: VultureAgent[] = [];
  private readonly jays: ScrubJayAgent[] = [];
  private readonly quail: QuailAgent[] = [];
  private readonly meadowlarks: MeadowlarkAgent[] = [];
  private readonly deer: DeerAgent[] = [];
  private readonly cattle: CattleAgent[] = [];
  private readonly turkeys: TurkeyAgent[] = [];
  private readonly butterflies: ButterflyAgent[] = [];
  private hawkCallTimer = 18;
  private ambientBirdTimer = 11;

  constructor(terrain: TrailTerrain) {
    this.terrain = terrain;
    this.group.name = 'WildlifeGroup';

    const cfg = terrain.trail.wildlife;
    const rng = new SeededRandom(terrain.trail.seed ^ 0x717171);

    // INVARIANT: Hawks MUST be spawned first so wildlife.group.children[0] is a 'red-tailed-hawk' (test-hike.mjs).
    this.spawnHawks(cfg.hawks, rng);
    this.spawnVultures(Math.max(2, Math.min(3, cfg.hawks)), rng);
    this.spawnScrubJays(5, rng);
    this.spawnQuail(2, rng);
    this.spawnMeadowlarks(3, rng);
    this.spawnDeer(cfg.deer, rng);
    if (terrain.trail.id === 'dish-trail') {
      this.spawnDishCattle();
    }
    this.spawnTurkeys(cfg.turkeys, rng);
    this.spawnButterflies(cfg.butterflies, rng);
  }

  private spawnHawks(count: number, rng: SeededRandom): void {
    for (let i = 0; i < count; i++) {
      const rig = buildArticulatedBird({
        bodyColor: 0x5c3e2a,
        bellyColor: 0xd9cdb8,
        wingColor: 0x593a24,
        tipColor: 0x3b271a,
        tailColor: 0xa63f26,
        headColor: 0x4f3523,
        beakColor: 0x262421,
        innerSpan: 0.72,
        outerSpan: 0.74,
        chord: 0.48,
        bodyLen: 1.08,
        bodyR: 0.16,
        tailLen: 0.56,
        tailW: 0.54,
        primaries: 5,
      });
      rig.group.scale.setScalar(1.38);
      this.group.add(rig.group);

      const cx = rng.range(-95, 95);
      const cz = rng.range(-95, 95);
      const baseH = this.terrain.getHeight(cx, cz);
      this.hawks.push({
        rig,
        centerX: cx,
        centerZ: cz,
        radius: rng.range(38, 78),
        altitude: baseH + rng.range(34, 56),
        speed: rng.range(0.16, 0.25) * (i % 2 === 0 ? 1 : -1),
        angle: rng.range(0, Math.PI * 2),
        state: i % 3 === 1 ? 'climb' : 'soar',
        stateTimer: rng.range(4, 11),
        flapPhase: rng.range(0, 10),
      });
    }
  }

  private spawnVultures(count: number, rng: SeededRandom): void {
    for (let i = 0; i < count; i++) {
      const rig = buildArticulatedBird({
        bodyColor: 0x23201e,
        bellyColor: 0x2a2624,
        wingColor: 0x1f1d1c,
        tipColor: 0x73757a, // Iconic silvery trailing primaries underneath
        tailColor: 0x22201e,
        headColor: 0x9b312d, // Featherless crimson head
        beakColor: 0xd0c2ad,
        innerSpan: 0.92,
        outerSpan: 0.88,
        chord: 0.56,
        bodyLen: 1.24,
        bodyR: 0.18,
        tailLen: 0.52,
        tailW: 0.36,
        primaries: 5,
      });
      rig.group.scale.setScalar(1.42);
      this.group.add(rig.group);
      const cx = rng.range(-120, 120);
      const cz = rng.range(-120, 120);
      this.vultures.push({
        rig,
        centerX: cx,
        centerZ: cz,
        radius: rng.range(55, 98),
        altitude: this.terrain.getHeight(cx, cz) + rng.range(42, 68),
        speed: rng.range(0.11, 0.18) * (i % 2 === 0 ? -1 : 1),
        angle: rng.range(0, Math.PI * 2),
        rockPhase: rng.range(0, Math.PI * 2),
      });
    }
  }

  private spawnScrubJays(count: number, rng: SeededRandom): void {
    for (let i = 0; i < count; i++) {
      const rig = buildArticulatedBird({
        bodyColor: 0x2d609a,
        bellyColor: 0xc8cfd6,
        wingColor: 0x25538a,
        tipColor: 0x1d406b,
        tailColor: 0x2a5c96,
        headColor: 0x28568e,
        beakColor: 0x222326,
        innerSpan: 0.24,
        outerSpan: 0.22,
        chord: 0.14,
        bodyLen: 0.34,
        bodyR: 0.065,
        tailLen: 0.28,
        tailW: 0.12,
        primaries: 3,
      });
      const sample = rng.pick(this.terrain.samples);
      const perches: THREE.Vector3[] = [];
      for (let p = 0; p < 3; p++) {
        const a = rng.range(0, Math.PI * 2);
        const d = rng.range(10, 32);
        const px = THREE.MathUtils.clamp(sample.x + Math.cos(a) * d, -195, 195);
        const pz = THREE.MathUtils.clamp(sample.z + Math.sin(a) * d, -195, 195);
        perches.push(new THREE.Vector3(px, this.terrain.getHeight(px, pz) + rng.range(2.8, 6.2), pz));
      }
      rig.group.position.copy(perches[0]);
      this.group.add(rig.group);
      this.jays.push({
        rig,
        perches,
        fromPos: perches[0].clone(),
        toPos: perches[1].clone(),
        curIdx: 0,
        state: 'perch',
        stateTimer: rng.range(2, 6),
        flyDur: 2.4,
        phase: rng.range(0, 10),
      });
    }
  }

  private spawnQuail(coveys: number, rng: SeededRandom): void {
    for (let c = 0; c < coveys; c++) {
      const sample = rng.pick(this.terrain.samples);
      const a = rng.range(0, Math.PI * 2);
      const baseD = rng.range(5.5, 11.5);
      const cx = THREE.MathUtils.clamp(sample.x + Math.cos(a) * baseD, -190, 190);
      const cz = THREE.MathUtils.clamp(sample.z + Math.sin(a) * baseD, -190, 190);
      if (this.terrain.isInsideWater(cx, cz, 2)) continue;
      for (let k = 0; k < 4; k++) {
        const rig = buildArticulatedBird({
          bodyColor: 0x5c6870,
          bellyColor: 0x9b663d,
          wingColor: 0x625a4c,
          tipColor: 0x484237,
          tailColor: 0x49535c,
          headColor: 0x26292e,
          beakColor: 0x202022,
          innerSpan: 0.16,
          outerSpan: 0.14,
          chord: 0.11,
          bodyLen: 0.25,
          bodyR: 0.068,
          tailLen: 0.12,
          tailW: 0.08,
          primaries: 3,
          topknot: true,
          crestColor: 0x16171a,
        });
        const qx = cx + rng.range(-1.8, 1.8);
        const qz = cz + rng.range(-1.8, 1.8);
        const qy = this.terrain.getHeight(qx, qz) + 0.12;
        rig.group.position.set(qx, qy, qz);
        this.group.add(rig.group);
        this.quail.push({
          rig,
          x: qx,
          y: qy,
          z: qz,
          yaw: rng.range(0, Math.PI * 2),
          startPos: new THREE.Vector3(qx, qy, qz),
          targetPos: new THREE.Vector3(qx, qy, qz),
          state: 'forage',
          flushT: 0,
          phase: rng.range(0, 10),
          coveyId: c,
        });
      }
    }
  }

  private spawnMeadowlarks(count: number, rng: SeededRandom): void {
    for (let i = 0; i < count; i++) {
      const rig = buildArticulatedBird({
        bodyColor: 0x826a48,
        bellyColor: 0xe6c335, // Bright yellow chest
        wingColor: 0x7c6443,
        tipColor: 0x5c4930,
        tailColor: 0x6e593c,
        headColor: 0x705a3e,
        beakColor: 0x35322e,
        innerSpan: 0.22,
        outerSpan: 0.19,
        chord: 0.11,
        bodyLen: 0.26,
        bodyR: 0.056,
        tailLen: 0.11,
        tailW: 0.10,
        primaries: 3,
      });
      const sample = rng.pick(this.terrain.samples);
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(10, 26);
      const hx = THREE.MathUtils.clamp(sample.x + Math.cos(a) * d, -190, 190);
      const hz = THREE.MathUtils.clamp(sample.z + Math.sin(a) * d, -190, 190);
      rig.group.position.set(hx, this.terrain.getHeight(hx, hz) + 0.5, hz);
      this.group.add(rig.group);
      this.meadowlarks.push({
        rig,
        homeX: hx,
        homeZ: hz,
        radius: rng.range(10, 20),
        phase: rng.range(0, Math.PI * 2),
        state: i % 2 === 0 ? 'songflight' : 'perch',
        stateTimer: rng.range(3, 8),
      });
    }
  }

  private spawnDeer(count: number, rng: SeededRandom): void {
    const coatMat = new THREE.MeshStandardMaterial({ color: 0x856649, roughness: 0.9 });
    const bellyMat = new THREE.MeshStandardMaterial({ color: 0xcabaa4, roughness: 0.92 });
    const hoofMat = new THREE.MeshStandardMaterial({ color: 0x2a2420, roughness: 0.72 });
    const antlerMat = new THREE.MeshStandardMaterial({ color: 0xd6ccb8, roughness: 0.76 });

    for (let i = 0; i < count; i++) {
      const sample = rng.pick(this.terrain.samples);
      const angle = rng.range(0, Math.PI * 2);
      const dist = rng.range(12, 34);
      const x = THREE.MathUtils.clamp(sample.x + Math.cos(angle) * dist, -195, 195);
      const z = THREE.MathUtils.clamp(sample.z + Math.sin(angle) * dist, -195, 195);
      if (this.terrain.isInsideWater(x, z, 3)) continue;

      const g = new THREE.Group();
      const barrel = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.88, 8, 14), coatMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 1.0, 0);
      barrel.castShadow = true;
      const chest = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 10), coatMat);
      chest.scale.set(0.92, 1.04, 1.15);
      chest.position.set(0, 1.02, 0.36);
      const haunch = new THREE.Mesh(new THREE.SphereGeometry(0.31, 12, 10), coatMat);
      haunch.scale.set(0.92, 1.02, 1.08);
      haunch.position.set(0, 1.04, -0.38);
      const rump = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), bellyMat);
      rump.scale.set(1.1, 1.25, 0.55);
      rump.position.set(0, 1.04, -0.62);
      const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.044, 0.16, 5, 8), coatMat);
      tail.position.set(0, 1.01, -0.68);
      tail.rotation.x = -0.42;
      g.add(barrel, chest, haunch, rump, tail);

      // Flush 2-segment jointed legs with overlapped shoulder/haunch sockets, rounded knee/hock
      // joint balls, fetlock collars, and grounded cloven hooves (zero breaks at any trot angle).
      const legs: THREE.Group[] = [];
      const knees: THREE.Group[] = [];
      const legOffsets: [number, number][] = [
        [-0.16, 0.40],
        [0.16, 0.40],
        [-0.16, -0.40],
        [0.16, -0.40],
      ];
      for (const [lx, lz] of legOffsets) {
        const isFront = lz > 0;
        const legPivot = new THREE.Group();
        legPivot.position.set(lx, 0.94, lz);

        const shoulderSocket = new THREE.Mesh(
          new THREE.SphereGeometry(isFront ? 0.125 : 0.145, 10, 8),
          coatMat
        );
        shoulderSocket.scale.set(0.78, 1.32, 1.15);
        shoulderSocket.position.set(0, 0.04, 0);

        const upper = new THREE.Mesh(
          new THREE.CylinderGeometry(isFront ? 0.078 : 0.092, 0.052, 0.50, 10),
          coatMat
        );
        upper.position.set(0, -0.21, isFront ? 0 : -0.012);
        upper.castShadow = true;

        const kneePivot = new THREE.Group();
        kneePivot.position.set(0, -0.45, isFront ? 0 : -0.025);

        const kneeBall = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), coatMat);
        kneeBall.scale.set(0.92, 1.12, 1.05);

        const lower = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.032, 0.44, 8), coatMat);
        lower.position.set(0, -0.20, 0.004);
        lower.castShadow = true;

        const fetlock = new THREE.Mesh(new THREE.SphereGeometry(0.038, 8, 7), coatMat);
        fetlock.position.set(0, -0.39, 0.008);

        const hoof = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.044, 0.09, 8), hoofMat);
        hoof.position.set(0, -0.455, 0.015);

        kneePivot.add(kneeBall, lower, fetlock, hoof);
        legPivot.add(shoulderSocket, upper, kneePivot);
        g.add(legPivot);
        legs.push(legPivot);
        knees.push(kneePivot);
      }

      // Neck & sculpted head with deeply seated shoulder-base collar and poll transition
      const neckPivot = new THREE.Group();
      neckPivot.position.set(0, 1.08, 0.42);
      const neckBaseCollar = new THREE.Mesh(new THREE.SphereGeometry(0.195, 12, 10), coatMat);
      neckBaseCollar.scale.set(0.92, 1.04, 1.14);
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.175, 0.64, 10), coatMat);
      neck.position.set(0, 0.24, 0.13);
      neck.rotation.x = 0.46;
      const pollCollar = new THREE.Mesh(new THREE.SphereGeometry(0.115, 10, 8), coatMat);
      pollCollar.position.set(0, 0.49, 0.25);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.145, 10, 9), coatMat);
      head.scale.set(0.86, 0.84, 1.38);
      head.position.set(0, 0.53, 0.31);
      const muzzle = new THREE.Mesh(new THREE.CapsuleGeometry(0.064, 0.16, 6, 9), bellyMat);
      muzzle.rotation.x = Math.PI / 2;
      muzzle.position.set(0, 0.475, 0.45);
      const nose = new THREE.Mesh(new THREE.SphereGeometry(0.046, 8, 6), hoofMat);
      nose.position.set(0, 0.475, 0.55);
      neckPivot.add(neckBaseCollar, neck, pollCollar, head, muzzle, nose);

      for (const side of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.062, 0.24, 7), coatMat);
        ear.position.set(side * 0.105, 0.63, 0.23);
        ear.rotation.set(-0.22, 0, -side * 0.58);
        neckPivot.add(ear);
      }
      if (i % 2 === 0) {
        for (const side of [-1, 1]) {
          const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.028, 0.44, 6), antlerMat);
          beam.position.set(side * 0.088, 0.72, 0.25);
          beam.rotation.set(-0.18, 0, -side * 0.42);
          const tine = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.018, 0.22, 6), antlerMat);
          tine.position.set(side * 0.15, 0.81, 0.29);
          tine.rotation.set(0.32, 0, -side * 0.2);
          neckPivot.add(beam, tine);
        }
      }
      g.add(neckPivot);
      g.position.set(x, this.terrain.getHeight(x, z), z);
      this.group.add(g);

      this.deer.push({
        group: g,
        neckPivot,
        legs,
        knees,
        x,
        z,
        yaw: rng.range(0, Math.PI * 2),
        walkPhase: 0,
        grazePhase: rng.range(0, 10),
        fleeTimer: 0,
      });
    }
  }

  private spawnDishCattle(): void {
    const sites = generateDishCattleSites(this.terrain);
    const angusMat = new THREE.MeshStandardMaterial({ color: 0x1e1d1c, roughness: 0.88 });
    const herefordMat = new THREE.MeshStandardMaterial({ color: 0x6b3a24, roughness: 0.9 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xe6e0d4, roughness: 0.9 });
    const hoofMat = new THREE.MeshStandardMaterial({ color: 0x181513, roughness: 0.75 });
    const muzzleMat = new THREE.MeshStandardMaterial({ color: 0x3b312d, roughness: 0.72 });

    for (let i = 0; i < sites.length; i++) {
      const s = sites[i];
      const coat = s.breed === 'hereford' ? herefordMat : angusMat;
      const headMat = s.breed === 'hereford' ? whiteMat : coat;
      const g = new THREE.Group();
      g.name = `GrazingCattle_${s.breed}_${i}`;

      const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.56, 1.38, 8, 14), coat);
      torso.rotation.x = Math.PI / 2;
      torso.position.set(0, 1.24, 0);
      torso.castShadow = true;
      const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.60, 12, 10), coat);
      shoulder.scale.set(0.95, 1.06, 1.08);
      shoulder.position.set(0, 1.28, 0.56);
      const brisket = new THREE.Mesh(new THREE.SphereGeometry(0.46, 10, 8), coat);
      brisket.scale.set(0.9, 0.92, 1.06);
      brisket.position.set(0, 1.06, 0.72);
      const hip = new THREE.Mesh(new THREE.SphereGeometry(0.56, 12, 10), coat);
      hip.position.set(0, 1.28, -0.58);
      g.add(torso, shoulder, brisket, hip);

      if (s.breed === 'hereford') {
        const belly = new THREE.Mesh(new THREE.SphereGeometry(0.46, 10, 8), whiteMat);
        belly.scale.set(0.86, 0.62, 1.45);
        belly.position.set(0, 0.88, 0.08);
        g.add(belly);
      }

      // Muscular flush 2-segment legs with shoulder/thigh cuffs, knee/hock joint balls, and fetlocks
      for (const [lx, lz] of [[-0.35, 0.62], [0.35, 0.62], [-0.34, -0.64], [0.34, -0.64]] as const) {
        const isFront = lz > 0;
        const upperCap = new THREE.Mesh(new THREE.SphereGeometry(isFront ? 0.21 : 0.24, 10, 8), coat);
        upperCap.scale.set(0.82, 1.25, 1.12);
        upperCap.position.set(lx * 0.92, 1.14, lz);

        const upperLeg = new THREE.Mesh(
          new THREE.CylinderGeometry(isFront ? 0.19 : 0.22, 0.115, 0.64, 10),
          coat
        );
        upperLeg.position.set(lx, 0.86, lz);
        upperLeg.castShadow = true;

        const kneeBall = new THREE.Mesh(new THREE.SphereGeometry(0.115, 10, 8), coat);
        kneeBall.scale.set(0.95, 1.15, 1.08);
        kneeBall.position.set(lx, 0.56, lz + (isFront ? 0.01 : -0.02));

        const lowerLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.098, 0.082, 0.48, 9), coat);
        lowerLeg.position.set(lx, 0.32, lz + (isFront ? 0.01 : -0.015));
        lowerLeg.castShadow = true;

        const fetlock = new THREE.Mesh(new THREE.SphereGeometry(0.092, 8, 7), coat);
        fetlock.position.set(lx, 0.12, lz + (isFront ? 0.01 : -0.01));

        const hoof = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.102, 0.11, 8), hoofMat);
        hoof.position.set(lx, 0.05, lz + (isFront ? 0.015 : -0.005));

        g.add(upperCap, upperLeg, kneeBall, lowerLeg, fetlock, hoof);
      }

      // Continuous muscular dewlap/shoulder collar, overlapped neck, and organic sculpted bovine head
      const neckPivot = new THREE.Group();
      neckPivot.position.set(0, 1.26, 0.74);

      const dewlapCollar = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 10), coat);
      dewlapCollar.scale.set(0.90, 1.06, 1.16);
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.37, 0.64, 10), coat);
      neck.rotation.x = 0.85;
      neck.position.set(0, -0.04, 0.24);
      const pollCollar = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), coat);
      pollCollar.position.set(0, -0.15, 0.46);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 9), headMat);
      head.scale.set(0.92, 0.90, 1.28);
      head.position.set(0, -0.16, 0.56);
      const snout = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.20, 0.34, 10), headMat);
      snout.rotation.x = Math.PI / 2 + 0.18;
      snout.position.set(0, -0.23, 0.72);
      const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.145, 10, 8), muzzleMat);
      muzzle.scale.set(1.12, 0.78, 0.85);
      muzzle.position.set(0, -0.27, 0.86);
      for (const side of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), coat);
        ear.scale.set(1.25, 0.48, 0.55);
        ear.position.set(side * 0.22, -0.08, 0.49);
        ear.rotation.z = -side * 0.24;
        neckPivot.add(ear);
      }
      neckPivot.add(dewlapCollar, neck, pollCollar, head, snout, muzzle);
      g.add(neckPivot);

      // Flush tail-dock collar seated into hip so tail-swish never breaks away from rump
      const tailPivot = new THREE.Group();
      tailPivot.position.set(0, 1.38, -1.00);
      const tailDock = new THREE.Mesh(new THREE.SphereGeometry(0.095, 8, 7), coat);
      const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.022, 0.72, 7), coat);
      tail.position.set(0, -0.34, -0.02);
      const tuft = new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 7), coat);
      tuft.scale.set(0.75, 1.5, 0.75);
      tuft.position.set(0, -0.71, -0.02);
      tailPivot.add(tailDock, tail, tuft);
      g.add(tailPivot);

      g.position.set(s.x, this.terrain.getHeight(s.x, s.z), s.z);
      g.rotation.y = s.yaw;
      this.group.add(g);
      this.cattle.push({
        group: g,
        neckPivot,
        tailPivot,
        x: s.x,
        z: s.z,
        yaw: s.yaw,
        grazePhase: i * 1.7,
      });
    }
  }

  private spawnTurkeys(count: number, rng: SeededRandom): void {
    const featherMat = new THREE.MeshStandardMaterial({ color: 0x3e2d20, roughness: 0.62, metalness: 0.18 });
    const fanMat = new THREE.MeshStandardMaterial({ color: 0x624630, roughness: 0.88, side: THREE.DoubleSide });
    const wattleMat = new THREE.MeshStandardMaterial({ color: 0xaa3028, roughness: 0.68 });
    const legMat = new THREE.MeshStandardMaterial({ color: 0x70584a, roughness: 0.8 });

    for (let i = 0; i < count; i++) {
      const sample = rng.pick(this.terrain.samples);
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(8, 22);
      const x = THREE.MathUtils.clamp(sample.x + Math.cos(a) * d, -195, 195);
      const z = THREE.MathUtils.clamp(sample.z + Math.sin(a) * d, -195, 195);
      if (this.terrain.isInsideWater(x, z, 2)) continue;

      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 10), featherMat);
      body.scale.set(0.86, 0.92, 1.28);
      body.position.set(0, 0.48, 0);
      body.castShadow = true;
      g.add(body);

      // Feathered drumsticks -> rounded hock collars -> scaled tarsi -> grounded 3-toe feet
      for (const side of [-0.105, 0.105]) {
        const drumstick = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.034, 0.22, 8), featherMat);
        drumstick.position.set(side, 0.30, 0.02);
        const hock = new THREE.Mesh(new THREE.SphereGeometry(0.032, 7, 6), legMat);
        hock.position.set(side, 0.20, 0.02);
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.019, 0.21, 7), legMat);
        leg.position.set(side, 0.105, 0.02);
        g.add(drumstick, hock, leg);
        for (const toeAng of [-0.48, 0, 0.48]) {
          const toe = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.068, 3, 5), legMat);
          toe.rotation.x = Math.PI / 2;
          toe.rotation.z = -toeAng;
          toe.position.set(side + Math.sin(toeAng) * 0.032, 0.012, 0.048);
          g.add(toe);
        }
      }

      // Feathered rump tail-covert cushion bridging the fanned tail seamlessly into the rear body
      const rumpHub = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), featherMat);
      rumpHub.scale.set(1.1, 0.82, 0.95);
      rumpHub.position.set(0, 0.54, -0.31);
      const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.1, 0.04, 12, 1, false, 0, Math.PI), fanMat);
      fan.rotation.x = Math.PI / 2 - 0.25;
      fan.position.set(0, 0.62, -0.35);
      g.add(rumpHub, fan);

      // Feathered breast/neck-base collar + overlapped capsule neck + head/beak/wattle
      const headPivot = new THREE.Group();
      headPivot.position.set(0, 0.56, 0.26);
      const breastCollar = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), featherMat);
      const neck = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.26, 6, 8), wattleMat);
      neck.position.set(0, 0.16, 0.05);
      neck.rotation.x = 0.22;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.075, 9, 8), wattleMat);
      head.position.set(0, 0.32, 0.09);
      const beak = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.085, 6), legMat);
      beak.rotation.x = Math.PI / 2 + 0.15;
      beak.position.set(0, 0.30, 0.165);
      const wattle = new THREE.Mesh(new THREE.SphereGeometry(0.032, 7, 6), wattleMat);
      wattle.scale.set(0.65, 1.45, 0.75);
      wattle.position.set(0, 0.25, 0.125);
      headPivot.add(breastCollar, neck, head, beak, wattle);
      g.add(headPivot);

      g.position.set(x, this.terrain.getHeight(x, z), z);
      this.group.add(g);
      this.turkeys.push({ group: g, headPivot, x, z, yaw: rng.range(0, Math.PI * 2), phase: rng.range(0, 12) });
    }
  }

  private spawnButterflies(count: number, rng: SeededRandom): void {
    const tex = makeMonarchWingTexture();
    const wingMat = new THREE.MeshBasicMaterial({
      color: tex ? 0xffffff : 0xf48b1c,
      ...(tex ? { map: tex } : {}),
      side: THREE.DoubleSide,
    });
    const thoraxMat = new THREE.MeshStandardMaterial({ color: 0x181513, roughness: 0.85 });
    const wingLShape = new THREE.Shape();
    wingLShape.moveTo(0, 0);
    wingLShape.quadraticCurveTo(-0.08, 0.07, -0.14, 0.04);
    wingLShape.quadraticCurveTo(-0.12, -0.02, -0.09, -0.05);
    wingLShape.lineTo(0, -0.02);
    const wingLGeo = new THREE.ShapeGeometry(wingLShape, 4);
    const wingRGeo = wingLGeo.clone();
    wingRGeo.scale(-1, 1, 1);
    const thoraxGeo = new THREE.CapsuleGeometry(0.007, 0.055, 4, 6);

    for (let i = 0; i < count; i++) {
      const sample = rng.pick(this.terrain.samples);
      const a = rng.range(0, Math.PI * 2);
      const d = rng.range(3, 18);
      const x = sample.x + Math.cos(a) * d;
      const z = sample.z + Math.sin(a) * d;
      const y = this.terrain.getHeight(x, z) + rng.range(0.7, 2.2);

      const g = new THREE.Group();
      const thorax = new THREE.Mesh(thoraxGeo, thoraxMat);
      const wingL = new THREE.Mesh(wingLGeo, wingMat);
      const wingR = new THREE.Mesh(wingRGeo, wingMat);
      g.add(thorax, wingL, wingR);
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

  /** Resolves smooth physical player collisions against grazing cattle and deer bodies. */
  public resolveDynamicCollision(
    x: number,
    z: number,
    playerRadius = 0.45
  ): { x: number; z: number; collided: boolean } {
    let px = x;
    let pz = z;
    let collided = false;
    const pushOut = (ox: number, oz: number, r: number) => {
      const dx = px - ox;
      const dz = pz - oz;
      const minD = r + playerRadius;
      const dSq = dx * dx + dz * dz;
      if (dSq < minD * minD) {
        const d = Math.sqrt(dSq);
        if (d > 1e-4) {
          const push = minD - d;
          px += (dx / d) * push;
          pz += (dz / d) * push;
        } else {
          px += minD;
        }
        collided = true;
      }
    };
    for (const c of this.cattle) pushOut(c.x, c.z, 1.35);
    for (const d of this.deer) pushOut(d.x, d.z, 0.85);
    return { x: px, z: pz, collided };
  }

  public update(
    dt: number,
    elapsed: number,
    playerX: number,
    playerZ: number,
    isNightFactor: number,
    onHawkCry?: (pos?: THREE.Vector3) => void,
    onBirdCall?: (species: WildlifeSpecies, pos: THREE.Vector3) => void
  ): void {
    // 1. Red-Tailed Hawks: dynamic soar / powered 2-joint climb / glide state machine
    for (const h of this.hawks) {
      h.stateTimer -= dt;
      if (h.stateTimer <= 0) {
        if (h.state === 'soar') {
          h.state = 'climb';
          h.stateTimer = 2.8;
        } else if (h.state === 'climb') {
          h.state = 'glide';
          h.stateTimer = 4.6;
        } else {
          h.state = 'soar';
          h.stateTimer = 7.5;
        }
      }
      h.angle += h.speed * dt * (h.state === 'glide' ? 1.18 : 1.0);
      const nx = h.centerX + Math.cos(h.angle) * h.radius;
      const nz = h.centerZ + Math.sin(h.angle) * h.radius;
      const tx = -Math.sin(h.angle) * Math.sign(h.speed);
      const tz = Math.cos(h.angle) * Math.sign(h.speed);
      const climbLift = h.state === 'climb' ? 1.8 : h.state === 'glide' ? -1.4 : 0;
      const ny = h.altitude + climbLift + Math.sin(elapsed * 0.55 + h.flapPhase) * 2.2;

      h.rig.group.position.set(nx, ny, nz);
      h.rig.group.rotation.y = Math.atan2(tx, tz);
      h.rig.group.rotation.x = h.state === 'climb' ? -0.14 : h.state === 'glide' ? 0.08 : 0.0;
      h.rig.group.rotation.z = -Math.sign(h.speed) * (h.state === 'soar' ? 0.28 : 0.14);

      if (h.state === 'climb') {
        const w = elapsed * 10.5 + h.flapPhase;
        const inner = Math.sin(w) * 0.42;
        const outer = Math.sin(w - 0.92) * 0.52;
        h.rig.innerWingL.rotation.z = -inner;
        h.rig.innerWingR.rotation.z = inner;
        h.rig.outerWingL.rotation.z = -outer;
        h.rig.outerWingR.rotation.z = outer;
      } else {
        const tipFlex = Math.sin(elapsed * 2.1 + h.flapPhase) * 0.04;
        const dihedral = h.state === 'glide' ? -0.05 : 0.08;
        h.rig.innerWingL.rotation.z = -dihedral;
        h.rig.innerWingR.rotation.z = dihedral;
        h.rig.outerWingL.rotation.z = -tipFlex;
        h.rig.outerWingR.rotation.z = tipFlex;
      }
      h.rig.tailPivot.rotation.x = h.state === 'climb' ? -0.12 : 0.06;
    }

    if (this.hawks.length > 0 && isNightFactor < 0.4) {
      this.hawkCallTimer -= dt;
      if (this.hawkCallTimer <= 0) {
        this.hawkCallTimer = 26 + Math.random() * 24;
        const pos = this.hawks[0].rig.group.position;
        onHawkCry?.(pos);
        onBirdCall?.('red-tailed-hawk', pos);
      }
    }

    // 2. Turkey Vultures: signature high V-dihedral & gentle updraft rocking teeter
    for (const v of this.vultures) {
      v.angle += v.speed * dt;
      const nx = v.centerX + Math.cos(v.angle) * v.radius;
      const nz = v.centerZ + Math.sin(v.angle) * v.radius;
      const tx = -Math.sin(v.angle) * Math.sign(v.speed);
      const tz = Math.cos(v.angle) * Math.sign(v.speed);
      v.rig.group.position.set(nx, v.altitude + Math.sin(elapsed * 0.4 + v.rockPhase) * 2.8, nz);
      v.rig.group.rotation.y = Math.atan2(tx, tz);
      v.rig.group.rotation.z = -Math.sign(v.speed) * 0.22 + Math.sin(elapsed * 1.45 + v.rockPhase) * 0.14;
      v.rig.innerWingL.rotation.z = -0.28;
      v.rig.innerWingR.rotation.z = 0.28;
      v.rig.outerWingL.rotation.z = -0.06;
      v.rig.outerWingR.rotation.z = 0.06;
    }

    // 3. California Scrub-Jays: perched head-cock/tail-flick + bounding undulating flights
    for (const j of this.jays) {
      j.phase += dt;
      j.stateTimer -= dt;
      if (j.state === 'perch') {
        j.rig.group.position.copy(j.perches[j.curIdx]);
        j.rig.innerWingL.rotation.z = 0.65;
        j.rig.innerWingR.rotation.z = -0.65;
        j.rig.outerWingL.rotation.z = 0.85;
        j.rig.outerWingR.rotation.z = -0.85;
        j.rig.headPivot.rotation.y = Math.sin(j.phase * 2.2) * 0.55;
        j.rig.tailPivot.rotation.x = Math.sin(j.phase * 3.8) * 0.16;
        if (j.stateTimer <= 0) {
          j.state = 'fly';
          j.fromPos.copy(j.perches[j.curIdx]);
          j.curIdx = (j.curIdx + 1) % j.perches.length;
          j.toPos.copy(j.perches[j.curIdx]);
          j.flyDur = Math.max(1.8, j.fromPos.distanceTo(j.toPos) / 7.5);
          j.stateTimer = j.flyDur;
        }
      } else {
        const u = Math.min(1, 1 - j.stateTimer / j.flyDur);
        const p = j.fromPos.clone().lerp(j.toPos, u);
        // Bounding undulating sine arc
        p.y += Math.sin(u * Math.PI) * 3.4 + Math.sin(u * Math.PI * 5) * 0.45;
        j.rig.group.position.copy(p);
        j.rig.group.rotation.y = Math.atan2(j.toPos.x - j.fromPos.x, j.toPos.z - j.fromPos.z);
        const burst = Math.sin(u * Math.PI * 5) > -0.15;
        const flap = burst ? Math.sin(elapsed * 26 + j.phase) * 0.65 : 0.48;
        j.rig.innerWingL.rotation.z = -flap;
        j.rig.innerWingR.rotation.z = flap;
        j.rig.outerWingL.rotation.z = -flap * 0.65;
        j.rig.outerWingR.rotation.z = flap * 0.65;
        if (j.stateTimer <= 0) {
          j.state = 'perch';
          j.stateTimer = 3.5 + Math.random() * 4;
        }
      }
    }

    // 4. California Quail coveys: ground forage -> rapid whirring flush burst when approached < 9.5m
    for (const q of this.quail) {
      q.phase += dt;
      const dist = Math.hypot(q.x - playerX, q.z - playerZ);
      if (q.state === 'forage') {
        if (dist < 9.5 && isNightFactor < 0.7) {
          q.state = 'flush';
          q.flushT = 0;
          q.startPos.set(q.x, q.y, q.z);
          const ang = Math.atan2(q.x - playerX, q.z - playerZ) + Math.sin(q.phase) * 0.5;
          const tx = THREE.MathUtils.clamp(q.x + Math.sin(ang) * 28, -195, 195);
          const tz = THREE.MathUtils.clamp(q.z + Math.cos(ang) * 28, -195, 195);
          q.targetPos.set(tx, this.terrain.getHeight(tx, tz) + 0.12, tz);
          onBirdCall?.('california-quail', q.startPos);
        } else {
          q.yaw += Math.sin(q.phase * 1.1) * dt * 0.8;
          q.rig.group.position.set(q.x, this.terrain.getHeight(q.x, q.z) + 0.12, q.z);
          q.rig.group.rotation.y = q.yaw;
          q.rig.headPivot.rotation.x = Math.max(0, Math.sin(q.phase * 5.2)) * 0.55;
          q.rig.innerWingL.rotation.z = 0.7;
          q.rig.innerWingR.rotation.z = -0.7;
        }
      } else {
        q.flushT += dt / 1.85;
        const u = Math.min(1, q.flushT);
        q.x = THREE.MathUtils.lerp(q.startPos.x, q.targetPos.x, u);
        q.z = THREE.MathUtils.lerp(q.startPos.z, q.targetPos.z, u);
        q.y = THREE.MathUtils.lerp(q.startPos.y, q.targetPos.y, u) + Math.sin(u * Math.PI) * 3.8;
        q.rig.group.position.set(q.x, q.y, q.z);
        q.rig.group.rotation.y = Math.atan2(q.targetPos.x - q.startPos.x, q.targetPos.z - q.startPos.z);
        const whirr = Math.sin(elapsed * 56 + q.phase) * 0.78;
        q.rig.innerWingL.rotation.z = -whirr;
        q.rig.innerWingR.rotation.z = whirr;
        q.rig.outerWingL.rotation.z = -whirr * 0.55;
        q.rig.outerWingR.rotation.z = whirr * 0.55;
        if (u >= 1) {
          q.state = 'forage';
        }
      }
    }

    // 5. Western Meadowlarks: fluttering song flights over open grass
    for (const m of this.meadowlarks) {
      m.phase += dt;
      m.stateTimer -= dt;
      if (m.stateTimer <= 0) {
        m.state = m.state === 'songflight' ? 'perch' : 'songflight';
        m.stateTimer = m.state === 'songflight' ? 5.2 : 4.5;
      }
      if (m.state === 'songflight') {
        const mx = m.homeX + Math.cos(m.phase * 0.45) * m.radius;
        const mz = m.homeZ + Math.sin(m.phase * 0.45) * m.radius;
        const my = this.terrain.getHeight(mx, mz) + 5.5 + Math.sin(m.phase * 1.4) * 1.8;
        m.rig.group.position.set(mx, my, mz);
        m.rig.group.rotation.y = Math.atan2(-Math.sin(m.phase * 0.45), Math.cos(m.phase * 0.45));
        const flap = Math.sin(elapsed * 22 + m.phase) * 0.36;
        m.rig.innerWingL.rotation.z = -flap;
        m.rig.innerWingR.rotation.z = flap;
      } else {
        m.rig.group.position.set(m.homeX, this.terrain.getHeight(m.homeX, m.homeZ) + 0.45, m.homeZ);
        m.rig.innerWingL.rotation.z = 0.65;
        m.rig.innerWingR.rotation.z = -0.65;
      }
    }

    // Periodic ambient species call (Scrub-Jay or Quail) for living 3D HRTF soundscape
    if (isNightFactor < 0.45) {
      this.ambientBirdTimer -= dt;
      if (this.ambientBirdTimer <= 0) {
        this.ambientBirdTimer = 14 + Math.random() * 14;
        if (this.jays.length > 0 && Math.random() < 0.6) {
          onBirdCall?.('california-scrub-jay', this.jays[0].rig.group.position);
        } else if (this.quail.length > 0) {
          onBirdCall?.('california-quail', this.quail[0].rig.group.position);
        }
      }
    }

    // 6. Mule Deer grazing & gentle alert/trot away
    for (const d of this.deer) {
      const dx = d.x - playerX;
      const dz = d.z - playerZ;
      const dist = Math.hypot(dx, dz);
      if (dist < 11) d.fleeTimer = 3.2;

      if (d.fleeTimer > 0) {
        d.fleeTimer -= dt;
        d.yaw = Math.atan2(dx, dz);
        const speed = 5.4;
        const nx = THREE.MathUtils.clamp(d.x + Math.sin(d.yaw) * speed * dt, -205, 205);
        const nz = THREE.MathUtils.clamp(d.z + Math.cos(d.yaw) * speed * dt, -205, 205);
        if (!this.terrain.isInsideWater(nx, nz, 2)) {
          d.x = nx;
          d.z = nz;
        }
        d.walkPhase += dt * 11;
        const swing = Math.sin(d.walkPhase);
        d.neckPivot.rotation.x = 0.0;
        d.legs[0].rotation.x = swing * 0.55;
        d.legs[1].rotation.x = -swing * 0.55;
        d.legs[2].rotation.x = -swing * 0.55;
        d.legs[3].rotation.x = swing * 0.55;
        // Front knees fold back (+X) and rear hocks flex forward (-X) smoothly over rounded joint balls
        d.knees[0].rotation.x = Math.max(0, -swing) * 0.46;
        d.knees[1].rotation.x = Math.max(0, swing) * 0.46;
        d.knees[2].rotation.x = -Math.max(0, swing) * 0.34;
        d.knees[3].rotation.x = -Math.max(0, -swing) * 0.34;
      } else {
        d.grazePhase += dt;
        for (const leg of d.legs) leg.rotation.x *= 0.85;
        for (const knee of d.knees) knee.rotation.x *= 0.85;
        const targetPitch = dist < 18 ? 0.05 : Math.sin(d.grazePhase * 0.7) > 0 ? 0.92 : 0.15;
        d.neckPivot.rotation.x += (targetPitch - d.neckPivot.rotation.x) * Math.min(1, dt * (dist < 18 ? 4 : 2));
      }
      d.group.position.set(d.x, this.terrain.getHeight(d.x, d.z), d.z);
      d.group.rotation.y = d.yaw;
    }

    // 7. Authentic Stanford Dish Grazing Cattle (peaceful grazing, head-lift, tail-swish)
    for (const c of this.cattle) {
      c.grazePhase += dt;
      const headPitch = Math.sin(c.grazePhase * 0.35) > -0.35 ? 0.55 : -0.05;
      c.neckPivot.rotation.x += (headPitch - c.neckPivot.rotation.x) * Math.min(1, dt * 1.4);
      c.tailPivot.rotation.z = Math.sin(elapsed * 2.1 + c.grazePhase) * 0.24;
    }

    // 8. Wild Turkeys strutting & pecking
    for (const t of this.turkeys) {
      t.phase += dt;
      const dx = t.x - playerX;
      const dz = t.z - playerZ;
      const dist = Math.hypot(dx, dz);
      const speed = dist < 8 ? 3.2 : 0.6;
      t.yaw = dist < 8 ? Math.atan2(dx, dz) : t.yaw + Math.sin(t.phase * 0.6) * dt * 0.5;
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

    // 9. Monarch Butterflies fluttering
    const showButterflies = isNightFactor < 0.6;
    for (const b of this.butterflies) {
      b.group.visible = showButterflies;
      if (!showButterflies) continue;
      b.phase += dt * 1.4;
      b.group.position.set(
        b.homeX + Math.cos(b.phase) * b.radius,
        b.homeY + Math.sin(b.phase * 2.7) * 0.45,
        b.homeZ + Math.sin(b.phase * 1.3) * b.radius
      );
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
    for (const h of this.hawks) checkList.push({ species: 'red-tailed-hawk', pos: h.rig.group.position, maxDist: 170, coneCos: 0.975 });
    for (const v of this.vultures) checkList.push({ species: 'turkey-vulture', pos: v.rig.group.position, maxDist: 185, coneCos: 0.975 });
    for (const j of this.jays) checkList.push({ species: 'california-scrub-jay', pos: j.rig.group.position, maxDist: 65, coneCos: 0.98 });
    for (const q of this.quail) checkList.push({ species: 'california-quail', pos: q.rig.group.position, maxDist: 55, coneCos: 0.98 });
    for (const m of this.meadowlarks) checkList.push({ species: 'western-meadowlark', pos: m.rig.group.position, maxDist: 75, coneCos: 0.98 });
    for (const d of this.deer) checkList.push({ species: 'mule-deer', pos: d.group.position, maxDist: 110, coneCos: 0.982 });
    for (const t of this.turkeys) checkList.push({ species: 'wild-turkey', pos: t.group.position, maxDist: 80, coneCos: 0.985 });
    for (const b of this.butterflies) {
      if (b.group.visible) checkList.push({ species: 'monarch-butterfly', pos: b.group.position, maxDist: 28, coneCos: 0.985 });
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
        best = { species: c.species, displayName: SPECIES_LABELS[c.species], position: c.pos.clone(), distanceMeters: dist };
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
