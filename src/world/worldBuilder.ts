import * as THREE from 'three';
import { TrailDefinition } from '../types';
import { TrailTerrain } from './terrain';
import { buildProceduralFoliage, FoliageSystem } from './foliage';
import { buildLandmarksAndMarkers } from './landmarks';

export interface ActiveTrailWorld {
  trail: TrailDefinition;
  terrain: TrailTerrain;
  root: THREE.Group;
  foliage: FoliageSystem;
  sunLight: THREE.DirectionalLight;
  update(elapsedSeconds: number, playerX: number, playerZ: number): void;
  dispose(): void;
}

function buildSkyDome(topHex: number, horizonHex: number): THREE.Mesh {
  const geo = new THREE.SphereGeometry(780, 24, 16);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const cTop = new THREE.Color(topHex);
  const cHor = new THREE.Color(horizonHex);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.max(0, Math.min(1, y / 520));
    const curve = Math.pow(t, 0.58);
    tmp.copy(cHor).lerp(cTop, curve);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  return new THREE.Mesh(geo, mat);
}

function buildSimpleClouds(seed: number): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.65,
    fog: false,
  });
  const puffGeo = new THREE.DodecahedronGeometry(1, 0);

  let s = seed >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  for (let i = 0; i < 16; i++) {
    const cloud = new THREE.Group();
    const angle = (i / 16) * Math.PI * 2 + rnd() * 0.35;
    const dist = 210 + rnd() * 240;
    const y = 130 + rnd() * 65;
    cloud.position.set(Math.cos(angle) * dist, y, Math.sin(angle) * dist);
    cloud.rotation.y = rnd() * Math.PI * 2;

    const puffs = 3 + Math.floor(rnd() * 3);
    for (let p = 0; p < puffs; p++) {
      const m = new THREE.Mesh(puffGeo, mat);
      const sx = 12 + rnd() * 14;
      const sy = 5 + rnd() * 5;
      const sz = 10 + rnd() * 12;
      m.scale.set(sx, sy, sz);
      m.position.set((p - puffs * 0.5) * 11, (rnd() - 0.5) * 3, (rnd() - 0.5) * 8);
      cloud.add(m);
    }
    g.add(cloud);
  }
  return g;
}

export function buildTrailWorld(scene: THREE.Scene, trail: TrailDefinition): ActiveTrailWorld {
  const root = new THREE.Group();
  root.name = `TrailWorld_${trail.id}`;
  scene.add(root);

  const biome = trail.biome;
  scene.background = new THREE.Color(biome.skyHorizon);
  scene.fog = new THREE.FogExp2(biome.fogColor, biome.fogDensity);

  // Sky dome & stylized low-poly clouds
  const sky = buildSkyDome(biome.skyTop, biome.skyHorizon);
  root.add(sky);

  const clouds = buildSimpleClouds(trail.seed);
  root.add(clouds);

  // Sun direction
  const elevRad = THREE.MathUtils.degToRad(biome.sunElevationDeg);
  const azimRad = THREE.MathUtils.degToRad(biome.sunAzimuthDeg);
  const sunDir = new THREE.Vector3(
    Math.cos(elevRad) * Math.sin(azimRad),
    Math.sin(elevRad),
    Math.cos(elevRad) * Math.cos(azimRad)
  ).normalize();

  // Visible sun disk in sky
  const sunDisk = new THREE.Mesh(
    new THREE.SphereGeometry(22, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0xfff8dc, fog: false })
  );
  sunDisk.position.copy(sunDir).multiplyScalar(620);
  root.add(sunDisk);

  // Hemisphere + Directional sunlight with shadows
  const hemi = new THREE.HemisphereLight(biome.hemiSky, biome.hemiGround, 0.92);
  root.add(hemi);

  const sunLight = new THREE.DirectionalLight(biome.sunColor, biome.sunIntensity);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  const d = 110;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 360;
  sunLight.shadow.bias = -0.0005;
  sunLight.position.copy(sunDir).multiplyScalar(140);
  root.add(sunLight);
  root.add(sunLight.target);

  // Build terrain, procedural foliage, and 3D landmarks
  const terrain = new TrailTerrain(trail);
  const terrainGroup = terrain.buildMeshes();
  root.add(terrainGroup);

  const foliage = buildProceduralFoliage(terrain);
  root.add(foliage.group);

  const landmarksGroup = buildLandmarksAndMarkers(terrain);
  root.add(landmarksGroup);

  return {
    trail,
    terrain,
    root,
    foliage,
    sunLight,
    update(elapsedSeconds: number, playerX: number, playerZ: number) {
      foliage.update(elapsedSeconds);
      clouds.rotation.y = elapsedSeconds * 0.004;

      // Keep shadow frustum centered near player for crisp shadows everywhere along the trail
      sunLight.target.position.set(playerX, 0, playerZ);
      sunLight.position.set(
        playerX + sunDir.x * 140,
        sunDir.y * 140,
        playerZ + sunDir.z * 140
      );
      sunLight.target.updateMatrixWorld();
    },
    dispose() {
      foliage.dispose();
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
      });
      scene.remove(root);
    },
  };
}
