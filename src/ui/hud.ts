import { PlayerSnapshot, TrailDefinition } from '../types';

const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

export class HudUI {
  private readonly hudEl = document.getElementById('hud')!;
  private readonly hudBottomEl = document.getElementById('hud-bottom')!;
  private readonly crosshairEl = document.getElementById('crosshair')!;
  private readonly biomeDotEl = document.getElementById('hud-biome-dot')!;
  private readonly trailNameEl = document.getElementById('hud-trail-name')!;
  private readonly regionEl = document.getElementById('hud-region')!;
  private readonly elevationEl = document.getElementById('hud-elevation')!;
  private readonly distanceEl = document.getElementById('hud-distance')!;
  private readonly nearestLandmarkEl = document.getElementById('hud-nearest-landmark')!;
  private readonly compassTrackEl = document.getElementById('compass-track')!;
  private readonly compassDegEl = document.getElementById('compass-deg')!;
  private readonly lookHintEl = document.getElementById('look-mode-hint')!;
  private readonly toastEl = document.getElementById('toast')!;

  private toastTimer: number | null = null;
  private readonly pxPerDeg = 2.4;

  constructor() {
    this.buildCompassTicks();
  }

  private buildCompassTicks(): void {
    // Render -180..540 degrees so sliding window wraps cleanly
    const frag = document.createDocumentFragment();
    for (let deg = -180; deg <= 540; deg += 15) {
      const norm = ((deg % 360) + 360) % 360;
      const tick = document.createElement('div');
      tick.className = 'compass-tick';
      tick.style.left = `${(deg + 180) * this.pxPerDeg}px`;

      if (norm % 45 === 0) {
        const label = CARDINALS[norm / 45];
        tick.classList.add(norm % 90 === 0 ? 'major' : 'intercardinal');
        tick.innerHTML = `<span class="tick-label">${label}</span><span class="tick-bar"></span>`;
      } else {
        tick.innerHTML = `<span class="tick-bar small"></span>`;
      }
      frag.appendChild(tick);
    }
    this.compassTrackEl.innerHTML = '';
    this.compassTrackEl.appendChild(frag);
  }

  public setVisible(visible: boolean): void {
    this.hudEl.classList.toggle('hidden', !visible);
    this.hudBottomEl.classList.toggle('hidden', !visible);
    this.crosshairEl.classList.toggle('hidden', !visible);
  }

  public setPointerLocked(locked: boolean): void {
    if (locked) {
      this.lookHintEl.innerHTML =
        'Mouse locked • <kbd>WASD</kbd> Move • <kbd>Shift</kbd> Jog • <kbd>Space</kbd> Jump • <kbd>T</kbd> Trailheads • <kbd>M</kbd> Trail Map • <kbd>Esc</kbd> Unlock';
    } else {
      this.lookHintEl.innerHTML =
        'Click view to lock mouse (or drag to look) • <kbd>WASD</kbd> Move • <kbd>Q/E</kbd> Turn • <kbd>T</kbd> Trailheads • <kbd>M</kbd> Trail Map';
    }
  }

  public setTrail(trail: TrailDefinition): void {
    this.trailNameEl.textContent = trail.name;
    this.regionEl.textContent = trail.city;
    this.biomeDotEl.style.backgroundColor = trail.biome.accentColor;
  }

  public update(snapshot: PlayerSnapshot): void {
    this.elevationEl.textContent = `${snapshot.elevationFt.toLocaleString()} ft`;
    this.distanceEl.textContent = `${snapshot.distanceWalkedMiles.toFixed(2)} mi walked`;

    if (snapshot.nearestLandmark) {
      const distText =
        snapshot.nearestLandmarkDistFt < 120
          ? 'Here'
          : snapshot.nearestLandmarkDistFt >= 1000
          ? `${(snapshot.nearestLandmarkDistFt / 5280).toFixed(2)} mi`
          : `${snapshot.nearestLandmarkDistFt} ft`;
      this.nearestLandmarkEl.textContent = `${snapshot.nearestLandmark.def.name} (${distText})`;
    }

    // Heading: 0 = N (-Z), 90 = E (+X), 180 = S (+Z), 270 = W (-X)
    const heading = (((-snapshot.yaw * 180) / Math.PI) % 360 + 360) % 360;
    const rounded = Math.round(heading) % 360;
    const cardIdx = Math.round(heading / 45) % 8;
    this.compassDegEl.textContent = `${CARDINALS[cardIdx]} ${rounded}°`;

    // Position track so heading aligns with center (130px half-width of 260px bar)
    const centerPx = 130;
    const offsetPx = centerPx - (heading + 180) * this.pxPerDeg;
    this.compassTrackEl.style.transform = `translateX(${offsetPx}px)`;
  }

  public showToast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.remove('hidden');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
      this.toastTimer = null;
    }, 3200);
  }
}
