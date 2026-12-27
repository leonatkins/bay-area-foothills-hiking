import './styles/main.css';
import * as THREE from 'three';
import { BAY_AREA_TRAILS } from './trails/trailData';
import { ResolvedLandmark, TrailDefinition } from './types';
import { ActiveTrailWorld, buildTrailWorld } from './world/worldBuilder';
import { FirstPersonController } from './player/firstPersonController';
import { HudUI } from './ui/hud';
import { TrailheadMenuUI } from './ui/trailheadMenu';
import { TrailMapUI } from './ui/trailMap';

class HikingGameApp {
  private readonly viewport = document.getElementById('viewport')!;
  private readonly startOverlay = document.getElementById('start-overlay')!;
  private readonly startTitle = document.getElementById('start-trail-title')!;
  private readonly startSubtitle = document.getElementById('start-trail-subtitle')!;
  private readonly startDesc = document.getElementById('start-trail-desc')!;
  private readonly btnResume = document.getElementById('btn-resume')!;
  private readonly btnStartTrailheads = document.getElementById('btn-start-trailheads')!;
  private readonly btnOpenMap = document.getElementById('btn-open-map')!;
  private readonly btnOpenTrailheads = document.getElementById('btn-open-trailheads')!;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controller: FirstPersonController;
  private readonly hud: HudUI;
  private readonly trailheadMenu: TrailheadMenuUI;
  private readonly trailMap: TrailMapUI;

  private activeWorld: ActiveTrailWorld | null = null;
  private hasStarted = false;
  private readonly clock = new THREE.Clock();

  constructor() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.viewport.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.15, 950);

    this.hud = new HudUI();
    this.controller = new FirstPersonController(this.camera, this.renderer.domElement, {
      onPointerLockChange: (locked) => {
        this.hud.setPointerLocked(locked);
      },
    });

    this.trailheadMenu = new TrailheadMenuUI(
      BAY_AREA_TRAILS,
      BAY_AREA_TRAILS[0].id,
      (trail) => this.teleportToTrailhead(trail),
      () => this.closeModalsAndResume()
    );

    this.trailMap = new TrailMapUI(
      (lm) => this.teleportToLandmark(lm),
      () => this.closeModalsAndResume()
    );

    // Load default starting trail: Stanford Dish Loop!
    this.loadTrail(BAY_AREA_TRAILS[0], false);

    this.bindUIEvents();
    window.addEventListener('resize', () => this.onResize());

    this.animate();
  }

  private loadTrail(trail: TrailDefinition, announce: boolean): void {
    if (this.activeWorld) {
      this.activeWorld.dispose();
      this.activeWorld = null;
    }

    const world = buildTrailWorld(this.scene, trail);
    this.activeWorld = world;
    this.controller.setTerrain(world.terrain);
    this.trailMap.setTerrain(world.terrain);
    this.hud.setTrail(trail);

    // Update start overlay card
    this.startTitle.textContent = trail.name;
    this.startSubtitle.textContent = `${trail.region} • ${trail.distanceMiles.toFixed(1)} mi • +${trail.elevationGainFt.toLocaleString()} ft`;
    this.startDesc.textContent = trail.description;

    // Place player at Trailhead (landmark 0) facing down the trail
    const trailhead = world.terrain.landmarks[0];
    if (trailhead) {
      this.controller.teleportToPoint(
        trailhead.teleportPos.x,
        trailhead.teleportPos.z,
        trailhead.tangent.x,
        trailhead.tangent.z,
        -0.03
      );
    }

    if (announce) {
      this.hud.showToast(`Teleported to ${trail.name} Trailhead`);
    }
  }

  private startOrResumeHiking(lockPointer = true): void {
    this.hasStarted = true;
    this.startOverlay.classList.add('hidden');
    this.trailheadMenu.close();
    this.trailMap.close();
    this.hud.setVisible(true);
    this.controller.setEnabled(true);
    if (lockPointer) {
      this.controller.requestPointerLock();
    }
  }

  private openTrailheadMenu(): void {
    if (!this.activeWorld) return;
    this.trailMap.close();
    this.startOverlay.classList.add('hidden');
    this.controller.setEnabled(false);
    this.trailheadMenu.open(this.activeWorld.trail.id);
  }

  private openTrailMap(): void {
    if (!this.activeWorld) return;
    this.trailheadMenu.close();
    this.startOverlay.classList.add('hidden');
    this.controller.setEnabled(false);
    this.trailMap.open(this.controller.getSnapshot());
  }

  private closeModalsAndResume(): void {
    this.trailheadMenu.close();
    this.trailMap.close();
    if (!this.hasStarted) {
      this.startOverlay.classList.remove('hidden');
      this.hud.setVisible(false);
      this.controller.setEnabled(false);
    } else {
      this.hud.setVisible(true);
      this.controller.setEnabled(true);
    }
  }

  private teleportToTrailhead(trail: TrailDefinition): void {
    this.loadTrail(trail, true);
    this.startOrResumeHiking(false);
  }

  private teleportToLandmark(lm: ResolvedLandmark): void {
    this.controller.teleportToLandmark(lm);
    this.startOrResumeHiking(false);
    this.hud.showToast(`Teleported to ${lm.def.name} • ${lm.elevationFt.toLocaleString()} ft`);
  }

  private bindUIEvents(): void {
    this.btnResume.addEventListener('click', () => {
      this.startOrResumeHiking(true);
    });

    this.btnStartTrailheads.addEventListener('click', () => {
      this.openTrailheadMenu();
    });

    this.btnOpenTrailheads.addEventListener('click', () => {
      if (this.trailheadMenu.isOpen()) {
        this.closeModalsAndResume();
      } else {
        this.openTrailheadMenu();
      }
    });

    this.btnOpenMap.addEventListener('click', () => {
      if (this.trailMap.isOpen()) {
        this.closeModalsAndResume();
      } else {
        this.openTrailMap();
      }
    });

    // Click on 3D canvas while playing to re-engage pointer lock
    this.renderer.domElement.addEventListener('click', () => {
      if (
        this.hasStarted &&
        !this.trailheadMenu.isOpen() &&
        !this.trailMap.isOpen() &&
        this.startOverlay.classList.contains('hidden')
      ) {
        this.controller.requestPointerLock();
      }
    });

    // Global hotkeys (T = Trailheads, M = Trail Map, Escape = Close modal)
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      const typingInInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');

      if (e.code === 'Escape') {
        if (this.trailheadMenu.isOpen() || this.trailMap.isOpen()) {
          e.preventDefault();
          this.closeModalsAndResume();
        }
        return;
      }

      if (typingInInput) return;

      if (e.code === 'KeyT') {
        e.preventDefault();
        if (this.trailheadMenu.isOpen()) {
          this.closeModalsAndResume();
        } else {
          this.openTrailheadMenu();
        }
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        if (this.trailMap.isOpen()) {
          this.closeModalsAndResume();
        } else {
          this.openTrailMap();
        }
      }
    });
  }

  private onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  private animate = (): void => {
    requestAnimationFrame(this.animate);
    const dt = this.clock.getDelta();
    const elapsed = this.clock.elapsedTime;

    this.controller.update(dt);
    const snap = this.controller.getSnapshot();

    if (this.activeWorld) {
      this.activeWorld.update(elapsed, snap.x, snap.z);
    }

    if (this.hasStarted) {
      this.hud.update(snap);
      if (this.trailMap.isOpen()) {
        this.trailMap.updateLive(snap);
      }
    }

    this.renderer.render(this.scene, this.camera);
  };
}

new HikingGameApp();
