import * as THREE from 'three';
import { GraphicsQuality, LiveWeatherSnapshot, TrailDefinition } from '../types';
import { PacificTimeParts } from '../weather/liveWeather';
import { TrailTerrain } from './terrain';
import { CollisionWorld } from './colliders';
import { buildProceduralFoliage, FoliageSystem } from './foliage';
import {
  buildLandmarksAndMarkers,
  InteractableBench,
  InteractableBulletin,
} from './landmarks';
import { AtmosphereSystem } from './atmosphere';
import { BaySkyline } from './skyline';
import { WildlifeSystem } from './wildlife';

export interface ActiveTrailWorld {
  trail: TrailDefinition;
  terrain: TrailTerrain;
  colliders: CollisionWorld;
  atmosphere: AtmosphereSystem;
  skyline: BaySkyline;
  wildlife: WildlifeSystem;
  bulletins: InteractableBulletin[];
  benches: InteractableBench[];
  root: THREE.Group;
  setQuality(quality: GraphicsQuality): void;
  update(
    dt: number,
    elapsedSeconds: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    pacificTime: PacificTimeParts,
    weather: LiveWeatherSnapshot,
    onHawkCry?: () => void
  ): void;
  dispose(): void;
}

export function buildTrailWorld(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  trail: TrailDefinition,
  quality: GraphicsQuality
): ActiveTrailWorld {
  const root = new THREE.Group();
  root.name = `TrailWorld_${trail.id}`;
  scene.add(root);

  const atmosphere = new AtmosphereSystem(scene, renderer, trail, quality);
  root.add(atmosphere.group);

  const skyline = new BaySkyline(trail);
  root.add(skyline.group);

  const terrain = new TrailTerrain(trail);
  const terrainGroup = terrain.buildMeshes();
  root.add(terrainGroup);

  const colliders = new CollisionWorld();

  const foliage: FoliageSystem = buildProceduralFoliage(terrain, quality, colliders);
  root.add(foliage.group);

  const { group: landmarksGroup, bulletins, benches, beacons } = buildLandmarksAndMarkers(
    terrain,
    colliders
  );
  root.add(landmarksGroup);

  const wildlife = new WildlifeSystem(terrain);
  root.add(wildlife.group);

  return {
    trail,
    terrain,
    colliders,
    atmosphere,
    skyline,
    wildlife,
    bulletins,
    benches,
    root,
    setQuality(q: GraphicsQuality) {
      atmosphere.setQuality(q);
      foliage.setQuality(q);
    },
    update(dt, elapsedSeconds, playerX, playerY, playerZ, pacificTime, weather, onHawkCry) {
      atmosphere.update(dt, elapsedSeconds, playerX, playerY, playerZ, pacificTime, weather);
      skyline.update(atmosphere.isNightFactor);

      const isWet = weather.condition === 'rain' || weather.condition === 'drizzle' || weather.precipMm > 0.1;
      terrain.updateAtmosphereEffects(dt, isWet);
      foliage.update(elapsedSeconds, weather.windMph);
      wildlife.update(dt, elapsedSeconds, playerX, playerZ, atmosphere.isNightFactor, onHawkCry);

      // Gentle blinking red aviation beacons on Stanford Dish & Black Mountain Tower at dusk/night
      const blinkOn = Math.sin(elapsedSeconds * 3.1) > 0.15;
      for (const b of beacons) {
        b.visible = atmosphere.isNightFactor > 0.18 ? blinkOn : true;
        const mat = b.material as THREE.MeshBasicMaterial;
        mat.color.setHex(blinkOn ? 0xff3b2f : 0x6b1e19);
      }
    },
    dispose() {
      foliage.dispose();
      atmosphere.dispose();
      skyline.dispose();
      wildlife.dispose();
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material?.dispose();
        }
      });
      scene.remove(root);
    },
  };
}
