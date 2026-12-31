import * as THREE from 'three';
import { GraphicsQuality, LiveWeatherSnapshot, TrailDefinition } from '../types';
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
import { AtmosphereSystem } from './atmosphere';
import { physicalSky } from './goldenHour';
import { marine } from './marine';
import { featherShadow, vision } from './vision';
import { hillsideBrush } from './hillsideBrush';
import { addMeadow } from './meadow';
import { wind } from './wind';
import { syncPlantAtmosphere } from './plantGeometry';
import { AircraftSystem, type AudibleAircraftInfo } from './aircraft';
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
  setBinocularOptics?(strength: number): void;
  onCameraTeleport?(x: number, y: number, z: number): void;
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
    onAircraftAudio?: (info: AudibleAircraftInfo | null) => void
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

function createDynamicSkyEnv(renderer: THREE.WebGLRenderer) {
  const width = 64;
  const height = 32;
  const data = new Uint8Array(width * height * 4);
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;

  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT: THREE.WebGLRenderTarget | null = null;
  let lastSunElevDeg = NaN;
  let lastNight = NaN;
  let lastCloudPct = NaN;

  const cZenithDay = new THREE.Color(0x4a7fc4);
  const cZenithGolden = new THREE.Color(0x3a5482);
  const cZenithNight = new THREE.Color(0x0a1122);
  const cHorizonDay = new THREE.Color(0xc8d8ea);
  const cHorizonGolden = new THREE.Color(0xefb27d);
  const cHorizonNight = new THREE.Color(0x162238);
  const cCloudZenith = new THREE.Color(0x9ca7b4);
  const cCloudHorizon = new THREE.Color(0xbec6cf);
  const cGroundDay = new THREE.Color(0x554c38);
  const cGroundNight = new THREE.Color(0x0e1116);
  const cSunGlow = new THREE.Color(0xffd7a6);

  const cZenith = new THREE.Color();
  const cHorizon = new THREE.Color();
  const cGround = new THREE.Color();
  const cPixel = new THREE.Color();
  const srgbOut = { r: 0, g: 0, b: 0 };

  function update(
    scene: THREE.Scene,
    sunDir: THREE.Vector3,
    isNightFactor: number,
    cloudCoverPct: number
  ): void {
    const sunElevDeg = THREE.MathUtils.radToDeg(
      Math.asin(THREE.MathUtils.clamp(sunDir.y, -1, 1))
    );
    const clampedCloud = THREE.MathUtils.clamp(cloudCoverPct, 0, 100);

    const needsRefresh =
      !envRT ||
      Math.abs(sunElevDeg - lastSunElevDeg) > 5 ||
      Math.abs(isNightFactor - lastNight) > 0.12 ||
      Math.abs(clampedCloud - lastCloudPct) > 18;

    if (needsRefresh) {
      lastSunElevDeg = sunElevDeg;
      lastNight = isNightFactor;
      lastCloudPct = clampedCloud;

      const golden =
        (1 - THREE.MathUtils.smoothstep(sunElevDeg, 4, 24)) * (1 - isNightFactor);
      const cloudFrac = clampedCloud / 100;

      cZenith
        .copy(cZenithDay)
        .lerp(cZenithGolden, golden * 0.72)
        .lerp(cCloudZenith, cloudFrac * 0.65)
        .lerp(cZenithNight, isNightFactor);
      cHorizon
        .copy(cHorizonDay)
        .lerp(cHorizonGolden, golden * 0.85)
        .lerp(cCloudHorizon, cloudFrac * 0.6)
        .lerp(cHorizonNight, isNightFactor);
      cGround.copy(cGroundDay).lerp(cGroundNight, isNightFactor);

      const glowStrength = (1 - cloudFrac * 0.75) * (1 - isNightFactor) * (0.28 + 0.42 * golden);

      for (let iy = 0; iy < height; iy++) {
        // Three.js DataTexture default flipY=false: v=0 -> dir.y=-1 (nadir), v=1 -> dir.y=+1 (zenith)
        const v = (iy + 0.5) / height;
        const elev = (v - 0.5) * Math.PI;
        const dy = Math.sin(elev);
        const cosElev = Math.cos(elev);

        for (let ix = 0; ix < width; ix++) {
          const u = (ix + 0.5) / width;
          const phi = (u - 0.5) * Math.PI * 2;
          const dx = cosElev * Math.cos(phi);
          const dz = cosElev * Math.sin(phi);

          if (dy >= 0) {
            const t = Math.pow(dy, 0.55);
            cPixel.copy(cHorizon).lerp(cZenith, t);
          } else {
            const t = Math.min(1, Math.pow(-dy, 0.42) * 1.15);
            cPixel.copy(cHorizon).lerp(cGround, t);
          }

          if (glowStrength > 0.005) {
            const sunDot = Math.max(0, dx * sunDir.x + dy * sunDir.y + dz * sunDir.z);
            const lobe = Math.pow(sunDot, 10) * glowStrength;
            cPixel.r += cSunGlow.r * lobe;
            cPixel.g += cSunGlow.g * lobe;
            cPixel.b += cSunGlow.b * lobe;
          }

          cPixel.getRGB(srgbOut, THREE.SRGBColorSpace);
          const idx = (iy * width + ix) * 4;
          data[idx] = Math.min(255, Math.max(0, Math.round(srgbOut.r * 255)));
          data[idx + 1] = Math.min(255, Math.max(0, Math.round(srgbOut.g * 255)));
          data[idx + 2] = Math.min(255, Math.max(0, Math.round(srgbOut.b * 255)));
          data[idx + 3] = 255;
        }
      }

      tex.needsUpdate = true;
      const nextRT = pmrem.fromEquirectangular(tex);
      if (envRT) envRT.dispose();
      envRT = nextRT;
      scene.environment = envRT.texture;
    }

    scene.environmentIntensity = THREE.MathUtils.lerp(0.48, 0.14, isNightFactor);
  }

  function dispose(scene: THREE.Scene): void {
    if (envRT) {
      envRT.dispose();
      envRT = null;
    }
    tex.dispose();
    pmrem.dispose();
    scene.environment = null;
  }

  return { update, dispose };
}

/**
 * Builds an ActiveTrailWorld.
 * - For Stanford Dish (`dish-trail`): unified hybrid pipeline combining eroded USGS LiDAR
 *   photogrammetry terrain + SDF paving, 46 m Dish + landmarks + triplanar 128 m-culled boulders
 *   + 13,997-building 40 km Distant Vista, physical Rayleigh/Mie sky synced to live Pacific Time
 *   with GOES-West satellite/METAR/Open-Meteo volumetric clouds, topographic marine-layer fog,
 *   HDR post-processing (adaptive exposure, contact AO, cloud shadows, sun shafts, bloom, feathered
 *   soft shadows), 4-LOD procedural Coast Live/Blue Oaks & brush, 3-species California meadow +
 *   seasonal wildflowers, and wind-blown branch-released oak leaf litter & dust.
 * - For the other 11 Trails: runs the existing v2.0 procedural generator seamlessly until Milestone 6.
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
      const terrain = new RealHeightmapTerrain(trail, bundle);
      const terrainGroup = terrain.buildMeshes();
      terrain.setQuality(quality);
      if (terrain.material) featherShadow(terrain.material);
      root.add(terrainGroup);

      // Clear any previous procedural Trail fog/environment so HDR vision pass controls extinction.
      scene.fog = null;
      scene.environment = null;
      scene.background = null;

      const skyRig = physicalSky(bundle.manifest.midElevM, trail.seed);
      skyRig.setQuality(quality);
      skyRig.connect();
      root.add(skyRig.sun, skyRig.sun.target, skyRig.fill, skyRig.sky, skyRig.celestialGroup, skyRig.rainLines);

      const dynamicEnv = createDynamicSkyEnv(renderer);
      dynamicEnv.update(scene, skyRig.direction, skyRig.isNightFactor, 20);

      const mist = marine(
        bundle.manifest.worldSizeM,
        (x, z) => terrain.meshHeight(x, z),
        bundle.manifest.midElevM
      );
      const hdrVision = vision(renderer, camera, skyRig, mist, quality);

      const colliders = new CollisionWorld();
      const sharedProps = await buildSharedDishObjectsAndVista(bundle, colliders, quality);
      root.add(sharedProps.group);

      const brush = hillsideBrush(root, bundle, terrain, quality);
      const windSys = wind(root, skyRig, (x, z) => terrain.meshHeight(x, z), brush.sources, quality);
      const meadow = addMeadow(root, terrain, windSys.grass, quality, brush.mask);
      windSys.setMeadowFar(meadow.getMaxDist());

      const wildlife = new WildlifeSystem(terrain);
      root.add(wildlife.group);

      const aircraft = new AircraftSystem();
      root.add(aircraft.group);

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
          terrain.setQuality(q);
          skyRig.setQuality(q);
          hdrVision.setQuality(q);
          sharedProps.setQuality(q);
          brush.setQuality(q);
          windSys.setQuality(q);
          meadow.setQuality(q);
          windSys.setMeadowFar(meadow.getMaxDist());
          setAllSharedTextureAnisotropy(anisotropyForQuality(q));
          if (Number.isFinite(anchorPos.x)) {
            refreshLocalBatches(anchorPos, true);
          }
        },
        setBinocularOptics(strength: number) {
          hdrVision.setBinocularOptics(strength);
        },
        onCameraTeleport(x: number, y: number, z: number) {
          tmpPos.set(x, y, z);
          refreshLocalBatches(tmpPos, true);
        },
        render(renderScene, _renderCamera, dt) {
          hdrVision.render(renderScene, dt);
        },
        update(
          dt,
          elapsedSeconds,
          playerX,
          playerY,
          playerZ,
          pacificTime,
          weather,
          onHawkCry,
          onAircraftAudio
        ) {
          tmpPos.set(playerX, playerY, playerZ);
          if (anchorPos.distanceTo(tmpPos) > 4) {
            refreshLocalBatches(tmpPos, false);
          }

          skyRig.update(camera, dt, elapsedSeconds, pacificTime, weather);
          dynamicEnv.update(scene, skyRig.direction, skyRig.isNightFactor, weather.cloudCoverPct);
          const isWet =
            weather.condition === 'rain' || weather.condition === 'drizzle' || weather.precipMm > 0.1;
          terrain.updateAtmosphereEffects(dt, isWet);
          sharedProps.update(
            elapsedSeconds,
            weather.windMph,
            skyRig.isNightFactor,
            skyRig.lightDirection,
            skyRig.sun.color
          );
          syncPlantAtmosphere(
            skyRig.lightDirection,
            skyRig.sun.color,
            elapsedSeconds,
            Math.min(1.6, weather.windMph / 12)
          );
          windSys.update(dt, playerX, playerZ, camera, weather.windMph, weather.windDirectionDeg);
          wildlife.update(dt, elapsedSeconds, playerX, playerZ, skyRig.isNightFactor, onHawkCry);
          const audible = aircraft.update(dt, elapsedSeconds, camera.position, skyRig.isNightFactor);
          onAircraftAudio?.(audible);

          const blinkOn = Math.sin(elapsedSeconds * 3.1) > 0.15;
          for (const b of sharedProps.beacons) {
            b.visible = skyRig.isNightFactor > 0.18 ? blinkOn : true;
            const mat = b.material as THREE.MeshBasicMaterial;
            mat.color.setHex(blinkOn ? 0xff3b2f : 0x6b1e19);
          }
        },
        dispose() {
          aircraft.dispose();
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
          hdrVision.dispose();
          mist.dispose();
          dynamicEnv.dispose(scene);
          skyRig.dispose();
          scene.fog = null;
          scene.environment = null;
          scene.remove(root);
        },
      };
    } catch (err) {
      console.warn('[WorldBuilder] Shared Dish bundle unavailable, falling back to procedural:', err);
    }
  }

  // Existing v2.0 procedural path for remaining 11 Bay Area Trails (or fallback)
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

  const aircraft = new AircraftSystem();
  root.add(aircraft.group);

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
    update(
      dt,
      elapsedSeconds,
      playerX,
      playerY,
      playerZ,
      pacificTime,
      weather,
      onHawkCry,
      onAircraftAudio
    ) {
      atmosphere.update(dt, elapsedSeconds, playerX, playerY, playerZ, pacificTime, weather);
      skyline.update(atmosphere.isNightFactor);

      const isWet =
        weather.condition === 'rain' || weather.condition === 'drizzle' || weather.precipMm > 0.1;
      terrain.updateAtmosphereEffects(dt, isWet);
      foliage.update(elapsedSeconds, weather.windMph);
      wildlife.update(dt, elapsedSeconds, playerX, playerZ, atmosphere.isNightFactor, onHawkCry);
      onAircraftAudio?.(aircraft.update(dt, elapsedSeconds, camera.position, atmosphere.isNightFactor));

      const blinkOn = Math.sin(elapsedSeconds * 3.1) > 0.15;
      for (const b of beacons) {
        b.visible = atmosphere.isNightFactor > 0.18 ? blinkOn : true;
        const mat = b.material as THREE.MeshBasicMaterial;
        mat.color.setHex(blinkOn ? 0xff3b2f : 0x6b1e19);
      }
    },
    dispose() {
      aircraft.dispose();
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
