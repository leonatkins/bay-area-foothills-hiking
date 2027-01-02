import { LiveWeatherSnapshot, SurfaceKind, WildlifeSpecies } from '../types';
import { cachedFetch } from '../world/assetCache';
import { SHARED_ASSET_BASE } from '../world/sharedAssets';

export interface SpatialPoint {
  x: number;
  y: number;
  z: number;
}

export interface AircraftAudioTarget {
  delayedPos: SpatialPoint;
  dopplerRatio: number;
  distanceM: number;
  gain: number;
  isJet: boolean;
}

type BirdRecordingSpecies = 'red-tailed-hawk' | 'california-quail' | 'california-scrub-jay';

const BIRD_RECORDING_PATHS: Record<BirdRecordingSpecies, string> = {
  'red-tailed-hawk': 'common/audio/red_tailed_hawk.ogg',
  'california-quail': 'common/audio/california_quail.ogg',
  'california-scrub-jay': 'common/audio/scrub_jay.ogg',
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function isFinitePoint(p: SpatialPoint | undefined | null): p is SpatialPoint {
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
}

function resolveSharedAudioUrl(relPath: string): string | null {
  if (typeof window === 'undefined') return null;
  const embedded = (window as Window & { __HIKE_ASSETS__?: Record<string, string> })
    .__HIKE_ASSETS__;
  if (embedded) {
    return embedded[relPath] ?? null;
  }
  if (window.location?.protocol === 'file:') {
    return null;
  }
  const base = SHARED_ASSET_BASE.replace(/\/$/, '');
  return `${base}/${relPath}`;
}

interface AircraftAudioGraph {
  noiseSrc: AudioBufferSourceNode;
  noiseFilter: BiquadFilterNode;
  noiseGain: GainNode;
  toneOsc: OscillatorNode;
  subOsc: OscillatorNode;
  toneFilter: BiquadFilterNode;
  toneGain: GainNode;
  airFilter: BiquadFilterNode;
  masterGain: GainNode;
  panner: PannerNode;
}

/**
 * Spatialized Web Audio soundscape & diegetic physical foley engine:
 * - Multi-material 3-phase physical footsteps across all 6 trail surfaces (+ wet film layer)
 * - Lazy Cache API decoding of real Wikimedia Commons Bay Area bird recordings with 3D HRTF
 *   PannerNode spatialization and seamless procedural fallback
 * - Continuous live 3D GPS Aircraft 343 m/s delayed Doppler turbine/propeller engine
 * - Subtle diegetic uphill exertion breath cues (zero HUD)
 */
export class SoundscapeAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private creekGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;

  private readonly birdBuffers = new Map<BirdRecordingSpecies, AudioBuffer>();
  private birdLoadStarted = false;
  private readonly lastSpeciesCallTime = new Map<WildlifeSpecies, number>();
  private lastBreathTime = -10;
  private stepParity = 0;

  private aircraftGraph: AircraftAudioGraph | null = null;
  private listenerPos: SpatialPoint = { x: 0, y: 1.65, z: 0 };

  private masterVolume = 0.7;
  private muted = false;
  private birdTimer = 5;

  public unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      if (!this.birdLoadStarted) {
        void this.preloadBirdRecordings();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;
      this.masterGain.connect(this.ctx.destination);

      // Build reusable 3-second pink-ish noise buffer (warm wind, rain, creek, breath, body dust)
      const sr = this.ctx.sampleRate;
      const len = sr * 3;
      this.noiseBuffer = this.ctx.createBuffer(1, len, sr);
      const data = this.noiseBuffer.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2 + white * 0.14) * 0.65;
      }

      // Build reusable 2-second crisp broadband white noise buffer (pebble crunches, grit, droplets)
      const whiteLen = sr * 2;
      this.whiteNoiseBuffer = this.ctx.createBuffer(1, whiteLen, sr);
      const whiteData = this.whiteNoiseBuffer.getChannelData(0);
      for (let i = 0; i < whiteLen; i++) {
        whiteData[i] = Math.random() * 2 - 1;
      }

      // 1. Continuous Foothill Wind Bed
      const windSrc = this.ctx.createBufferSource();
      windSrc.buffer = this.noiseBuffer;
      windSrc.loop = true;
      this.windFilter = this.ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 320;
      this.windFilter.Q.value = 1.6;
      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0.05;
      windSrc.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(this.masterGain);
      windSrc.start();

      // 2. Continuous Rain Bed (gain = 0 unless live weather is drizzling/raining)
      const rainSrc = this.ctx.createBufferSource();
      rainSrc.buffer = this.noiseBuffer;
      rainSrc.loop = true;
      const rainFilter = this.ctx.createBiquadFilter();
      rainFilter.type = 'highpass';
      rainFilter.frequency.value = 1400;
      this.rainGain = this.ctx.createGain();
      this.rainGain.gain.value = 0;
      rainSrc.connect(rainFilter);
      rainFilter.connect(this.rainGain);
      this.rainGain.connect(this.masterGain);
      rainSrc.start();

      // 3. Continuous Creek Babble Bed (gain rises near bridges & lakes)
      const creekSrc = this.ctx.createBufferSource();
      creekSrc.buffer = this.noiseBuffer;
      creekSrc.loop = true;
      const creekFilter = this.ctx.createBiquadFilter();
      creekFilter.type = 'bandpass';
      creekFilter.frequency.value = 1150;
      creekFilter.Q.value = 2.4;
      this.creekGain = this.ctx.createGain();
      this.creekGain.gain.value = 0;
      creekSrc.connect(creekFilter);
      creekFilter.connect(this.creekGain);
      this.creekGain.connect(this.masterGain);
      creekSrc.start();

      void this.preloadBirdRecordings();
    } catch {
      this.ctx = null;
    }
  }

  private async preloadBirdRecordings(): Promise<void> {
    if (this.birdLoadStarted || !this.ctx) return;
    this.birdLoadStarted = true;
    const ctx = this.ctx;

    const entries = Object.entries(BIRD_RECORDING_PATHS) as [BirdRecordingSpecies, string][];
    await Promise.all(
      entries.map(async ([species, relPath]) => {
        const url = resolveSharedAudioUrl(relPath);
        if (!url) return;
        try {
          const res = await cachedFetch(url);
          if (!res.ok) return;
          const arrayBuf = await res.arrayBuffer();
          if (arrayBuf.byteLength < 64) return;
          const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
          if (decoded && decoded.duration > 0.1) {
            this.birdBuffers.set(species, decoded);
          }
        } catch {
          // Graceful silent fallback to procedural synthesis (offline, file:, or codec unsupported)
        }
      })
    );
  }

  public setPreferences(volume: number, muted: boolean): void {
    this.masterVolume = volume;
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : volume, this.ctx.currentTime, 0.05);
    }
  }

  /**
   * Syncs the Web Audio 3D HRTF AudioListener with the active camera world pose every frame.
   * Supports both modern AudioParam properties and legacy setPosition/setOrientation methods.
   */
  public updateListener(pos: SpatialPoint, forward: SpatialPoint, up: SpatialPoint): void {
    if (!isFinitePoint(pos) || !isFinitePoint(forward) || !isFinitePoint(up)) return;
    this.listenerPos = { x: pos.x, y: pos.y, z: pos.z };
    if (!this.ctx) return;

    const listener = this.ctx.listener;
    const now = this.ctx.currentTime;
    try {
      if (listener.positionX && listener.forwardX && listener.upX) {
        listener.positionX.setValueAtTime(pos.x, now);
        listener.positionY.setValueAtTime(pos.y, now);
        listener.positionZ.setValueAtTime(pos.z, now);
        listener.forwardX.setValueAtTime(forward.x, now);
        listener.forwardY.setValueAtTime(forward.y, now);
        listener.forwardZ.setValueAtTime(forward.z, now);
        listener.upX.setValueAtTime(up.x, now);
        listener.upY.setValueAtTime(up.y, now);
        listener.upZ.setValueAtTime(up.z, now);
      } else {
        const legacy = listener as AudioListener & {
          setPosition?: (x: number, y: number, z: number) => void;
          setOrientation?: (
            fx: number,
            fy: number,
            fz: number,
            ux: number,
            uy: number,
            uz: number
          ) => void;
        };
        legacy.setPosition?.(pos.x, pos.y, pos.z);
        legacy.setOrientation?.(forward.x, forward.y, forward.z, up.x, up.y, up.z);
      }
    } catch {
      // Ignore transient AudioParam errors if context is closing
    }
  }

  /** Creates a 3D Web Audio HRTF spatial PannerNode positioned in world space. */
  public createSpatialPanner(
    x: number,
    y: number,
    z: number,
    refDist = 18,
    maxDist = 420
  ): PannerNode | null {
    if (!this.ctx) return null;
    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = Math.max(0.5, refDist);
    panner.maxDistance = Math.max(panner.refDistance + 1, maxDist);
    panner.rolloffFactor = 1.0;
    panner.coneInnerAngle = 360;
    panner.coneOuterAngle = 360;
    panner.coneOuterGain = 0;
    this.setPannerPosition(panner, x, y, z, 0);
    return panner;
  }

  private setPannerPosition(
    panner: PannerNode,
    x: number,
    y: number,
    z: number,
    smoothTimeConstant: number
  ): void {
    if (!this.ctx || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    const now = this.ctx.currentTime;
    try {
      if (panner.positionX) {
        if (smoothTimeConstant > 0) {
          panner.positionX.setTargetAtTime(x, now, smoothTimeConstant);
          panner.positionY.setTargetAtTime(y, now, smoothTimeConstant);
          panner.positionZ.setTargetAtTime(z, now, smoothTimeConstant);
        } else {
          panner.positionX.setValueAtTime(x, now);
          panner.positionY.setValueAtTime(y, now);
          panner.positionZ.setValueAtTime(z, now);
        }
      } else {
        (panner as PannerNode & { setPosition?: (px: number, py: number, pz: number) => void })
          .setPosition?.(x, y, z);
      }
    } catch {
      // Ignore if context is unavailable
    }
  }

  public updateAmbient(
    dt: number,
    elapsed: number,
    elevationFt: number,
    isNearWater: boolean,
    isRedwoodBiome: boolean,
    isNightFactor: number,
    weather: LiveWeatherSnapshot
  ): void {
    if (!this.ctx || !this.windGain || !this.windFilter || !this.rainGain || !this.creekGain) {
      return;
    }
    const now = this.ctx.currentTime;

    // Wind scaled by real-time Open-Meteo windMph + trail elevation + slow gust wave
    const elevBoost = Math.min(0.12, Math.max(0, (elevationFt - 300) / 14000));
    const gust = 0.78 + Math.sin(elapsed * 0.38) * 0.22 + Math.sin(elapsed * 0.91) * 0.1;
    const baseWind = Math.min(0.32, (0.03 + weather.windMph * 0.0085 + elevBoost) * gust);
    this.windGain.gain.setTargetAtTime(baseWind, now, 0.25);
    this.windFilter.frequency.setTargetAtTime(
      240 + weather.windMph * 18 + Math.sin(elapsed * 0.45) * 90,
      now,
      0.3
    );

    // Rain bed
    const targetRain =
      weather.condition === 'rain' ? 0.18 : weather.condition === 'drizzle' ? 0.08 : 0;
    this.rainGain.gain.setTargetAtTime(targetRain, now, 0.4);

    // Creek babble near water features & creek bridges
    this.creekGain.gain.setTargetAtTime(isNearWater ? 0.095 : 0, now, 0.5);

    // Occasional daytime ambient birdsong (Western Meadowlark in foothills / Hermit Thrush in redwoods)
    if (isNightFactor < 0.45 && weather.condition !== 'rain') {
      this.birdTimer -= dt;
      if (this.birdTimer <= 0) {
        this.birdTimer = 7.5 + Math.random() * 12;
        const az = Math.random() * Math.PI * 2;
        const dist = 22 + Math.random() * 28;
        const pos: SpatialPoint = {
          x: this.listenerPos.x + Math.cos(az) * dist,
          y: this.listenerPos.y + 4 + Math.random() * 10,
          z: this.listenerPos.z + Math.sin(az) * dist,
        };
        if (isRedwoodBiome) {
          this.playRedwoodSongCall(pos);
        } else {
          this.playBirdSpeciesCall('western-meadowlark', pos);
        }
      }
    }
  }

  /**
   * 3-phase physical multi-material footstep micro-synthesis:
   * 1) Heel strike (0ms): surface-tuned resonant body impulse + initial contact transient
   * 2) Midfoot roll / particulate crunch (16–58ms): 3–7 staggered micro-transient grain bursts
   * 3) Toe-off scuff (60–115ms) + wet water-film splash droplets (750–3800Hz) when wet === true
   */
  public playFootstep(surface: SurfaceKind, isJogging: boolean, wet = false): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const crispBuf = this.whiteNoiseBuffer ?? this.noiseBuffer;

    // Subtle left/right stride alternation + organic per-step micro-randomization
    this.stepParity = 1 - this.stepParity;
    const footBias = this.stepParity === 0 ? 0.975 : 1.028;
    const pitchJitter = footBias * (0.93 + Math.random() * 0.14) * (isJogging ? 1.1 : 1.0);
    const ampJitter = 0.88 + Math.random() * 0.24;
    const dynGain = (isJogging ? 1.52 : 1.0) * ampJitter;
    const timeScale = (isJogging ? 0.68 : 1.0) * (0.92 + Math.random() * 0.16);
    const dryDamp = wet ? 0.82 : 1.0;

    // Per-step output bus with very subtle left/right stereo placement
    const stepBus = ctx.createGain();
    stepBus.gain.setValueAtTime(1.0, now);
    let stepOut: AudioNode = stepBus;
    if (typeof ctx.createStereoPanner === 'function') {
      const pan = ctx.createStereoPanner();
      pan.pan.setValueAtTime(this.stepParity === 0 ? -0.07 : 0.07, now);
      stepBus.connect(pan);
      stepOut = pan;
    }
    stepOut.connect(this.masterGain);

    // Helper: damped resonant body thud (rubber boot heel + substrate elasticity)
    const spawnBody = (
      offsetSec: number,
      fStart: number,
      fEnd: number,
      dur: number,
      peak: number,
      type: OscillatorType = 'sine'
    ) => {
      const t = now + offsetSec;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(30, fStart * pitchJitter), t);
      osc.frequency.exponentialRampToValueAtTime(Math.max(24, fEnd * pitchJitter), t + dur);
      g.gain.setValueAtTime(0.0005, t);
      g.gain.linearRampToValueAtTime(Math.max(0.001, peak * dynGain), t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      osc.connect(g);
      g.connect(stepBus);
      osc.start(t);
      osc.stop(t + dur + 0.008);
    };

    // Helper: filtered noise micro-transient burst
    const spawnNoise = (
      offsetSec: number,
      dur: number,
      filterType: BiquadFilterType,
      freq: number,
      q: number,
      peak: number,
      attack: number,
      buf: AudioBuffer,
      freqEnd?: number
    ) => {
      const t = now + offsetSec;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      const f0 = clamp(freq * pitchJitter, 60, 12000);
      filter.frequency.setValueAtTime(f0, t);
      if (freqEnd !== undefined) {
        filter.frequency.exponentialRampToValueAtTime(
          clamp(freqEnd * pitchJitter, 60, 12000),
          t + dur
        );
      }
      filter.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0005, t);
      g.gain.linearRampToValueAtTime(Math.max(0.001, peak * dynGain), t + Math.min(attack, dur * 0.45));
      g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      src.connect(filter);
      filter.connect(g);
      g.connect(stepBus);
      const maxOff = Math.max(0, buf.duration - dur - 0.04);
      src.start(t, Math.random() * maxOff, dur + 0.015);
    };

    // Helper: staggered micro-transient particulate grains during midfoot roll
    const spawnGrains = (
      count: number,
      startMs: number,
      endMs: number,
      fMin: number,
      fMax: number,
      qMin: number,
      qMax: number,
      peakBase: number,
      durMinMs: number,
      durMaxMs: number,
      buf: AudioBuffer
    ) => {
      for (let i = 0; i < count; i++) {
        const u = count <= 1 ? 0.5 : i / (count - 1);
        const jitterMs = (Math.random() - 0.5) * ((endMs - startMs) / Math.max(2, count)) * 0.7;
        const offsetSec = Math.max(0.008, (startMs + (endMs - startMs) * u + jitterMs) * 0.001 * timeScale);
        const arch = Math.sin(Math.PI * (0.15 + u * 0.75));
        const freq = fMin + Math.random() * (fMax - fMin);
        const q = qMin + Math.random() * (qMax - qMin);
        const dur = (durMinMs + Math.random() * (durMaxMs - durMinMs)) * 0.001;
        const peak = peakBase * (0.62 + arch * 0.55) * (0.78 + Math.random() * 0.44);
        spawnNoise(offsetSec, dur, 'bandpass', freq, q, peak, 0.003, buf);
      }
    };

    const toeOffSec = (0.064 + Math.random() * 0.036) * timeScale;

    switch (surface) {
      case 'paved': {
        // Phase 1 (0ms): crisp 145Hz stone/asphalt tap + rubber slap + sharp mineral grit click
        spawnBody(0, 145, 76, 0.032, 0.13, 'triangle');
        spawnNoise(0, 0.019, 'bandpass', 780 + Math.random() * 190, 2.8, 0.095, 0.002, this.noiseBuffer);
        spawnNoise(0.002, 0.012, 'bandpass', 2700 + Math.random() * 1100, 3.6, 0.068 * dryDamp, 0.0015, crispBuf);
        // Phase 2 (16-48ms): fine aggregate grit scrape (3-4 tight grains)
        const count = 3 + Math.floor(Math.random() * 2);
        spawnGrains(count, 16, 48, 2100, 4500, 2.4, 4.0, 0.044 * dryDamp, 9, 17, crispBuf);
        // Phase 3 (60-105ms): crisp rubber toe-off grit scuff
        spawnNoise(
          toeOffSec,
          0.038 * timeScale,
          'bandpass',
          1650 + Math.random() * 350,
          2.2,
          0.052 * dryDamp,
          0.008,
          crispBuf,
          2900
        );
        break;
      }

      case 'wood': {
        // Phase 1 (0ms): hollow bridge plank double-mode (95Hz + 195Hz) + timber knock
        spawnBody(0, 95, 74, 0.098, 0.16, 'sine');
        spawnBody(0.002, 195, 164, 0.074, 0.092, 'triangle');
        spawnNoise(0, 0.024, 'bandpass', 520 + Math.random() * 180, 3.6, 0.088, 0.003, this.noiseBuffer);
        // Phase 2 (18-56ms): subtle timber creak under weight shift + light plank dust grains
        if (Math.random() < 0.72 || isJogging) {
          const creakT = (0.022 + Math.random() * 0.024) * timeScale;
          const creakDur = (0.048 + Math.random() * 0.028) * timeScale;
          spawnNoise(
            creakT,
            creakDur,
            'bandpass',
            360 + Math.random() * 140,
            8.5,
            0.032,
            0.012,
            this.noiseBuffer,
            540 + Math.random() * 160
          );
        }
        spawnGrains(3, 18, 52, 1300, 2700, 2.2, 3.5, 0.028 * dryDamp, 10, 18, crispBuf);
        // Phase 3 (62-112ms): secondary plank lift knock + light dusty scuff
        spawnBody(toeOffSec, 152, 118, 0.045, 0.048, 'sine');
        spawnNoise(
          toeOffSec,
          0.036 * timeScale,
          'bandpass',
          1350 + Math.random() * 350,
          2.4,
          0.038 * dryDamp,
          0.007,
          crispBuf,
          2250
        );
        break;
      }

      case 'redwood-duff': {
        // Phase 1 (0ms): soft muted 72Hz duff cushion + damped humus compression
        spawnBody(0, 72, 46, 0.056, 0.125, 'sine');
        spawnNoise(0, 0.044, 'lowpass', 300 + Math.random() * 80, 0.9, 0.095, 0.008, this.noiseBuffer);
        // Phase 2 (18-58ms): dry redwood/pine needle crackle + soft litter bed rustle
        const count = 4 + Math.floor(Math.random() * 3);
        spawnGrains(count, 18, 58, 1750, 4400, 2.6, 4.6, 0.048 * dryDamp, 10, 21, crispBuf);
        spawnNoise(0.018 * timeScale, 0.055 * timeScale, 'bandpass', 1050, 1.3, 0.042 * dryDamp, 0.012, this.noiseBuffer);
        // Phase 3 (65-115ms): trailing needle brush/scuff
        spawnNoise(
          toeOffSec + 0.008 * timeScale,
          0.052 * timeScale,
          'bandpass',
          1850 + Math.random() * 350,
          1.8,
          0.046 * dryDamp,
          0.011,
          crispBuf,
          3150
        );
        break;
      }

      case 'grass': {
        // Phase 1 (0ms): soft 82Hz earth thump cushioned by turf
        spawnBody(0, 82, 49, 0.048, 0.115, 'sine');
        spawnNoise(0, 0.036, 'lowpass', 340 + Math.random() * 90, 0.9, 0.08, 0.007, this.noiseBuffer);
        // Phase 2 (18-56ms): crisp grass-blade swish (2.2-4.4kHz)
        const count = 3 + Math.floor(Math.random() * 3);
        spawnGrains(count, 18, 56, 2200, 4400, 1.6, 2.8, 0.052 * dryDamp, 14, 26, crispBuf);
        spawnNoise(
          0.02 * timeScale,
          0.062 * timeScale,
          'bandpass',
          2800 + Math.random() * 550,
          1.4,
          0.048 * dryDamp,
          0.014,
          crispBuf,
          3800
        );
        // Phase 3 (62-112ms): boot brushing through meadow blades
        spawnNoise(
          toeOffSec,
          0.058 * timeScale,
          'bandpass',
          2350 + Math.random() * 450,
          1.5,
          0.058 * dryDamp,
          0.012,
          crispBuf,
          4100
        );
        break;
      }

      case 'gravel': {
        // Phase 1 (0ms): muted shifting-substrate thud + initial pebble clack
        spawnBody(0, 96, 54, 0.036, 0.105, 'sine');
        spawnNoise(0, 0.024, 'bandpass', 580 + Math.random() * 140, 1.6, 0.075, 0.003, this.noiseBuffer);
        spawnNoise(0.003, 0.016, 'bandpass', 1850 + Math.random() * 650, 3.8, 0.082 * dryDamp, 0.002, crispBuf);
        // Phase 2 (16-58ms): 5-7 staggered sharp pebble crunch micro-transients (1.2-4.8kHz)
        const count = 5 + Math.floor(Math.random() * 3);
        spawnGrains(count, 16, 58, 1200, 4800, 2.5, 4.8, 0.078 * dryDamp, 9, 19, crispBuf);
        // Phase 3 (60-115ms): toe-off gravel scatter & settling pebbles
        spawnGrains(2 + Math.floor(Math.random() * 2), 62, 108, 1800, 4400, 3.0, 4.8, 0.056 * dryDamp, 8, 15, crispBuf);
        spawnNoise(
          toeOffSec,
          0.048 * timeScale,
          'bandpass',
          1750 + Math.random() * 400,
          1.9,
          0.054 * dryDamp,
          0.008,
          crispBuf,
          3100
        );
        break;
      }

      case 'dirt':
      default: {
        // Phase 1 (0ms): 115Hz hardpack earth thud + clay impact slap
        spawnBody(0, 115, 62, 0.042, 0.135, 'sine');
        spawnNoise(0, 0.026, 'bandpass', 540 + Math.random() * 170, 1.7, 0.088, 0.003, this.noiseBuffer);
        // Phase 2 (16-54ms): dusty grit & small mineral grains (4-5 bursts)
        const count = 4 + Math.floor(Math.random() * 2);
        spawnGrains(count, 16, 54, 1150, 3300, 1.8, 3.2, 0.062 * dryDamp, 11, 21, crispBuf);
        spawnNoise(0.018 * timeScale, 0.046 * timeScale, 'bandpass', 1550, 1.3, 0.044 * dryDamp, 0.01, this.noiseBuffer);
        // Phase 3 (60-108ms): dry loose-dust toe-off slide scuff
        spawnNoise(
          toeOffSec,
          0.048 * timeScale,
          'bandpass',
          1450 + Math.random() * 380,
          1.7,
          0.056 * dryDamp,
          0.009,
          crispBuf,
          2650
        );
        break;
      }
    }

    // Wet water-film / rain puddle shimmer layer (750–3800Hz bandpass droplets)
    if (wet) {
      const wetScale =
        surface === 'paved' || surface === 'gravel' || surface === 'dirt' ? 1.0 : 0.72;
      // Heel water-film squish break
      spawnNoise(
        0.005,
        0.042 * timeScale,
        'bandpass',
        780 + Math.random() * 260,
        2.0,
        0.068 * wetScale,
        0.005,
        crispBuf,
        1950
      );
      // Staggered sparkling splash droplets across roll & toe-off (750–3800Hz)
      const drops = 4 + Math.floor(Math.random() * 3);
      spawnGrains(drops, 20, 108, 750, 3800, 2.4, 4.6, 0.062 * wetScale, 12, 26, crispBuf);
      // Toe-off wet spray shimmer
      spawnNoise(
        toeOffSec + 0.006 * timeScale,
        0.066 * timeScale,
        'bandpass',
        2100 + Math.random() * 450,
        1.8,
        0.054 * wetScale,
        0.01,
        crispBuf,
        3650
      );
    }

    // Cleanly disconnect step bus after all micro-transients finish
    window.setTimeout(() => {
      try {
        stepBus.disconnect();
        if (stepOut !== stepBus) stepOut.disconnect();
      } catch {
        // Already disconnected
      }
    }, 260);
  }

  public playPaperRustle(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2200, now);
    filter.frequency.linearRampToValueAtTime(3400, now + 0.14);
    filter.Q.value = 1.6;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 2.0, 0.25);
  }

  public playPencilScratch(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const t = now + i * 0.11;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 3100 + i * 350;
      f.Q.value = 4.0;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.1, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      src.connect(f);
      f.connect(g);
      g.connect(this.masterGain);
      src.start(t, Math.random() * 2.0, 0.1);
    }
  }

  public playClick(pitchHz = 920): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(pitchHz, now);
    osc.frequency.exponentialRampToValueAtTime(pitchHz * 0.35, now + 0.045);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public playCameraShutter(): void {
    this.playClick(1600);
    window.setTimeout(() => this.playClick(780), 45);
  }

  /** Plays a 3D HRTF-spatialized Red-Tailed Hawk cry (real recording with procedural fallback). */
  public playHawkCry(worldPos?: SpatialPoint): void {
    this.playBirdSpeciesCall('red-tailed-hawk', worldPos);
  }

  /**
   * Plays a species-authentic Bay Area bird call routed through a 3D Web Audio HRTF PannerNode.
   * Uses real decoded Wikimedia Commons recordings for Red-Tailed Hawk, California Quail,
   * and California Scrub-Jay when available, with seamless procedural synthesis fallback.
   */
  public playBirdSpeciesCall(species: WildlifeSpecies, worldPos?: SpatialPoint): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // Prevent double-triggering when wildlife fires both onHawkCry & onBirdCall on the same frame
    const prev = this.lastSpeciesCallTime.get(species) ?? -10;
    if (now - prev < 1.2) return;
    this.lastSpeciesCallTime.set(species, now);

    const isSkyRaptor = species === 'red-tailed-hawk' || species === 'turkey-vulture';
    const refDist = isSkyRaptor ? 52 : 15;
    const maxDist = isSkyRaptor ? 650 : 220;

    let panner: PannerNode | null = null;
    let distM = 20;
    if (isFinitePoint(worldPos)) {
      panner = this.createSpatialPanner(worldPos.x, worldPos.y, worldPos.z, refDist, maxDist);
      if (panner) {
        panner.connect(this.masterGain);
      }
      distM = Math.hypot(
        worldPos.x - this.listenerPos.x,
        worldPos.y - this.listenerPos.y,
        worldPos.z - this.listenerPos.z
      );
    }
    const dest: AudioNode = panner ?? this.masterGain;

    // 1. Real field-recording playback when decoded buffer exists for this species
    if (
      species === 'red-tailed-hawk' ||
      species === 'california-quail' ||
      species === 'california-scrub-jay'
    ) {
      const buf = this.birdBuffers.get(species);
      if (buf) {
        this.playDecodedBirdClip(species, buf, distM, dest, panner);
        return;
      }
    }

    // 2. Species-authentic procedural fallback
    const cleanup = () => {
      try {
        panner?.disconnect();
      } catch {
        // Ignore
      }
    };
    switch (species) {
      case 'red-tailed-hawk':
        this.playProceduralHawkCry(dest, cleanup);
        break;
      case 'california-quail':
        this.playProceduralQuailCall(dest, cleanup);
        break;
      case 'california-scrub-jay':
        this.playProceduralScrubJayCall(dest, cleanup);
        break;
      case 'western-meadowlark':
        this.playProceduralMeadowlarkSong(dest, cleanup);
        break;
      case 'wild-turkey':
        this.playProceduralTurkeyCluck(dest, cleanup);
        break;
      default:
        cleanup();
        break;
    }
  }

  private playDecodedBirdClip(
    species: BirdRecordingSpecies,
    buf: AudioBuffer,
    distM: number,
    dest: AudioNode,
    panner: PannerNode | null
  ): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    // Slight organic per-call pitch variation so repeated calls feel alive
    const rate = 0.96 + Math.random() * 0.08;
    src.playbackRate.setValueAtTime(rate, now);

    // Trim long field recordings into natural call phrases with smooth fade-in/out
    const maxDur =
      species === 'red-tailed-hawk' ? 2.4 : species === 'california-scrub-jay' ? 2.9 : 3.2;
    const clipDur = Math.min(buf.duration, maxDur);
    let offset = 0;
    if (buf.duration > clipDur + 0.5) {
      const maxStart = Math.min(buf.duration - clipDur - 0.1, species === 'california-quail' ? 9.5 : 2.6);
      offset = Math.random() < 0.45 ? 0 : Math.random() * Math.max(0, maxStart);
    }

    // Gentle highpass to strip field-recorder wind rumble + distance air-absorption lowpass
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(species === 'red-tailed-hawk' ? 320 : 280, now);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    const airFrac = clamp((distM - 25) / 240, 0, 1);
    lp.frequency.setValueAtTime(14000 - airFrac * 10500, now);

    const peak =
      (species === 'red-tailed-hawk' ? 0.28 : 0.23) * (panner ? 1.0 : 0.65);
    const playSec = clipDur / rate;
    const fadeIn = Math.min(0.05, playSec * 0.15);
    const fadeOut = Math.min(0.32, playSec * 0.25);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0005, now);
    g.gain.linearRampToValueAtTime(peak, now + fadeIn);
    g.gain.setValueAtTime(peak, now + Math.max(fadeIn + 0.02, playSec - fadeOut));
    g.gain.exponentialRampToValueAtTime(0.0005, now + playSec);

    src.connect(hp);
    hp.connect(lp);
    lp.connect(g);
    g.connect(dest);

    src.onended = () => {
      try {
        src.disconnect();
        hp.disconnect();
        lp.disconnect();
        g.disconnect();
        panner?.disconnect();
      } catch {
        // Ignore
      }
    };
    src.start(now, offset, clipDur);
  }

  private playProceduralHawkCry(dest: AudioNode, onDone: () => void): void {
    if (!this.ctx) {
      onDone();
      return;
    }
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(2480 + Math.random() * 140, now);
    osc.frequency.exponentialRampToValueAtTime(1420, now + 0.68);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1950, now);
    filter.Q.value = 4.6;

    g.gain.setValueAtTime(0.0005, now);
    g.gain.linearRampToValueAtTime(0.052, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.74);

    osc.connect(filter);
    filter.connect(g);
    g.connect(dest);
    osc.onended = () => {
      try {
        osc.disconnect();
        filter.disconnect();
        g.disconnect();
      } catch {
        // Ignore
      }
      onDone();
    };
    osc.start(now);
    osc.stop(now + 0.76);
  }

  private playProceduralQuailCall(dest: AudioNode, onDone: () => void): void {
    if (!this.ctx) {
      onDone();
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime;
    // Iconic 3-syllable California Quail "chi-CA-go!"
    const syllables: [number, number, number, number, number][] = [
      [0.0, 0.085, 1940, 2260, 0.032],
      [0.11, 0.16, 2680, 2360, 0.048],
      [0.31, 0.125, 1840, 1490, 0.036],
    ];
    syllables.forEach(([off, dur, f0, f1, peak], idx) => {
      const t = now + off;
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime((f0 + f1) * 0.5, t);
      filter.Q.value = 3.2;
      g.gain.setValueAtTime(0.0005, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      osc.connect(filter);
      filter.connect(g);
      g.connect(dest);
      if (idx === syllables.length - 1) {
        osc.onended = onDone;
      }
      osc.start(t);
      osc.stop(t + dur + 0.01);
    });
  }

  private playProceduralScrubJayCall(dest: AudioNode, onDone: () => void): void {
    if (!this.ctx) {
      onDone();
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const bursts = 2 + Math.floor(Math.random() * 2);
    for (let i = 0; i < bursts; i++) {
      const t = now + i * 0.21;
      const dur = 0.14;
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(1950 + Math.random() * 240, t);
      osc.frequency.exponentialRampToValueAtTime(1480, t + dur);
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2250, t);
      filter.Q.value = 3.0;
      g.gain.setValueAtTime(0.0005, t);
      g.gain.linearRampToValueAtTime(0.036, t + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      osc.connect(filter);
      filter.connect(g);
      g.connect(dest);
      if (i === bursts - 1) {
        osc.onended = onDone;
      }
      osc.start(t);
      osc.stop(t + dur + 0.01);
    }
  }

  private playProceduralMeadowlarkSong(dest: AudioNode, onDone: () => void): void {
    if (!this.ctx) {
      onDone();
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime;
    // Melodic cascading fluted song of the Western Meadowlark over golden foothills
    const baseShift = 0.94 + Math.random() * 0.12;
    const notes: [number, number, number, number][] = [
      [0.0, 0.12, 2860, 3140],
      [0.13, 0.11, 3260, 2940],
      [0.25, 0.13, 2980, 2520],
      [0.4, 0.11, 2720, 2360],
      [0.53, 0.15, 2420, 2060],
    ];
    notes.forEach(([off, dur, f0, f1], idx) => {
      const t = now + off;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f0 * baseShift, t);
      osc.frequency.exponentialRampToValueAtTime(f1 * baseShift, t + dur);
      g.gain.setValueAtTime(0.0005, t);
      g.gain.linearRampToValueAtTime(0.036, t + 0.024);
      g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      osc.connect(g);
      g.connect(dest);
      if (idx === notes.length - 1) {
        osc.onended = onDone;
      }
      osc.start(t);
      osc.stop(t + dur + 0.015);
    });
  }

  private playProceduralTurkeyCluck(dest: AudioNode, onDone: () => void): void {
    if (!this.ctx) {
      onDone();
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.11);
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(750, now);
    filter.Q.value = 2.8;
    g.gain.setValueAtTime(0.0005, now);
    g.gain.linearRampToValueAtTime(0.04, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.12);
    osc.connect(filter);
    filter.connect(g);
    g.connect(dest);
    osc.onended = onDone;
    osc.start(now);
    osc.stop(now + 0.13);
  }

  private playRedwoodSongCall(worldPos: SpatialPoint): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const panner = this.createSpatialPanner(worldPos.x, worldPos.y, worldPos.z, 16, 200);
    if (panner) panner.connect(this.masterGain);
    const dest: AudioNode = panner ?? this.masterGain;

    // Ethereal fluted Hermit Thrush phrase inside redwood canyon
    const notes = [1820, 2320, 2090, 2580];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.16;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.05, t + 0.13);
      g.gain.setValueAtTime(0.0005, t);
      g.gain.linearRampToValueAtTime(0.032, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0005, t + 0.15);
      osc.connect(g);
      g.connect(dest);
      if (idx === notes.length - 1) {
        osc.onended = () => {
          try {
            panner?.disconnect();
          } catch {
            // Ignore
          }
        };
      }
      osc.start(t);
      osc.stop(t + 0.16);
    });
  }

  private ensureAircraftGraph(): AircraftAudioGraph | null {
    if (this.aircraftGraph) return this.aircraftGraph;
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return null;

    const ctx = this.ctx;
    const panner = this.createSpatialPanner(0, 2000, 0, 800, 18000);
    if (!panner) return null;
    // Use target.gain for exact physical distance rolloff while preserving full 3D HRTF directionality
    panner.rolloffFactor = 0.0;

    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'lowpass';
    airFilter.frequency.value = 900;
    airFilter.Q.value = 0.7;

    const masterGain = ctx.createGain();
    masterGain.gain.value = 0;

    // Broadband turbine / airflow noise bed
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.noiseBuffer;
    noiseSrc.loop = true;
    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.value = 520;
    noiseFilter.Q.value = 0.85;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.65;

    // Engine core / propeller blade-pass harmonic oscillators
    const toneOsc = ctx.createOscillator();
    toneOsc.type = 'sawtooth';
    toneOsc.frequency.value = 110;
    const subOsc = ctx.createOscillator();
    subOsc.type = 'triangle';
    subOsc.frequency.value = 55;
    const toneFilter = ctx.createBiquadFilter();
    toneFilter.type = 'lowpass';
    toneFilter.frequency.value = 420;
    toneFilter.Q.value = 1.2;
    const toneGain = ctx.createGain();
    toneGain.gain.value = 0.2;

    noiseSrc.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(airFilter);

    toneOsc.connect(toneFilter);
    subOsc.connect(toneFilter);
    toneFilter.connect(toneGain);
    toneGain.connect(airFilter);

    airFilter.connect(masterGain);
    masterGain.connect(panner);
    panner.connect(this.masterGain);

    noiseSrc.start();
    toneOsc.start();
    subOsc.start();

    this.aircraftGraph = {
      noiseSrc,
      noiseFilter,
      noiseGain,
      toneOsc,
      subOsc,
      toneFilter,
      toneGain,
      airFilter,
      masterGain,
      panner,
    };
    return this.aircraftGraph;
  }

  /**
   * Drives a continuous 3D HRTF-spatialized turbine/propeller engine at the aircraft's
   * 343 m/s acoustically delayed world position, modulating pitch/cutoff by Doppler shift
   * and atmospheric distance air-absorption lowpass (320..2200 Hz).
   */
  public updateAircraftAudio(target: AircraftAudioTarget | null): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    if (
      !target ||
      !isFinitePoint(target.delayedPos) ||
      !Number.isFinite(target.distanceM) ||
      !Number.isFinite(target.gain) ||
      target.distanceM > 14500 ||
      target.gain < 0.0025
    ) {
      if (this.aircraftGraph) {
        this.aircraftGraph.masterGain.gain.setTargetAtTime(0, now, 0.35);
      }
      return;
    }

    const graph = this.ensureAircraftGraph();
    if (!graph) return;

    const doppler = clamp(
      Number.isFinite(target.dopplerRatio) ? target.dopplerRatio : 1.0,
      0.7,
      1.4
    );

    // Position HRTF panner smoothly at the 343 m/s delayed acoustic emission point
    this.setPannerPosition(
      graph.panner,
      target.delayedPos.x,
      target.delayedPos.y,
      target.delayedPos.z,
      0.06
    );

    // Distance-driven atmospheric air-absorption lowpass (320..2200 Hz)
    const distFrac = clamp((target.distanceM - 450) / 7000, 0, 1);
    const baseAirHz = 2200 * Math.pow(320 / 2200, distFrac);
    const airCutoff = clamp(baseAirHz * doppler, 320, 2200);
    graph.airFilter.frequency.setTargetAtTime(airCutoff, now, 0.14);

    if (target.isJet) {
      // High-bypass turbofan roar + subtle distant N1 turbine rumble
      graph.noiseFilter.frequency.setTargetAtTime(540 * doppler, now, 0.12);
      graph.noiseGain.gain.setTargetAtTime(0.78, now, 0.2);
      graph.toneOsc.frequency.setTargetAtTime(132 * doppler, now, 0.12);
      graph.subOsc.frequency.setTargetAtTime(66 * doppler, now, 0.12);
      graph.toneFilter.frequency.setTargetAtTime(340 * doppler, now, 0.15);
      graph.toneGain.gain.setTargetAtTime(0.14, now, 0.2);
    } else {
      // General aviation single-engine propeller blade-pass hum + exhaust airflow
      graph.noiseFilter.frequency.setTargetAtTime(240 * doppler, now, 0.12);
      graph.noiseGain.gain.setTargetAtTime(0.38, now, 0.2);
      graph.toneOsc.frequency.setTargetAtTime(94 * doppler, now, 0.12);
      graph.subOsc.frequency.setTargetAtTime(188 * doppler, now, 0.12);
      graph.toneFilter.frequency.setTargetAtTime(460 * doppler, now, 0.15);
      graph.toneGain.gain.setTargetAtTime(0.42, now, 0.2);
    }

    const audibleGain = this.muted
      ? 0
      : clamp(Math.pow(clamp(target.gain, 0, 1), 0.72) * (target.isJet ? 0.24 : 0.2), 0, 0.16);
    graph.masterGain.gain.setTargetAtTime(audibleGain, now, 0.22);
  }

  /**
   * Subtle, warm, strictly diegetic uphill exertion breath exhale cue (0.025..0.055 gain).
   * Zero HUD / stamina bars; softly conveys sustained steep climbing effort.
   */
  public playUphillBreath(intensity: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (now - this.lastBreathTime < 1.8) return;
    this.lastBreathTime = now;

    const amt = clamp(Number.isFinite(intensity) ? intensity : 0.5, 0, 1);
    const peakGain = 0.025 + amt * 0.03; // Strictly 0.025 .. 0.055
    const dur = 0.54 + amt * 0.14 + Math.random() * 0.06;
    const attack = 0.11;

    // Warm lower vocal-tract exhale formant
    const src1 = ctx.createBufferSource();
    src1.buffer = this.noiseBuffer;
    const bp1 = ctx.createBiquadFilter();
    bp1.type = 'bandpass';
    bp1.frequency.setValueAtTime(610 + amt * 130 + Math.random() * 50, now);
    bp1.frequency.exponentialRampToValueAtTime(410 + amt * 70, now + dur);
    bp1.Q.value = 1.65;
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0005, now);
    g1.gain.linearRampToValueAtTime(peakGain, now + attack);
    g1.gain.exponentialRampToValueAtTime(0.0005, now + dur);
    src1.connect(bp1);
    bp1.connect(g1);
    g1.connect(this.masterGain);

    // Gentle upper breath-air formant for natural lip-exhale warmth
    const src2 = ctx.createBufferSource();
    src2.buffer = this.noiseBuffer;
    const bp2 = ctx.createBiquadFilter();
    bp2.type = 'bandpass';
    bp2.frequency.setValueAtTime(1420 + amt * 180, now);
    bp2.frequency.exponentialRampToValueAtTime(1020, now + dur);
    bp2.Q.value = 2.2;
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0005, now);
    g2.gain.linearRampToValueAtTime(peakGain * 0.34, now + attack + 0.02);
    g2.gain.exponentialRampToValueAtTime(0.0005, now + dur * 0.92);
    src2.connect(bp2);
    bp2.connect(g2);
    g2.connect(this.masterGain);

    const maxOff = Math.max(0, this.noiseBuffer.duration - dur - 0.1);
    src1.start(now, Math.random() * maxOff, dur + 0.03);
    src2.start(now, Math.random() * maxOff, dur + 0.03);
  }
}
