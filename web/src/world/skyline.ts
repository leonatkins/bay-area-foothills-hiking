import * as THREE from 'three';
import { TrailDefinition } from '../types';
import { SeededRandom } from '../utils/prng';

/**
 * Geographically accurate Bay Area distant horizon silhouettes per trail:
 * - San Francisco Bay water strip + Dumbarton / San Mateo bridge span
 * - Hoover Tower & Stanford Campus silhouette (Dish, Arastradero, Foothills)
 * - Pacific Ocean western horizon (Purisima Creek, Russian Ridge, Windy Hill, Black Mountain)
 * - Twinkling Bay valley city lights fading in at Twilight & Night
 */
export class BaySkyline {
  public readonly group = new THREE.Group();
  private readonly cityLightsMat: THREE.PointsMaterial;
  private readonly bayWaterMat: THREE.MeshStandardMaterial | null = null;

  constructor(trail: TrailDefinition) {
    this.group.name = 'BaySkylineGroup';
    const rng = new SeededRandom(trail.seed ^ 0xabcdef);

    const degToDir = (bearingDeg: number) => {
      // 0 = N (-Z), 90 = E (+X), 180 = S (+Z), 270 = W (-X)
      const rad = THREE.MathUtils.degToRad(bearingDeg);
      return { x: Math.sin(rad), z: -Math.cos(rad) };
    };

    // 1. San Francisco Bay + Bridge + Valley City Lights
    const cityLightPositions: number[] = [];
    const cityLightColors: number[] = [];

    if (trail.bayDirectionDeg !== undefined) {
      const dir = degToDir(trail.bayDirectionDeg);
      const bayCenterDist = 540;
      const bx = dir.x * bayCenterDist;
      const bz = dir.z * bayCenterDist;
      const rotY = Math.atan2(dir.x, dir.z);

      // Shimmering Bay water expanse in the valley
      this.bayWaterMat = new THREE.MeshStandardMaterial({
        color: 0x3b6782,
        roughness: 0.25,
        metalness: 0.35,
      });
      const bayMesh = new THREE.Mesh(new THREE.PlaneGeometry(520, 140), this.bayWaterMat);
      bayMesh.rotation.x = -Math.PI / 2;
      bayMesh.rotation.z = -rotY;
      bayMesh.position.set(bx, -26, bz);
      this.group.add(bayMesh);

      // Distant Dumbarton / San Mateo Bridge span across the Bay
      const bridgeGroup = new THREE.Group();
      bridgeGroup.position.set(bx, -22, bz);
      bridgeGroup.rotation.y = rotY;
      const bridgeMat = new THREE.MeshStandardMaterial({ color: 0xa4acb4, roughness: 0.7 });
      const deck = new THREE.Mesh(new THREE.BoxGeometry(18, 1.4, 155), bridgeMat);
      deck.position.y = 4;
      bridgeGroup.add(deck);

      for (const zOff of [-36, 0, 36]) {
        const tower = new THREE.Mesh(new THREE.BoxGeometry(3.2, 16, 3.2), bridgeMat);
        tower.position.set(0, 10, zOff);
        bridgeGroup.add(tower);
      }
      this.group.add(bridgeGroup);

      // Hoover Tower silhouette (visible from Dish, Arastradero, Foothills!)
      if (trail.showHooverTower) {
        const hx = dir.x * 420 - dir.z * 55;
        const hz = dir.z * 420 + dir.x * 55;
        const towerGroup = new THREE.Group();
        towerGroup.position.set(hx, -20, hz);
        const shaft = new THREE.Mesh(
          new THREE.BoxGeometry(8, 34, 8),
          new THREE.MeshStandardMaterial({ color: 0xdccbb0, roughness: 0.8 })
        );
        shaft.position.y = 17;
        towerGroup.add(shaft);
        const dome = new THREE.Mesh(
          new THREE.ConeGeometry(6.2, 11, 8),
          new THREE.MeshStandardMaterial({ color: 0x9b4532, roughness: 0.75 })
        );
        dome.position.y = 39;
        towerGroup.add(dome);
        this.group.add(towerGroup);
      }

      // Valley city lights scattered between foothills and Bay shore
      const perpX = -dir.z;
      const perpZ = dir.x;
      for (let i = 0; i < 420; i++) {
        const along = rng.range(360, 620);
        const across = rng.range(-320, 320);
        const lx = dir.x * along + perpX * across;
        const lz = dir.z * along + perpZ * across;
        const ly = -21 + rng.range(-3, 5);
        cityLightPositions.push(lx, ly, lz);

        const warm = rng.next();
        if (warm > 0.25) {
          cityLightColors.push(1.0, 0.84, 0.55); // sodium streetlamp amber
        } else {
          cityLightColors.push(0.95, 0.96, 1.0); // cool LED white
        }
      }
    }

    // 2. Pacific Ocean western horizon for coastal trails
    if (trail.oceanDirectionDeg !== undefined) {
      const odir = degToDir(trail.oceanDirectionDeg);
      const ox = odir.x * 590;
      const oz = odir.z * 590;
      const rotY = Math.atan2(odir.x, odir.z);
      const oceanMat = new THREE.MeshStandardMaterial({
        color: 0x2c5674,
        roughness: 0.28,
        metalness: 0.28,
      });
      const oceanMesh = new THREE.Mesh(new THREE.PlaneGeometry(760, 260), oceanMat);
      oceanMesh.rotation.x = -Math.PI / 2;
      oceanMesh.rotation.z = -rotY;
      oceanMesh.position.set(ox, -32, oz);
      this.group.add(oceanMesh);
    }

    // City Lights Points mesh (fades in smoothly at Twilight/Night)
    const lightsGeo = new THREE.BufferGeometry();
    lightsGeo.setAttribute('position', new THREE.Float32BufferAttribute(cityLightPositions, 3));
    lightsGeo.setAttribute('color', new THREE.Float32BufferAttribute(cityLightColors, 3));
    this.cityLightsMat = new THREE.PointsMaterial({
      size: 3.4,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false,
    });
    const lights = new THREE.Points(lightsGeo, this.cityLightsMat);
    this.group.add(lights);
  }

  public update(nightFactor: number): void {
    this.cityLightsMat.opacity = THREE.MathUtils.smoothstep(nightFactor, 0.22, 0.82) * 0.92;
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
        obj.geometry?.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material?.dispose();
      }
    });
  }
}

/**
 * Single-draw-call 360° atmospheric Bay Area / Santa Cruz Mountains horizon mountain skirt
 * (360 × 12 eroded evergreen forested canyon & ridge ring spanning 0.42..16 km) so Purisima Creek
 * and all other non-Dish Trails are enclosed by tall forested canyon walls with zero horizon void.
 */
export function buildHorizonMountainSkirt(baseElevM: number, seed: number): THREE.Mesh {
  const safeElev = Number.isFinite(baseElevM) ? Math.max(0, baseElevM) : 150;
  const safeSeed = Number.isFinite(seed) ? Math.floor(seed) : 1337;
  const rng = new SeededRandom(safeSeed ^ 0x6b2f91d);

  const segAz = 360;
  const segR = 12;
  const rInner = 420;
  const rOuter = 16000;

  // Deterministic phase offsets so each Bay Area trail has a distinct yet authentic coastal mountain skyline.
  const ph1 = rng.range(0, Math.PI * 2);
  const ph2 = rng.range(0, Math.PI * 2);
  const ph3 = rng.range(0, Math.PI * 2);
  const ph4 = rng.range(0, Math.PI * 2);

  // Inner edge tucks cleanly beneath the 235m playable terrain rim and rises immediately into towering forested canyon walls.
  const valleyFloor = -65 - Math.min(90, safeElev * 0.16);
  const elevRelief = Math.max(0.78, 1.15 - safeElev / 1800);

  const ringCount = (segR + 1) * (segAz + 1);
  const verts = new Float32Array(ringCount * 3);
  const cols = new Float32Array(ringCount * 3);
  const indices: number[] = [];

  for (let ir = 0; ir <= segR; ir++) {
    const tr = ir / segR;
    const rad = rInner + (rOuter - rInner) * Math.pow(tr, 1.65);
    // Immediate forested canyon slope rise from 420m -> steep 320..650m ridges -> soft far outer fade
    const riseMask = THREE.MathUtils.smoothstep(tr, 0.0, 0.10);
    const outerFade = 1.0 - THREE.MathUtils.smoothstep(tr, 0.86, 1.0) * 0.38;
    const distFrac = THREE.MathUtils.clamp((rad - rInner) / (rOuter - rInner), 0, 1);

    for (let ia = 0; ia <= segAz; ia++) {
      const a = (ia / segAz) * Math.PI * 2;
      const x = Math.cos(a) * rad;
      const z = -Math.sin(a) * rad;

      // Multi-octave ridged multifractal Santa Cruz Mtns forested canyons & spurs
      const broadRange =
        0.68 +
        0.20 * Math.sin(a * 2.0 + ph1) +
        0.13 * Math.cos(a * 5.0 + ph2) +
        0.09 * Math.sin(a * 9.0 - ph3);
      const r1 = 1.0 - Math.abs(Math.sin(x * 0.00038 + z * 0.00030 + ph1));
      const r2 = 1.0 - Math.abs(Math.sin(x * 0.00084 - z * 0.00068 + ph2));
      const r3 = 1.0 - Math.abs(Math.sin(a * 23.0 + rad * 0.00044 + ph3));
      const r4 = 1.0 - Math.abs(Math.sin(x * 0.00170 + z * 0.00140 + ph4));
      const ridge = r1 * r1 * 0.42 + r2 * r2 * 0.28 + r3 * r3 * 0.18 + r4 * 0.12;
      const canyon = 1.0 - r2;

      // Tall enclosing evergreen canyon wall (320..460m near) + lofty distant coastal mountain range (420..650m far)
      const nearWall = Math.exp(-Math.pow((tr - 0.22) / 0.20, 2)) * (320 + 145 * ridge * broadRange);
      const farCrest = Math.exp(-Math.pow((tr - 0.66) / 0.30, 2)) * (390 + 265 * ridge * broadRange);
      const ridgeElev = (nearWall + farCrest) * elevRelief * outerFade;

      const y = ir === 0 ? valleyFloor : THREE.MathUtils.lerp(28, ridgeElev, riseMask);
      const idx = ir * (segAz + 1) + ia;
      verts[idx * 3] = x;
      verts[idx * 3 + 1] = y;
      verts[idx * 3 + 2] = z;

      // Rich deep redwood/Douglas-fir conifer green on enclosing canyon walls -> cool misty redwood blue on distant peaks
      const hFrac = THREE.MathUtils.clamp((y + 10) / 640, 0, 1);
      const shade = 0.66 + 0.38 * (1.0 - canyon);
      const nearR = THREE.MathUtils.lerp(0.018, 0.048, hFrac) * shade;
      const nearG = THREE.MathUtils.lerp(0.058, 0.115, hFrac) * shade;
      const nearB = THREE.MathUtils.lerp(0.026, 0.062, hFrac) * shade;
      const farR = THREE.MathUtils.lerp(0.095, 0.165, hFrac) * shade;
      const farG = THREE.MathUtils.lerp(0.145, 0.225, hFrac) * shade;
      const farB = THREE.MathUtils.lerp(0.195, 0.305, hFrac) * shade;
      const distMix = THREE.MathUtils.smoothstep(distFrac, 0.08, 0.72);
      cols[idx * 3] = THREE.MathUtils.lerp(nearR, farR, distMix);
      cols[idx * 3 + 1] = THREE.MathUtils.lerp(nearG, farG, distMix);
      cols[idx * 3 + 2] = THREE.MathUtils.lerp(nearB, farB, distMix);
    }
  }

  for (let ir = 0; ir < segR; ir++) {
    for (let ia = 0; ia < segAz; ia++) {
      const a = ir * (segAz + 1) + ia;
      const b = a + 1;
      const c = (ir + 1) * (segAz + 1) + ia;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.98,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      `varying vec3 vSkirtWPos;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vSkirtWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader =
      `varying vec3 vSkirtWPos;\n` +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float skirtDistKm = length(vSkirtWPos.xz) * 0.001;
        // Dense evergreen canopy texture dapple on close canyon slopes (0.42..4 km) with zero white washout
        float f1 = sin(vSkirtWPos.x * 0.022 + sin(vSkirtWPos.z * 0.017) * 2.3);
        float f2 = cos(vSkirtWPos.z * 0.031 - vSkirtWPos.x * 0.024);
        float f3 = sin((vSkirtWPos.x + vSkirtWPos.z) * 0.068);
        float canopyVar = 0.72 + 0.36 * (0.5 + 0.5 * f1 * f2) + 0.12 * f3;
        float nearForest = 1.0 - smoothstep(1.6, 6.2, skirtDistKm);
        diffuseColor.rgb *= mix(1.0, canopyVar, nearForest * 0.85);
        float distHaze = smoothstep(4.2, 15.8, skirtDistKm);
        float canyonMist = exp(-max(0.0, (vSkirtWPos.y + 20.0) * 0.0045)) * smoothstep(2.4, 5.5, skirtDistKm);
        float hazeWeight = clamp(distHaze * 0.66 + canyonMist * 0.18, 0.0, 0.78);
        vec3 mistyRedwoodBlue = vec3(0.19, 0.30, 0.44);
        diffuseColor.rgb = mix(diffuseColor.rgb, mistyRedwoodBlue, hazeWeight);`
      );
  };

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'HorizonMountainSkirt';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

