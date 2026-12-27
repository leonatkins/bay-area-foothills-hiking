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
