import './styles/main.css';
import * as THREE from 'three';
import { BAY_AREA_TRAILS } from './trails/trailData';
import {
  ActionPromptItem,
  DiegeticMode,
  GraphicsQuality,
  LiveWeatherSnapshot,
  ResolvedLandmark,
  TrailDefinition,
} from './types';
import { ActiveTrailWorld, buildTrailWorld } from './world/worldBuilder';
import {
  dayOfYear,
  findGoldenHourDecimalHours,
  findSolarNoonDecimalHours,
} from './world/ephemeris';
import { FirstPersonController } from './player/firstPersonController';
import { ProgressionManager } from './game/progression';
import { hasSavedQualityPreference } from './game/storage';
import { probeHardware } from './render/hardwareProbe';
import { WeatherAndClockSystem } from './weather/liveWeather';
import { SoundscapeAudio } from './audio/soundscape';
import { HandRig } from './diegetic/handRig';
import { Backpack3D, BackpackHoverInfo } from './diegetic/backpack';
import { MapPointedDestination, PaperMaps3D } from './diegetic/paperMaps';
import { TravelCutscene } from './diegetic/travelCutscene';
import { Journal3D, JournalPrefAction } from './diegetic/journal3d';
import { Watch3D } from './diegetic/watch3d';
import { ForecastSheet3D } from './diegetic/forecastSheet3d';
import {
  BrassCompass3D,
  computeMagneticDeclinationDeg,
  FieldCamera3D,
} from './diegetic/gear3d';
import { Binoculars3D } from './diegetic/binoculars3d';
import { ActionPromptUI } from './ui/actionPrompt';
import { InteractableBench, InteractableBulletin } from './world/landmarks';
import { SpottedWildlifeTarget } from './world/wildlife';
import { HardwareProbeResult } from './types';

class BayAreaHikingApp {
  private readonly viewport = document.getElementById('viewport')!;
  private readonly binoVignetteEl = document.getElementById('binoculars-vignette')!;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controller: FirstPersonController;
  private readonly progression: ProgressionManager;
  private readonly weatherClock: WeatherAndClockSystem;
  private readonly audio: SoundscapeAudio;
  private readonly promptUI: ActionPromptUI;

  // Diegetic 3D In-Hand Gear & Paper
  private readonly handRig: HandRig;
  private readonly backpack: Backpack3D;
  private readonly paperMaps: PaperMaps3D;
  private readonly cutscene: TravelCutscene;
  private readonly journal: Journal3D;
  private readonly watch: Watch3D;
  private readonly forecastSheet: ForecastSheet3D;
  private readonly compass: BrassCompass3D;
  private readonly fieldCamera: FieldCamera3D;
  private readonly binoculars: Binoculars3D;

  private activeWorld: ActiveTrailWorld | null = null;
  private currentWeather: LiveWeatherSnapshot;
  private mode: DiegeticMode = 'hiking';
  private hardwareProbe: HardwareProbeResult | null = null;

  // Pointer NDC for physical 3D hand / finger hovering over Backpack, Paper Maps, Journal
  private readonly pointerNDC = new THREE.Vector2(0, 0);
  private hoveredPackItem: BackpackHoverInfo | null = null;
  private pointedMapDest: MapPointedDestination | null = null;
  private hoveredJournalPref: JournalPrefAction | null = null;

  // World proximity targets
  private nearbyBulletin: InteractableBulletin | null = null;
  private nearbyBench: InteractableBench | null = null;
  private recordableLandmark: ResolvedLandmark | null = null;
  private spottedWildlife: SpottedWildlifeTarget | null = null;
  private isRestingOnBench = false;
  private checkingWatchOnBench = false;
  private qaBinoOverlay = false;

  private readonly clock = new THREE.Clock();
  private readonly frustum = new THREE.Frustum();
  private readonly projMatrix = new THREE.Matrix4();
  private readonly audioCamPos = new THREE.Vector3();
  private readonly audioCamFwd = new THREE.Vector3();
  private readonly audioCamUp = new THREE.Vector3();

  constructor() {
    this.progression = new ProgressionManager();
    this.weatherClock = new WeatherAndClockSystem();
    this.audio = new SoundscapeAudio();
    this.promptUI = new ActionPromptUI();

    const prefs = this.progression.getPreferences();
    this.audio.setPreferences(prefs.masterVolume, prefs.muted);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.applyRendererQuality(prefs.quality);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.viewport.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    // Extended far plane (62km) so the 46km Diablo Range Distant Vista & 56km sky dome never clip!
    this.camera = new THREE.PerspectiveCamera(66, window.innerWidth / window.innerHeight, 0.12, 62000);
    // Add camera to scene so diegetic 3D gear attached to HandRig receives real scene lighting!
    this.scene.add(this.camera);

    this.controller = new FirstPersonController(this.camera, this.renderer.domElement, {
      onFootstep: (surface, isJogging, wet) => {
        this.audio.playFootstep(surface, isJogging, wet);
      },
      onWalkStep: (deltaMeters, deltaMiles, elevFt, dt) => {
        this.progression.onWalkStep(deltaMeters, deltaMiles, elevFt, dt);
      },
      onUphillExertion: (intensity) => {
        this.audio.playUphillBreath(intensity);
      },
    });
    this.controller.setSensitivity(prefs.mouseSensitivity, prefs.invertY);

    // Assemble diegetic 3D hand rig & physical items
    this.handRig = new HandRig(this.camera);
    this.backpack = new Backpack3D();
    this.paperMaps = new PaperMaps3D();
    this.cutscene = new TravelCutscene();
    this.journal = new Journal3D(
      (patch) => {
        this.progression.updatePreferences(patch);
        this.applyPreferences();
        this.audio.playPencilScratch();
        this.journal.renderSpread(this.progression.getData());
      },
      () => {
        this.progression.resetProgressKeepPrefs();
        this.audio.playPaperRustle();
        this.journal.renderSpread(this.progression.getData());
        this.promptUI.showSubtleNote('Journal entries erased');
      }
    );
    this.watch = new Watch3D();
    this.forecastSheet = new ForecastSheet3D();
    this.compass = new BrassCompass3D();
    this.fieldCamera = new FieldCamera3D();
    this.binoculars = new Binoculars3D();

    this.handRig.root.add(
      this.backpack.group,
      this.paperMaps.group,
      this.journal.group,
      this.watch.group,
      this.forecastSheet.group,
      this.compass.group,
      this.fieldCamera.group,
      this.binoculars.group
    );

    const hasSavedQ = hasSavedQualityPreference();
    void probeHardware(this.renderer.getContext()).then((probe) => {
      this.hardwareProbe = probe;
      this.journal.setHardwareProbe(probe);
      if (!hasSavedQ && this.progression.getPreferences().quality !== probe.highestRecommended) {
        this.progression.updatePreferences({ quality: probe.highestRecommended });
        this.applyPreferences();
      }
    });

    // Load default starting trail: Stanford Dish Loop
    const startTrail = BAY_AREA_TRAILS[0];
    this.compass.setDeclinationDeg(computeMagneticDeclinationDeg(startTrail.lat, startTrail.lon));
    this.currentWeather = this.weatherClock.getWeatherImmediate(startTrail);
    this.forecastSheet.setSheet(this.weatherClock.getCarriedForecast(startTrail));
    const urlShot = new URLSearchParams(window.location.search).get('shot');
    void this.loadTrail(startTrail).then(() => {
      if (urlShot) {
        (window as unknown as { __HIKING_QA__?: { snapToShot(id: string): boolean } }).__HIKING_QA__?.snapToShot(urlShot);
      }
    });

    // Expose clean QA verification hook for side-by-side Desktop vs Browser GPS camera matching
    (window as unknown as Record<string, unknown>).__HIKING_QA__ = {
      isReady: () => Boolean(this.activeWorld),
      getManifest: () => this.activeWorld?.sharedManifest ?? null,
      getHardwareProbe: () => this.hardwareProbe,
      getQuality: () => this.progression.getPreferences().quality,
      getRenderInfo: () =>
        this.activeWorld?.getSceneRenderInfo?.() ?? {
          calls: this.renderer.info.render.calls,
          triangles: this.renderer.info.render.triangles,
          geometries: this.renderer.info.memory.geometries,
          textures: this.renderer.info.memory.textures,
          programs: this.renderer.info.programs?.length ?? 0,
        },
      setQuality: (q: GraphicsQuality) => {
        this.progression.updatePreferences({ quality: q });
        this.applyPreferences();
      },
      setPose: (
        east: number,
        north: number,
        z: number,
        lookEast: number,
        lookNorth: number,
        lookZ: number,
        fovDeg = 64
      ) => {
        const camX = east;
        const camZ = -north;
        const lookX = lookEast;
        const lookZWorld = -lookNorth;
        const dx = lookX - camX;
        const dz = lookZWorld - camZ;
        const horiz = Math.max(0.01, Math.hypot(dx, dz));
        const pitch = Math.atan2(lookZ - z, horiz);
        this.controller.teleportToPoint(camX, camZ, dx / horiz, dz / horiz, pitch);
        this.camera.position.set(camX, z, camZ);
        this.camera.lookAt(lookX, lookZ, lookZWorld);
        this.controller.setZoomFov(fovDeg);
        this.camera.fov = fovDeg;
        this.camera.updateProjectionMatrix();
        this.activeWorld?.onCameraTeleport?.(camX, z, camZ);
      },
      setMode: (m: DiegeticMode) => this.setMode(m),
      setDaytimeHours: (hours: number) => {
        const now = this.weatherClock.getPacificTime();
        this.weatherClock.advanceBenchTime((hours - now.decimalHours) * 60);
        const isDark = hours < 6.5 || hours > 18.2;
        if (hours >= 7 && hours <= 17.5) this.handRig.setHeadlamp(false, false);
        else if (this.handRig.isHeadlampOn()) this.handRig.setHeadlamp(true, isDark);
      },
      snapToShot: (shotId: string) => {
        const shots = this.activeWorld?.sharedManifest?.verificationShots;
        const s = shots?.find((x) => x.id === shotId);
        if (!s) return false;
        this.setMode('hiking');
        this.handRig.setHeadlamp(false, false);
        // Set calendar-exact Pacific Time via ephemeris (4.8° golden hour or bright post-noon)
        const activeTrail = this.activeWorld?.trail ?? BAY_AREA_TRAILS[0];
        const doy = dayOfYear(new Date());
        const targetH =
          s.sunPitchDeg > -18
            ? findGoldenHourDecimalHours(activeTrail.lat, activeTrail.lon, doy, 4.8)
            : findSolarNoonDecimalHours(activeTrail.lat, activeTrail.lon, doy) + 1.25;
        const now = this.weatherClock.getPacificTime();
        this.weatherClock.advanceBenchTime((targetH - now.decimalHours) * 60);

        const camX = s.east;
        const camZ = -s.north;
        const lookX = s.lookEast;
        const lookZ = -s.lookNorth;
        const dx = lookX - camX;
        const dz = lookZ - camZ;
        const dy = s.lookZ - s.z;
        const horiz = Math.max(0.01, Math.hypot(dx, dz));
        const pitch = Math.atan2(dy, horiz);

        this.controller.teleportToPoint(camX, camZ, dx / horiz, dz / horiz, pitch);
        // Override exact eye height / FOV for exact 1:1 camera match (including 18-deg Binoculars zoom!)
        this.camera.position.set(camX, s.z, camZ);
        this.camera.lookAt(lookX, s.lookZ, lookZ);
        this.controller.setZoomFov(s.fovDeg);
        this.camera.fov = s.fovDeg;
        this.camera.updateProjectionMatrix();
        this.activeWorld?.update(
          0.016,
          this.clock.elapsedTime,
          camX,
          s.z,
          camZ,
          this.weatherClock.getPacificTime(),
          this.currentWeather
        );
        this.activeWorld?.onCameraTeleport?.(camX, s.z, camZ);
        this.qaBinoOverlay = s.fovDeg <= 22;
        this.activeWorld?.setBinocularsOptical?.(this.qaBinoOverlay ? 1 : 0);
        if (s.fovDeg <= 22) {
          this.binoVignetteEl.classList.remove('hidden');
          this.binoVignetteEl.style.opacity = '1';
        } else {
          this.binoVignetteEl.classList.add('hidden');
          this.binoVignetteEl.style.opacity = '0';
        }
        return true;
      },
      loadTrailById: async (id: string) => {
        const t = BAY_AREA_TRAILS.find((x) => x.id === id);
        if (!t) return false;
        this.setMode('hiking');
        this.paperMaps.update(1);
        this.journal.update(1);
        this.backpack.update(1);
        this.handRig.pointerHand.hide();
        await this.loadTrail(t);
        return true;
      },
    };

    // Realistic touch: if starting a hike after sunset / before dawn, start with Headlamp switched on
    const initTime = this.weatherClock.getPacificTime();
    if (initTime.decimalHours < 6.5 || initTime.decimalHours > 18.2) {
      this.handRig.setHeadlamp(true, true);
    }

    this.bindInputs();
    window.addEventListener('resize', () => this.onResize());

    this.animate();
  }

  private applyRendererQuality(quality: GraphicsQuality): void {
    const maxPr =
      quality === 'photorealistic'
        ? 2.0
        : quality === 'ultra'
        ? 1.75
        : quality === 'high'
        ? 1.5
        : quality === 'medium'
        ? 1.25
        : quality === 'low'
        ? 1.0
        : 0.85;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxPr));
  }

  private applyPreferences(): void {
    const prefs = this.progression.getPreferences();
    this.applyRendererQuality(prefs.quality);
    this.controller.setSensitivity(prefs.mouseSensitivity, prefs.invertY);
    this.audio.setPreferences(prefs.masterVolume, prefs.muted);
    this.activeWorld?.setQuality(prefs.quality);
  }

  private loadSeq = 0;

  private async loadTrail(trail: TrailDefinition): Promise<void> {
    const seq = ++this.loadSeq;
    if (this.activeWorld) {
      this.audio.updateAircraftAudio(null);
      this.controller.setDynamicCollider(null);
      this.activeWorld.dispose();
      this.activeWorld = null;
    }

    this.compass.setDeclinationDeg(computeMagneticDeclinationDeg(trail.lat, trail.lon));
    const prefs = this.progression.getPreferences();
    const world = await buildTrailWorld(this.scene, this.renderer, this.camera, trail, prefs.quality);
    if (seq !== this.loadSeq) {
      world.dispose();
      return;
    }
    this.activeWorld = world;
    this.controller.setTerrain(world.terrain, world.colliders);
    this.controller.setDynamicCollider((x, z, r) => world.wildlife.resolveDynamicCollision(x, z, r));
    this.paperMaps.setTrailTerrain(world.terrain);

    // Sync Trail Bulletin physical paper stacks with persisted state
    for (const b of world.bulletins) {
      b.paperStackMesh.visible = this.weatherClock.hasBulletinSheet(b.id);
    }

    const trailhead = world.terrain.landmarks[0];
    if (trailhead) {
      this.progression.onTrailLoaded(trail, trailhead.def.id);
      this.controller.teleportToPoint(
        trailhead.teleportPos.x,
        trailhead.teleportPos.z,
        trailhead.tangent.x,
        trailhead.tangent.z,
        -0.03
      );
      world.onCameraTeleport?.(
        trailhead.teleportPos.x,
        trailhead.teleportPos.y,
        trailhead.teleportPos.z
      );
    }

    // Sync real-time Bay Area weather for this trail!
    this.currentWeather = this.weatherClock.getWeatherImmediate(trail);
    this.weatherClock.fetchLiveWeather(trail).then((live) => {
      if (this.activeWorld?.trail.id === trail.id) {
        this.currentWeather = live;
      }
    });
  }

  private setMode(next: DiegeticMode): void {
    if (this.mode === 'cutscene' && next !== 'hiking') return;
    if (this.checkingWatchOnBench && next === 'hiking') next = 'bench';
    const seated = this.mode === 'bench' || this.checkingWatchOnBench;
    this.checkingWatchOnBench = seated && next === 'watch';
    if (seated && next !== 'bench' && next !== 'watch') {
      this.controller.standUpFromBench();
      this.isRestingOnBench = false;
    }

    const prev = this.mode;
    this.mode = next;

    // Close / stow all physical items before opening the next one
    this.backpack.setOpen(next === 'backpack');
    this.paperMaps.setOpen(
      next === 'trail-map' || next === 'regional-map',
      next === 'regional-map' ? 'regional' : next === 'trail-map' ? 'trail' : undefined
    );
    this.journal.setOpen(next === 'journal', this.progression.getData());
    this.watch.setRaised(next === 'watch');
    this.forecastSheet.setOpen(next === 'forecast');
    this.compass.setHeld(next === 'compass');
    this.fieldCamera.setHeld(next === 'camera');
    this.binoculars.setRaised(next === 'binoculars');
    this.qaBinoOverlay = false;
    this.renderer.toneMappingExposure =
      next === 'camera' ? Math.pow(2, this.fieldCamera.getExposureEv() * 0.28) : 1.0;

    // Binoculars optical zoom/eyecup mask ramps smoothly in animate() as barrels raise to eyes!
    if (next !== 'binoculars') {
      this.controller.setBinocularSway(0);
    }

    // Pointer / movement control mode per diegetic state
    const usesFingerPointer =
      next === 'backpack' || next === 'trail-map' || next === 'regional-map' || next === 'journal';
    if (usesFingerPointer) {
      this.controller.setControlMode(false, false);
    } else if (next === 'bench' || this.checkingWatchOnBench) {
      this.controller.setControlMode(false, true);
    } else if (next === 'cutscene') {
      this.controller.setControlMode(false, false);
      this.handRig.pointerHand.hide();
    } else {
      // Hiking, Watch, Forecast, Compass, Binoculars, Camera: full movement & first-person look!
      this.controller.setControlMode(true, true);
      this.handRig.pointerHand.hide();
    }

    // Diegetic foley sound cues
    if (prev !== next) {
      if (next === 'trail-map' || next === 'regional-map' || next === 'forecast' || next === 'journal') {
        this.audio.playPaperRustle();
      } else if (next === 'backpack') {
        this.audio.playClick(540);
      } else if (next === 'compass' || next === 'binoculars' || next === 'camera') {
        this.audio.playClick(760);
      }
    }
  }

  private triggerFastTravel(dest: MapPointedDestination): void {
    if (this.cutscene.isActive() || !this.activeWorld) return;
    const snap = this.controller.getSnapshot();
    this.audio.playPaperRustle();
    this.setMode('cutscene');

    if (dest.trail) {
      const startTrail = this.activeWorld.trail;
      const endTrail = dest.trail;
      this.cutscene.start(
        {
          kind: 'cross-trail',
          startTrail,
          endTrail,
          startPos: new THREE.Vector3(snap.x, snap.y, snap.z),
          startYaw: snap.yaw,
        },
        () => {
          void this.loadTrail(endTrail).then(() => {
            this.progression.onFastTravel(endTrail.landmarks[0]?.id ?? null);
            const newSnap = this.controller.getSnapshot();
            this.cutscene.setCrossTrailArrival(
              new THREE.Vector3(newSnap.x, newSnap.y, newSnap.z),
              newSnap.yaw
            );
          });
        },
        () => {
          this.setMode('hiking');
        }
      );
    } else if (dest.landmark) {
      const startLabel = snap.nearestLandmark?.def.name ?? this.activeWorld.trail.shortName;
      const lm = dest.landmark;
      this.cutscene.start(
        {
          kind: 'same-trail',
          terrain: this.activeWorld.terrain,
          startLabel,
          startX: snap.x,
          startZ: snap.z,
          startYaw: snap.yaw,
          destLandmark: lm,
        },
        () => {
          this.controller.teleportToLandmark(lm);
          this.progression.onFastTravel(lm.def.id);
          this.activeWorld?.onCameraTeleport?.(lm.teleportPos.x, lm.teleportPos.y, lm.teleportPos.z);
        },
        () => {
          this.setMode('hiking');
        }
      );
    }
  }

  private isPacificDarkNow(): boolean {
    const pt = this.weatherClock.getPacificTime();
    return pt.decimalHours < 6.5 || pt.decimalHours > 18.2;
  }

  private snapCameraInstantPrint(alsoDownloadPng: boolean): void {
    if (!this.activeWorld) return;
    this.audio.playCameraShutter();

    const snap = this.controller.getSnapshot();
    const nearbyLandmarkLabel =
      snap.nearestLandmark && snap.nearestLandmarkDistMeters < 45
        ? snap.nearestLandmark.def.name
        : undefined;

    if (alsoDownloadPng) {
      this.fieldCamera.snapPhoto(
        this.renderer,
        this.scene,
        this.camera,
        this.activeWorld.trail.id,
        () => this.renderScene(0)
      );
    }

    // Render one unobstructed frame (camera hidden) right before capturing instant print from WebGL canvas
    this.fieldCamera.group.visible = false;
    this.renderScene(0);
    const print = this.fieldCamera.snapInstantPrint(
      this.renderer.domElement,
      this.activeWorld.trail.name,
      nearbyLandmarkLabel
    );
    this.journal.addInstantPrint({
      trailId: this.activeWorld.trail.id,
      trailName: this.activeWorld.trail.name,
      caption: print.caption,
      dataUrl: print.dataUrl,
      timestampIso: print.timestampIso,
    });
  }

  private handleInteractAction(): void {
    if (!this.activeWorld) return;

    // 1. Binoculars wildlife spotting -> Record in Journal
    if (this.mode === 'binoculars' && this.spottedWildlife) {
      const isNew = this.progression.recordWildlife(
        this.spottedWildlife.species,
        this.activeWorld.trail.shortName
      );
      this.audio.playPencilScratch();
      this.promptUI.showSubtleNote(
        isNew
          ? `Recorded ${this.spottedWildlife.displayName} in Journal`
          : `Noted ${this.spottedWildlife.displayName} sighting`
      );
      return;
    }

    // 2. Camera -> Snap instant print + PNG export (preserves E-key PNG download & mounts developing Polaroid)
    if (this.mode === 'camera') {
      this.snapCameraInstantPrint(true);
      return;
    }

    // 3. Bench -> Stand up
    if (this.mode === 'bench') {
      this.setMode('hiking');
      return;
    }

    if (this.mode !== 'hiking') return;

    // 4. Take Updated Weather Forecast from Trail Bulletin
    if (this.nearbyBulletin && this.weatherClock.hasBulletinSheet(this.nearbyBulletin.id)) {
      const fresh = this.weatherClock.takeForecastFromBulletin(
        this.nearbyBulletin.id,
        this.activeWorld.trail
      );
      if (fresh) {
        this.nearbyBulletin.paperStackMesh.visible = false;
        this.forecastSheet.setSheet(fresh);
        this.audio.playPaperRustle();
        this.promptUI.showSubtleNote(`Took updated forecast (${fresh.issuedLabel})`);
        this.setMode('forecast');
      }
      return;
    }

    // 5. Sit on Trail Bench
    if (this.nearbyBench) {
      this.controller.sitOnBench(
        this.nearbyBench.seatPosition,
        this.nearbyBench.lookDirX,
        this.nearbyBench.lookDirZ
      );
      this.setMode('bench');
      return;
    }

    // 6. Record Landmark in Field Journal
    if (this.recordableLandmark) {
      const tier = this.progression.recordLandmark(
        this.activeWorld.trail.id,
        this.recordableLandmark
      );
      this.audio.playPencilScratch();
      const verb = tier === 'hiked' ? 'Hiked' : 'Visited';
      this.promptUI.showSubtleNote(
        `Recorded ${this.recordableLandmark.def.name} (${verb}) in Journal`
      );
    }
  }

  private bindInputs(): void {
    const unlockAudio = () => this.audio.unlock();
    window.addEventListener('pagehide', () => this.progression.flush());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.progression.flush();
    });
    window.addEventListener('blur', () => {
      this.isRestingOnBench = false;
    });

    window.addEventListener('mousemove', (e) => {
      this.pointerNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.pointerNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;
    });

    window.addEventListener(
      'wheel',
      (e) => {
        if (this.mode === 'binoculars') {
          e.preventDefault();
          this.binoculars.adjustZoom(e.deltaY);
        }
      },
      { passive: false }
    );

    this.renderer.domElement.addEventListener('click', () => {
      unlockAudio();
      if (this.mode === 'cutscene') return;

      // Backpack physical item pick-up
      if (this.mode === 'backpack') {
        if (this.hoveredPackItem) {
          const id = this.hoveredPackItem.id;
          if (id === 'headlamp') {
            const on = !this.handRig.isHeadlampOn();
            this.handRig.setHeadlamp(on, this.isPacificDarkNow());
            this.audio.playClick(on ? 1100 : 720);
            this.promptUI.showSubtleNote(on ? 'Headlamp switched on' : 'Headlamp switched off');
          } else {
            this.setMode(id);
          }
        }
        return;
      }

      // Paper Maps finger-pointed Fast Travel (no buttons, no highlights — click pointed spot!)
      if (this.mode === 'trail-map' || this.mode === 'regional-map') {
        if (this.pointedMapDest) {
          this.triggerFastTravel(this.pointedMapDest);
        }
        return;
      }

      // Journal inside-back-cover ink preferences
      if (this.mode === 'journal') {
        if (this.hoveredJournalPref) {
          this.hoveredJournalPref.apply();
        }
        return;
      }

      // Camera shutter click -> instant developing Polaroid print
      if (this.mode === 'camera') {
        this.snapCameraInstantPrint(false);
        return;
      }

      // Otherwise engage smooth first-person Pointer Lock
      this.controller.requestPointerLock();
    });

    const gearKeys: Partial<Record<string, DiegeticMode>> = {
      KeyB: 'binoculars',
      KeyC: 'camera',
      KeyJ: 'journal',
      KeyK: 'compass',
    };
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      unlockAudio();
      if (this.mode === 'cutscene') return;

      const gear = gearKeys[e.code];
      if (gear) {
        e.preventDefault();
        this.setMode(this.mode === gear ? 'hiking' : gear);
        return;
      }
      if (e.code === 'KeyH') {
        document.querySelector('.action-corner')?.classList.toggle('hidden');
        return;
      }

      // 6 Quality Presets via F1-F6
      const presetMap: Record<string, [GraphicsQuality, string]> = {
        F1: ['battery', 'Quality Preset: Battery (F1)'],
        F2: ['low', 'Quality Preset: Low (F2)'],
        F3: ['medium', 'Quality Preset: Medium (F3)'],
        F4: ['high', 'Quality Preset: High (F4)'],
        F5: ['ultra', 'Quality Preset: Ultra (F5)'],
        F6: ['photorealistic', 'Quality Preset: Photorealistic Max (F6)'],
      };
      if (presetMap[e.code]) {
        e.preventDefault();
        const [q, note] = presetMap[e.code];
        this.progression.updatePreferences({ quality: q });
        this.applyPreferences();
        this.promptUI.showSubtleNote(note);
        return;
      }

      if (e.code === 'KeyG') {
        e.preventDefault();
        this.setMode(this.mode === 'backpack' ? 'hiking' : 'backpack');
        return;
      }

      if (e.code === 'KeyM') {
        e.preventDefault();
        if (this.mode === 'trail-map' || this.mode === 'regional-map') {
          this.setMode('hiking');
        } else {
          this.setMode('trail-map');
        }
        return;
      }

      if (e.code === 'KeyT') {
        e.preventDefault();
        if (this.mode === 'watch') {
          this.setMode('hiking');
        } else {
          this.setMode('watch');
        }
        return;
      }

      if (e.code === 'KeyF') {
        e.preventDefault();
        this.setMode(this.mode === 'forecast' ? 'hiking' : 'forecast');
        return;
      }

      if (e.code === 'KeyL') {
        e.preventDefault();
        const on = !this.handRig.isHeadlampOn();
        this.handRig.setHeadlamp(on, this.isPacificDarkNow());
        this.audio.playClick(on ? 1100 : 720);
        return;
      }

      if (e.code === 'KeyR') {
        if (this.mode === 'trail-map' || this.mode === 'regional-map') {
          e.preventDefault();
          const flipped = this.paperMaps.flipSide();
          this.mode = flipped === 'regional' ? 'regional-map' : 'trail-map';
          this.audio.playPaperRustle();
        } else if (this.mode === 'bench') {
          e.preventDefault();
          this.isRestingOnBench = true;
        }
        return;
      }

      if (e.code === 'KeyE') {
        e.preventDefault();
        this.handleInteractAction();
        return;
      }

      if (this.mode === 'camera') {
        if (e.code === 'Space') {
          e.preventDefault();
          this.snapCameraInstantPrint(false);
          return;
        }
        if (e.code === 'KeyP') {
          e.preventDefault();
          this.snapCameraInstantPrint(true);
          return;
        }
        if (e.code === 'BracketLeft') {
          e.preventDefault();
          const ev = this.fieldCamera.adjustExposure(-0.5);
          this.renderer.toneMappingExposure = Math.pow(2, ev * 0.28);
          this.audio.playClick(640);
          return;
        }
        if (e.code === 'BracketRight') {
          e.preventDefault();
          const ev = this.fieldCamera.adjustExposure(0.5);
          this.renderer.toneMappingExposure = Math.pow(2, ev * 0.28);
          this.audio.playClick(820);
          return;
        }
        if (e.code === 'Comma') {
          e.preventDefault();
          const step = Math.max(0.5, this.fieldCamera.getFocusMeters() * 0.25);
          this.fieldCamera.adjustFocus(-step);
          this.audio.playClick(580);
          return;
        }
        if (e.code === 'Period') {
          e.preventDefault();
          const step = Math.max(0.5, this.fieldCamera.getFocusMeters() * 0.25);
          this.fieldCamera.adjustFocus(step);
          this.audio.playClick(700);
          return;
        }
      }

      if (this.mode === 'journal') {
        if (e.code === 'KeyD' || e.code === 'ArrowRight') {
          if (this.journal.nextPage(this.progression.getData())) {
            this.audio.playPaperRustle();
          }
        } else if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
          if (this.journal.prevPage(this.progression.getData())) {
            this.audio.playPaperRustle();
          }
        } else if (e.code === 'Escape') {
          this.setMode('hiking');
        }
        return;
      }

      if (e.code === 'Space' && this.mode === 'bench') {
        e.preventDefault();
        this.setMode('hiking');
        return;
      }

      if (e.code === 'Escape') {
        if (this.mode !== 'hiking') {
          this.setMode('hiking');
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'KeyR') {
        this.isRestingOnBench = false;
      }
    });
  }

  private updateWorldInteractables(snap: ReturnType<FirstPersonController['getSnapshot']>): void {
    this.nearbyBulletin = null;
    this.nearbyBench = null;
    this.recordableLandmark = null;
    this.spottedWildlife = null;

    if (!this.activeWorld) return;

    const camPos = new THREE.Vector3();
    const camDir = new THREE.Vector3();
    this.camera.getWorldPosition(camPos);
    this.camera.getWorldDirection(camDir);

    // Update camera frustum for unobserved 15-minute Trail Bulletin refill checks!
    this.camera.updateMatrixWorld();
    this.projMatrix.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse
    );
    this.frustum.setFromProjectionMatrix(this.projMatrix);

    const toObj = new THREE.Vector3();

    // 1. Check Trail Bulletins (interaction + 15-min unobserved replenishment)
    let bestBulletinDist = 4.4;
    for (const b of this.activeWorld.bulletins) {
      toObj.subVectors(b.position, camPos);
      const dist = toObj.length();
      const dirDot = dist > 0.01 ? camDir.dot(toObj.clone().divideScalar(dist)) : 1;

      const isObserved = dist < 110 && dirDot > 0.25 && this.frustum.containsPoint(b.position);
      const hasSheetNow = this.weatherClock.checkBulletinRefill(b.id, isObserved);
      b.paperStackMesh.visible = hasSheetNow;

      if (dist < bestBulletinDist && dirDot > 0.45) {
        bestBulletinDist = dist;
        this.nearbyBulletin = b;
      }
    }

    // 2. Check nearby Trail Benches
    let bestBenchDist = 3.6;
    for (const bench of this.activeWorld.benches) {
      const dist = Math.hypot(snap.x - bench.seatPosition.x, snap.z - bench.seatPosition.z);
      if (dist < bestBenchDist) {
        bestBenchDist = dist;
        this.nearbyBench = bench;
      }
    }

    // 3. Check nearby recordable Landmark
    if (snap.nearestLandmark && snap.nearestLandmarkDistMeters < 14) {
      const check = this.progression.canRecordLandmark(snap.nearestLandmark);
      if (check.canRecord) {
        this.recordableLandmark = snap.nearestLandmark;
      }
    }

    // 4. Check Wildlife sighted in Binoculars
    if (this.mode === 'binoculars') {
      this.spottedWildlife = this.activeWorld.wildlife.findSpottedInView(this.camera);
    }
  }

  private updateBottomRightActionPrompt(): void {
    if (this.mode === 'binoculars' || this.qaBinoOverlay || this.mode === 'camera') {
      this.promptUI.setActions([]);
      return;
    }

    const actions: ActionPromptItem[] = [];

    switch (this.mode) {
      case 'cutscene':
        this.promptUI.setActions([]);
        return;

      case 'backpack':
        if (this.hoveredPackItem) {
          actions.push({ key: 'Click', label: this.hoveredPackItem.actionLabel, primary: true });
        }
        actions.push({ key: 'G', label: 'Close Backpack' });
        break;

      case 'trail-map':
        if (this.pointedMapDest) {
          actions.push({
            key: 'Click',
            label: `Travel to ${this.pointedMapDest.label}`,
            primary: true,
          });
        }
        actions.push({ key: 'R', label: 'Flip to Bay Area Map' });
        actions.push({ key: 'M', label: 'Fold Map' });
        break;

      case 'regional-map':
        if (this.pointedMapDest) {
          actions.push({
            key: 'Click',
            label: `Travel to ${this.pointedMapDest.label}`,
            primary: true,
          });
        }
        actions.push({ key: 'R', label: 'Flip to Trail Map' });
        actions.push({ key: 'M', label: 'Fold Map' });
        break;

      case 'journal': {
        const info = this.journal.getSpreadInfo();
        if (this.hoveredJournalPref) {
          actions.push({ key: 'Click', label: this.hoveredJournalPref.label, primary: true });
        }
        if (info.current > 1) actions.push({ key: 'A', label: 'Previous Page' });
        if (info.current < info.total) actions.push({ key: 'D', label: 'Next Page' });
        actions.push({ key: 'J', label: 'Close Journal' });
        break;
      }

      case 'watch':
        actions.push({ key: 'T', label: 'Lower Watch' });
        break;

      case 'forecast':
        actions.push({ key: 'F', label: 'Put Away Forecast' });
        break;

      case 'compass':
        actions.push({ key: 'Esc', label: 'Put Away Compass' });
        actions.push({ key: 'M', label: 'Trail Map' });
        break;

      case 'bench':
        actions.push({ key: 'Hold R', label: 'Rest & Pass Time', primary: true });
        actions.push({ key: 'T', label: 'Check Watch' });
        actions.push({ key: 'E', label: 'Stand Up' });
        break;

      case 'hiking':
      default:
        if (this.nearbyBulletin) {
          if (this.weatherClock.hasBulletinSheet(this.nearbyBulletin.id)) {
            actions.push({ key: 'E', label: 'Take Updated Forecast', primary: true });
          } else {
            actions.push({ key: '—', label: 'Forecast Stack Empty' });
          }
        } else if (this.nearbyBench) {
          actions.push({ key: 'E', label: 'Sit on Bench', primary: true });
        } else if (this.recordableLandmark) {
          actions.push({
            key: 'E',
            label: `Record ${this.recordableLandmark.def.name} in Journal`,
            primary: true,
          });
        }

        actions.push({ key: 'G', label: 'Backpack' });
        actions.push({ key: 'M', label: 'Map' });
        actions.push({ key: 'T', label: 'Watch' });
        actions.push({ key: 'F', label: 'Forecast' });
        actions.push({
          key: 'L',
          label: this.handRig.isHeadlampOn() ? 'Headlamp Off' : 'Headlamp On',
        });
        break;
    }

    this.promptUI.setActions(actions);
  }

  private onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  private renderScene(dt: number): void {
    if (this.activeWorld?.render) {
      this.activeWorld.render(this.scene, this.camera, dt);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private animate = (): void => {
    requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;

    // Sitting on a bench & holding R smoothly advances Pacific Time (3.5 hours per real second!)
    if (this.mode === 'bench' && this.isRestingOnBench) {
      this.weatherClock.advanceBenchTime(dt * 190);
    }

    const pacificTime = this.weatherClock.getPacificTime();
    const cutscenePose = this.cutscene.update(dt);

    const wet =
      this.currentWeather.condition === 'rain' ||
      this.currentWeather.condition === 'drizzle' ||
      this.currentWeather.precipMm > 0.1;
    this.controller.update(dt, cutscenePose, wet);
    const snap = this.controller.getSnapshot();

    if (this.activeWorld) {
      this.camera.getWorldPosition(this.audioCamPos);
      this.camera.getWorldDirection(this.audioCamFwd);
      this.audioCamUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();
      this.audio.updateListener(this.audioCamPos, this.audioCamFwd, this.audioCamUp);

      this.activeWorld.update(
        dt,
        elapsed,
        snap.x,
        snap.y,
        snap.z,
        pacificTime,
        this.currentWeather,
        (pos) => this.audio.playHawkCry(pos),
        (sp, pos) => this.audio.playBirdSpeciesCall(sp, pos)
      );

      this.audio.updateAircraftAudio(
        this.activeWorld.getLoudestAircraftAudio?.(this.audioCamPos) ?? null
      );

      this.audio.updateAmbient(
        dt,
        elapsed,
        snap.elevationFt,
        this.activeWorld.terrain.isNearWater(snap.x, snap.z),
        this.activeWorld.trail.biome.id === 'redwood-canyon',
        this.activeWorld.atmosphere.isNightFactor,
        this.currentWeather
      );
    }

    // Update all 3D diegetic gear & paper animations
    const isNightFactor = this.activeWorld?.atmosphere.isNightFactor ?? 0;
    const isDarkNow = pacificTime.decimalHours < 6.5 || pacificTime.decimalHours > 18.2;
    if (this.handRig.isHeadlampOn()) {
      this.handRig.setHeadlamp(true, isDarkNow);
    }
    this.handRig.updateLighting(isNightFactor, this.currentWeather.condition);
    this.handRig.update(dt, elapsed, this.controller.isWalking());
    this.backpack.update(dt);
    this.paperMaps.update(dt);
    this.journal.update(dt);
    this.watch.update(dt, pacificTime, isNightFactor);
    this.forecastSheet.update(dt);
    this.compass.update(dt, snap.yaw);
    this.fieldCamera.update(dt);
    this.binoculars.update(dt);

    // Smoothly couple camera FOV, figure-8 eyecup optical mask, and breathing sway to Binoculars raise
    if (!this.qaBinoOverlay) {
      const zoomBlend = this.binoculars.getZoomBlend();
      const maskOpacity = this.binoculars.getMaskOpacity();
      if (this.mode === 'binoculars' || this.binoculars.getRaiseAnim() > 0.005) {
        this.controller.setZoomFov(
          THREE.MathUtils.lerp(66, this.binoculars.getTargetFov(), zoomBlend)
        );
        this.controller.setBinocularSway(maskOpacity);
        if (maskOpacity > 0.01) {
          this.binoVignetteEl.classList.remove('hidden');
          this.binoVignetteEl.style.opacity = maskOpacity.toFixed(3);
        } else {
          this.binoVignetteEl.classList.add('hidden');
          this.binoVignetteEl.style.opacity = '0';
        }
      } else {
        this.controller.resetZoom();
        this.controller.setBinocularSway(0);
        this.binoVignetteEl.classList.add('hidden');
        this.binoVignetteEl.style.opacity = '0';
      }
      this.activeWorld?.setBinocularsOptical?.(maskOpacity);
    } else {
      this.activeWorld?.setBinocularsOptical?.(1);
    }

    // Update 3D pointing finger raycasts for Backpack, Paper Maps, and Journal
    this.hoveredPackItem = null;
    this.pointedMapDest = null;
    this.hoveredJournalPref = null;

    if (this.mode === 'backpack') {
      this.hoveredPackItem = this.backpack.hoverAtNDC(this.pointerNDC, this.camera);
      if (this.hoveredPackItem) {
        this.handRig.pointerHand.setTargetLocal(this.hoveredPackItem.localPoint, true);
      } else {
        this.handRig.pointerHand.hide();
      }
    } else if (this.mode === 'trail-map' || this.mode === 'regional-map') {
      const sample = this.paperMaps.samplePointer(this.pointerNDC, this.camera);
      this.pointedMapDest = sample.destination;
      if (sample.fingerLocalPos) {
        this.handRig.pointerHand.setTargetLocal(sample.fingerLocalPos, true);
      } else {
        this.handRig.pointerHand.hide();
      }
    } else if (this.mode === 'journal') {
      const sample = this.journal.samplePointer(this.pointerNDC, this.camera);
      this.hoveredJournalPref = sample.prefAction;
      if (sample.fingerLocalPos) {
        this.handRig.pointerHand.setTargetLocal(sample.fingerLocalPos, true);
      } else {
        this.handRig.pointerHand.hide();
      }
    } else {
      this.handRig.pointerHand.hide();
    }

    this.updateWorldInteractables(snap);
    this.updateBottomRightActionPrompt();

    this.renderScene(dt);
  };
}

new BayAreaHikingApp();
