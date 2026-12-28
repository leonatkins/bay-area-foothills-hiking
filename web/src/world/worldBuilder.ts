import * as THREE from 'three';
import { GraphicsQuality, LiveWeatherSnapshot, TrailDefinition } from '../types';
import { PacificTimeParts } from '../weather/liveWeather';
import { TrailTerrain } from './terrain';
import { Meadow } from './meadow';
import { RealHeightmapTerrain } from './realTerrain';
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
import {
  buildSharedDishObjectsAndVista,
  DishSharedManifest,
  loadDishBundle,
  setAllSharedTextureAnisotropy,
} from './sharedAssets';

export interface ActiveTrailWorld {
  trail: TrailDefinition;
  terrain: TrailTerrain;
  colliders: CollisionWorld;
  atmosphere: AtmosphereSystem;
  skyline: BaySkyline | null;
  wildlife: WildlifeSystem;
  bulletins: InteractableBulletin[];
  benches: InteractableBench[];
  sharedManifest?: DishSharedManifest;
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

function anisotropyForQuality(q: GraphicsQuality): number {
  switch (q) {
    case 'battery':
      return 1;
    case 'low':
      return 2;
    case 'medium':
      return 4;
    case 'high':
      return 8;
    case 'ultra':
      return 16;
  }
}

/**
 * Builds an ActiveTrailWorld.
 * - For Stanford Dish (`dish-trail`): lazy-loads the REAL Shared Asset Pipeline bundle
 *   (eroded USGS LiDAR heightmap, 5 real Poly Haven WebP surface packs, shared dual-LOD GLB
 *   oaks/brush/grass/boulders/46m Dish/ranch fences, and Binocular-grade 40km Real 3D Distant Vista
 *   w/ 14,000 real OpenStreetMap Bay Area buildings + Hoover Tower/Stadium/Bridges).
 * - For the other 11 Trails: runs the existing v2.0 procedural generator seamlessly until Milestone 5.
 */
export async function buildTrailWorld(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  trail: TrailDefinition,
  quality: GraphicsQuality
): Promise<ActiveTrailWorld> {
  const root = new THREE.Group();
  root.name = `TrailWorld_${trail.id}`;
  scene.add(root);

  const atmosphere = new AtmosphereSystem(scene, renderer, trail, quality);
  root.add(atmosphere.group);

  setAllSharedTextureAnisotropy(anisotropyForQuality(quality));

  if (trail.id === 'dish-trail') {
    try {
      const bundle = await loadDishBundle();
      const terrain = new RealHeightmapTerrain(trail, bundle);
      const terrainGroup = terrain.buildMeshes();
      root.add(terrainGroup);

      const colliders = new CollisionWorld();
      const sharedProps = await buildSharedDishObjectsAndVista(bundle, colliders, quality);
      root.add(sharedProps.group);
      const meadow = new Meadow(terrain, quality);
      root.add(meadow.group);

      const wildlife = new WildlifeSystem(terrain);
      root.add(wildlife.group);

      return {
        trail,
        terrain,
        colliders,
        atmosphere,
        skyline: null,
        wildlife,
        bulletins: sharedProps.bulletins,
        benches: sharedProps.benches,
        sharedManifest: bundle.manifest,
        root,
        setQuality(q: GraphicsQuality) {
          atmosphere.setQuality(q);
          sharedProps.setQuality(q);
          meadow.setQuality(q);
          setAllSharedTextureAnisotropy(anisotropyForQuality(q));
        },
        update(dt, elapsedSeconds, playerX, playerY, playerZ, pacificTime, weather, onHawkCry) {
          atmosphere.update(dt, elapsedSeconds, playerX, playerY, playerZ, pacificTime, weather);
          // Scale atmospheric fog to the real 40km Bay Area vista (clear air ~0.00010, overcast/fog ~0.00028)
          const maxFog =
            weather.condition === 'clear' || weather.condition === 'partly-cloudy' ? 0.00010 : 0.00028;
          atmosphere.fog.density = Math.min(atmosphere.fog.density, maxFog);
          const isWet =
            weather.condition === 'rain' || weather.condition === 'drizzle' || weather.precipMm > 0.1;
          terrain.updateAtmosphereEffects(dt, isWet);
          sharedProps.update(elapsedSeconds, weather.windMph);
          meadow.update(playerX, playerZ, elapsedSeconds, weather);
          wildlife.update(dt, elapsedSeconds, playerX, playerZ, atmosphere.isNightFactor, onHawkCry);

          const blinkOn = Math.sin(elapsedSeconds * 3.1) > 0.15;
          for (const b of sharedProps.beacons) {
            b.visible = atmosphere.isNightFactor > 0.18 ? blinkOn : true;
            const mat = b.material as THREE.MeshBasicMaterial;
            mat.color.setHex(blinkOn ? 0xff3b2f : 0x6b1e19);
          }
        },
        dispose() {
          meadow.dispose();
          sharedProps.dispose();
          terrainGroup.traverse(obj => {
            if (obj instanceof THREE.Mesh) {
              obj.geometry.dispose();
              obj.material.dispose();
            }
          });
          atmosphere.dispose();
          wildlife.dispose();
          scene.remove(root);
        },
      };
    } catch (err) {
      console.warn('[WorldBuilder] Shared Dish bundle unavailable, falling back to procedural:', err);
    }
  }

  // Existing v2.0 procedural path for remaining 11 Bay Area Trails (or fallback)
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

      const isWet =
        weather.condition === 'rain' || weather.condition === 'drizzle' || weather.precipMm > 0.1;
      terrain.updateAtmosphereEffects(dt, isWet);
      foliage.update(elapsedSeconds, weather.windMph);
      wildlife.update(dt, elapsedSeconds, playerX, playerZ, atmosphere.isNightFactor, onHawkCry);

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
