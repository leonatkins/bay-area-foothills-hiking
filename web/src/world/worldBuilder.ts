import * as THREE from 'three';
import { GraphicsQuality, LiveWeatherSnapshot, TrailDefinition, WildlifeSpecies } from '../types';
import { PacificTimeParts } from '../weather/liveWeather';
import { TrailTerrain } from './terrain';
import { RealHeightmapTerrain } from './realTerrain';
import { CollisionWorld } from './colliders';
import { buildProceduralFoliage, FoliageSystem } from './foliage';
import {
  buildLandmarksAndMarkers,
  InteractableBench,
  InteractableBulletin,
} from './landmarks';
import { physicalSky } from './goldenHour';
import { marine } from './marine';
import { featherShadow, vision } from './vision';
import { buildTrailProceduralBrush, hillsideBrush } from './hillsideBrush';
import { enhancePlantMaterial } from './plantGeometry';
import { addMeadow } from './meadow';
import { wind } from './wind';
import { BaySkyline, buildHorizonMountainSkirt } from './skyline';
import { WildlifeSystem } from './wildlife';
import { AircraftAcousticTarget, AirspaceSystem, Vec3Like } from './aircraft';
import {
  buildSharedDishObjectsAndVista,
  DishSharedManifest,
  getSharedTexture,
  loadDishBundle,
  setAllSharedTextureAnisotropy,
} from './sharedAssets';

export interface ActiveTrailWorld {
  trail: TrailDefinition;
  terrain: TrailTerrain;
  colliders: CollisionWorld;
  atmosphere: {
    readonly isNightFactor: number;
    setQuality(q: GraphicsQuality): void;
  };
  skyline: BaySkyline | null;
  wildlife: WildlifeSystem;
  bulletins: InteractableBulletin[];
  benches: InteractableBench[];
  sharedManifest?: DishSharedManifest;
  root: THREE.Group;
  setQuality(quality: GraphicsQuality): void;
  onCameraTeleport?(x: number, y: number, z: number): void;
  getSceneRenderInfo?(): { calls: number; triangles: number; geometries: number; textures: number; programs: number };
  setBinocularsOptical?(v: number): void;
  getLoudestAircraftAudio?(listenerPos: Vec3Like): AircraftAcousticTarget | null;
  render?(scene: THREE.Scene, camera: THREE.PerspectiveCamera, dt: number): void;
  update(
    dt: number,
    elapsedSeconds: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    pacificTime: PacificTimeParts,
    weather: LiveWeatherSnapshot,
    onHawkCry?: (pos?: THREE.Vector3) => void,
    onBirdCall?: (species: WildlifeSpecies, pos: THREE.Vector3) => void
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
    case 'photorealistic':
      return 16;
  }
}

/**
 * Builds an ActiveTrailWorld using the unified flagship photorealistic stack on all 12 Bay Area Trails:
 * - Stanford Dish (`dish-trail`): eroded USGS 1m LiDAR photogrammetry terrain + SDF paving,
 *   46 m Dish + landmarks + triplanar 128 m-culled boulders + 13,997-building 40 km Distant Vista,
 *   physical Rayleigh/Mie sky synced to live Pacific Time with GOES-West satellite/METAR/Open-Meteo
 *   volumetric clouds, topographic marine-layer fog, HDR post-processing (adaptive exposure, contact AO,
 *   cloud shadows, sun shafts, bloom, feathered soft shadows), 4-LOD procedural Coast Live/Blue Oaks
 *   & brush, 3-species California meadow + seasonal wildflowers, wind-blown branch-released oak leaf
 *   litter & dust, sparse live 3D GPS Airspace, and native Bay Area Wildlife + grazing cattle.
 * - All 11 other Bay Area Trails: exact same flagship physical sky, marine-layer fog, HDR vision pass,
 *   feathered shadows, 4-LOD procedural oaks & brush, 3-species wind-blown meadow, biome Redwoods/Ferns/
 *   Boulders + colliders, sparse live 3D GPS Airspace, BaySkyline, and native Wildlife.
 */
export async function buildTrailWorld(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  camera: THREE.PerspectiveCamera,
  trail: TrailDefinition,
  quality: GraphicsQuality
): Promise<ActiveTrailWorld> {
  const root = new THREE.Group();
  root.name = `TrailWorld_${trail.id}`;
  scene.add(root);

  setAllSharedTextureAnisotropy(anisotropyForQuality(quality));

  if (trail.id === 'dish-trail') {
    try {
      const bundle = await loadDishBundle();
      const terrain = new RealHeightmapTerrain(trail, bundle, quality);
      const terrainGroup = terrain.buildMeshes();
      if (terrain.material) featherShadow(terrain.material);
      root.add(terrainGroup);

      // Clear any previous procedural Trail fog/environment so HDR vision pass controls extinction.
      scene.fog = null;
      scene.environment = null;
      scene.background = null;

      const skyRig = physicalSky(bundle.manifest.midElevM, trail.seed, trail.lat, trail.lon);
      skyRig.setQuality(quality);
      skyRig.connect();
      root.add(skyRig.sun, skyRig.sun.target, skyRig.fill, skyRig.sky, skyRig.celestialGroup, skyRig.rainLines);

      const mist = marine(
        bundle.manifest.worldSizeM,
        (x, z) => terrain.meshHeight(x, z),
        bundle.manifest.midElevM
      );
      const hdrVision = vision(renderer, camera, skyRig, mist, quality);

      const colliders = new CollisionWorld();
      const sharedProps = await buildSharedDishObjectsAndVista(bundle, colliders, quality);
      root.add(sharedProps.group);

      enhancePlantMaterial(
        getSharedTexture('common/textures/T_OakBark_Albedo.webp', true, 8),
        getSharedTexture('common/textures/T_OakBark_Normal.webp', false, 8),
        skyRig.lightDirection,
        skyRig.sun.color
      );
      const brush = hillsideBrush(root, bundle, terrain, quality, colliders);
      terrain.setOakCanopyTexture(brush.oakCanopyTex);
      const windSys = wind(root, skyRig, (x, z) => terrain.meshHeight(x, z), brush.sources, quality);
      const meadow = addMeadow(root, terrain, windSys.grass, quality, brush.mask);

      const airspace = new AirspaceSystem(trail.lat, trail.lon, bundle.manifest.midElevM);
      root.add(airspace.group);

      const wildlife = new WildlifeSystem(terrain);
      root.add(wildlife.group);

      const anchorPos = new THREE.Vector3(Infinity, 0, 0);
      const tmpPos = new THREE.Vector3();

      const refreshLocalBatches = (pos: THREE.Vector3, forceShadow = false) => {
        anchorPos.copy(pos);
        brush.trees(pos);
        brush.shrubs(pos);
        meadow.update(pos);
        if (forceShadow) hdrVision.forceAnchor(pos);
        else hdrVision.anchor(pos);
      };

      const startLm = terrain.landmarks[0];
      if (startLm) {
        tmpPos.set(startLm.teleportPos.x, startLm.teleportPos.y, startLm.teleportPos.z);
        refreshLocalBatches(tmpPos, true);
      }

      return {
        trail,
        terrain,
        colliders,
        atmosphere: {
          get isNightFactor() {
            return skyRig.isNightFactor;
          },
          setQuality(q: GraphicsQuality) {
            skyRig.setQuality(q);
            hdrVision.setQuality(q);
          },
        },
        skyline: null,
        wildlife,
        bulletins: sharedProps.bulletins,
        benches: sharedProps.benches,
        sharedManifest: bundle.manifest,
        root,
        setQuality(q: GraphicsQuality) {
          skyRig.setQuality(q);
          hdrVision.setQuality(q);
          sharedProps.setQuality(q);
          brush.setQuality(q);
          windSys.setQuality(q);
          meadow.setQuality(q);
          setAllSharedTextureAnisotropy(anisotropyForQuality(q));
          if (Number.isFinite(anchorPos.x)) {
            refreshLocalBatches(anchorPos, true);
          }
        },
        onCameraTeleport(x: number, y: number, z: number) {
          tmpPos.set(x, y, z);
          refreshLocalBatches(tmpPos, true);
        },
        getSceneRenderInfo: hdrVision.getSceneRenderInfo,
        setBinocularsOptical: hdrVision.setBinocularsOptical,
        getLoudestAircraftAudio: (p) => airspace.getLoudestAcousticTarget(p),
        render(renderScene, _renderCamera, dt) {
          hdrVision.render(renderScene, dt);
        },
        update(dt, elapsedSeconds, playerX, playerY, playerZ, pacificTime, weather, onHawkCry, onBirdCall) {
          tmpPos.set(playerX, playerY, playerZ);
          if (anchorPos.distanceTo(tmpPos) > 4) {
            refreshLocalBatches(tmpPos, false);
          }

          skyRig.update(camera, dt, elapsedSeconds, pacificTime, weather);
          const isWet =
            weather.condition === 'rain' || weather.condition === 'drizzle' || weather.precipMm > 0.1;
          terrain.updateAtmosphereEffects(dt, isWet);
          sharedProps.update(elapsedSeconds, weather.windMph);
          windSys.update(dt, playerX, playerZ, camera, weather.windMph, weather.windDirectionDeg);
          wildlife.update(dt, elapsedSeconds, playerX, playerZ, skyRig.isNightFactor, onHawkCry, onBirdCall);
          airspace.update(dt, elapsedSeconds, tmpPos, skyRig.isNightFactor);

          const blinkOn = Math.sin(elapsedSeconds * 3.1) > 0.15;
          for (const b of sharedProps.beacons) {
            b.visible = skyRig.isNightFactor > 0.18 ? blinkOn : true;
            const mat = b.material as THREE.MeshBasicMaterial;
            mat.color.setHex(blinkOn ? 0xff3b2f : 0x6b1e19);
          }
        },
        dispose() {
          meadow.dispose();
          windSys.dispose();
          brush.dispose();
          sharedProps.dispose();
          terrainGroup.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              obj.geometry?.dispose();
              if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
              else obj.material?.dispose();
            }
          });
          wildlife.dispose();
          airspace.dispose();
          hdrVision.dispose();
          mist.dispose();
          skyRig.dispose();
          scene.fog = null;
          scene.remove(root);
        },
      };
    } catch (err) {
      console.warn('[WorldBuilder] Shared Dish bundle unavailable, falling back to procedural:', err);
    }
  }

  // Unified flagship rendering stack for all 11 other Bay Area Trails (or Dish fallback)
  scene.fog = null;
  scene.environment = null;
  scene.background = null;

  const baseElevM = trail.baseElevationFt * 0.3048;

  const terrain = new TrailTerrain(trail);
  const terrainGroup = terrain.buildMeshes();
  if (terrain.material) featherShadow(terrain.material);
  root.add(terrainGroup);

  const skyRig = physicalSky(baseElevM, trail.seed, trail.lat, trail.lon);
  skyRig.setQuality(quality);
  skyRig.connect();
  root.add(skyRig.sun, skyRig.sun.target, skyRig.fill, skyRig.sky, skyRig.celestialGroup, skyRig.rainLines);

  const mist = marine(
    terrain.worldHalfSize * 2,
    (x, z) => terrain.getHeight(x, z),
    baseElevM
  );
  const hdrVision = vision(renderer, camera, skyRig, mist, quality);

  const skyline = new BaySkyline(trail);
  root.add(skyline.group);

  const horizonSkirt = buildHorizonMountainSkirt(baseElevM, trail.seed);
  root.add(horizonSkirt);

  const colliders = new CollisionWorld();
  const { group: landmarksGroup, bulletins, benches, beacons } = buildLandmarksAndMarkers(
    terrain,
    colliders
  );
  landmarksGroup.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial) featherShadow(m);
      }
    }
  });
  root.add(landmarksGroup);

  enhancePlantMaterial(
    getSharedTexture('common/textures/T_OakBark_Albedo.webp', true, 8),
    getSharedTexture('common/textures/T_OakBark_Normal.webp', false, 8),
    skyRig.lightDirection,
    skyRig.sun.color
  );
  const brush = buildTrailProceduralBrush(root, terrain, colliders, quality);
  const windSys = wind(root, skyRig, (x, z) => terrain.getHeight(x, z), brush.sources, quality);
  const meadow = addMeadow(root, terrain, windSys.grass, quality);

  const foliage: FoliageSystem = buildProceduralFoliage(terrain, quality, colliders, {
    skipOaksAndGrass: true,
  });
  root.add(foliage.group);

  const airspace = new AirspaceSystem(trail.lat, trail.lon, baseElevM);
  root.add(airspace.group);

  const wildlife = new WildlifeSystem(terrain);
  root.add(wildlife.group);

  const anchorPos = new THREE.Vector3(Infinity, 0, 0);
  const tmpPos = new THREE.Vector3();

  const refreshLocalBatches = (pos: THREE.Vector3, forceShadow = false) => {
    anchorPos.copy(pos);
    brush.trees(pos);
    brush.shrubs(pos);
    meadow.update(pos);
    if (forceShadow) hdrVision.forceAnchor(pos);
    else hdrVision.anchor(pos);
  };

  const startLm = terrain.landmarks[0];
  if (startLm) {
    tmpPos.set(startLm.teleportPos.x, startLm.teleportPos.y, startLm.teleportPos.z);
    refreshLocalBatches(tmpPos, true);
  }

  return {
    trail,
    terrain,
    colliders,
    atmosphere: {
      get isNightFactor() {
        return skyRig.isNightFactor;
      },
      setQuality(q: GraphicsQuality) {
        skyRig.setQuality(q);
        hdrVision.setQuality(q);
      },
    },
    skyline,
    wildlife,
    bulletins,
    benches,
    root,
    setQuality(q: GraphicsQuality) {
      skyRig.setQuality(q);
      hdrVision.setQuality(q);
      brush.setQuality(q);
      windSys.setQuality(q);
      meadow.setQuality(q);
      foliage.setQuality(q);
      setAllSharedTextureAnisotropy(anisotropyForQuality(q));
      if (Number.isFinite(anchorPos.x)) {
        refreshLocalBatches(anchorPos, true);
      }
    },
    onCameraTeleport(x: number, y: number, z: number) {
      tmpPos.set(x, y, z);
      refreshLocalBatches(tmpPos, true);
    },
    getSceneRenderInfo: hdrVision.getSceneRenderInfo,
    setBinocularsOptical: hdrVision.setBinocularsOptical,
    getLoudestAircraftAudio: (p) => airspace.getLoudestAcousticTarget(p),
    render(renderScene, _renderCamera, dt) {
      hdrVision.render(renderScene, dt);
    },
    update(dt, elapsedSeconds, playerX, playerY, playerZ, pacificTime, weather, onHawkCry, onBirdCall) {
      tmpPos.set(playerX, playerY, playerZ);
      if (anchorPos.distanceTo(tmpPos) > 4) {
        refreshLocalBatches(tmpPos, false);
      }

      skyRig.update(camera, dt, elapsedSeconds, pacificTime, weather);
      skyline.update(skyRig.isNightFactor);

      const isWet =
        weather.condition === 'rain' || weather.condition === 'drizzle' || weather.precipMm > 0.1;
      terrain.updateAtmosphereEffects(dt, isWet);
      windSys.update(dt, playerX, playerZ, camera, weather.windMph, weather.windDirectionDeg);
      foliage.update(elapsedSeconds, weather.windMph);
      wildlife.update(dt, elapsedSeconds, playerX, playerZ, skyRig.isNightFactor, onHawkCry, onBirdCall);
      airspace.update(dt, elapsedSeconds, tmpPos, skyRig.isNightFactor);

      const blinkOn = Math.sin(elapsedSeconds * 3.1) > 0.15;
      for (const b of beacons) {
        b.visible = skyRig.isNightFactor > 0.18 ? blinkOn : true;
        const mat = b.material as THREE.MeshBasicMaterial;
        mat.color.setHex(blinkOn ? 0xff3b2f : 0x6b1e19);
      }
    },
    dispose() {
      meadow.dispose();
      windSys.dispose();
      brush.dispose();
      foliage.dispose();
      skyline.dispose();
      horizonSkirt.geometry.dispose();
      if (Array.isArray(horizonSkirt.material)) horizonSkirt.material.forEach((m) => m.dispose());
      else horizonSkirt.material.dispose();
      wildlife.dispose();
      airspace.dispose();
      for (const grp of [terrainGroup, landmarksGroup]) {
        grp.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry?.dispose();
            if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
            else obj.material?.dispose();
          }
        });
      }
      hdrVision.dispose();
      mist.dispose();
      skyRig.dispose();
      scene.fog = null;
      scene.remove(root);
    },
  };
}
