import * as THREE from 'three';
import { LiveWeatherSnapshot, SurfaceKind } from '../types';
import type { AudibleAircraftInfo } from '../world/aircraft';

type BirdSpecies = 'meadowlark' | 'quail' | 'scrub-jay' | 'hermit-thrush';

/**
 * Pure Web Audio API 3D HRTF spatialized procedural soundscape & diegetic foley engine.
 * Zero external audio files; gracefully unlocks on first user gesture.
 */
export class SoundscapeAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private creekGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Continuous 3D aircraft flyover synth graph
  private aircraftPanner: PannerNode | null = null;
  private aircraftGain: GainNode | null = null;
  private jetGain: GainNode | null = null;
  private jetFilter: BiquadFilterNode | null = null;
  private jetNoiseSrc: AudioBufferSourceNode | null = null;
  private jetWhineOsc: OscillatorNode | null = null;
  private propGain: GainNode | null = null;
  private propFilter: BiquadFilterNode | null = null;
  private propOsc: OscillatorNode | null = null;
  private propOsc2: OscillatorNode | null = null;

  // Class-level scratch vectors to avoid per-frame allocations
  private readonly tmpListenerPos = new THREE.Vector3();
  private readonly tmpListenerFwd = new THREE.Vector3(0, 0, -1);
  private readonly tmpListenerUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpListenerQuat = new THREE.Quaternion();

  private masterVolume = 0.7;
  private muted = false;
  private birdTimer = 5;
  private birdCycleIdx = 0;
  private lastBreathTime = -10;

  public unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;
      this.masterGain.connect(this.ctx.destination);

      // Build reusable 3-second pink-ish noise buffer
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

      // 4. Continuous Spatialized Aircraft Flyover Synth (jet turbine bed + subtle prop hum)
      this.aircraftPanner = this.ctx.createPanner();
      this.aircraftPanner.panningModel = 'HRTF';
      this.aircraftPanner.distanceModel = 'inverse';
      this.aircraftPanner.refDistance = 300;
      this.aircraftPanner.maxDistance = 5000;
      this.aircraftPanner.rolloffFactor = 1.0;

      this.aircraftGain = this.ctx.createGain();
      this.aircraftGain.gain.value = 0;
      this.aircraftPanner.connect(this.aircraftGain);
      this.aircraftGain.connect(this.masterGain);

      // Jet branch: low-pass pink noise roar + faint turbine core whine
      this.jetNoiseSrc = this.ctx.createBufferSource();
      this.jetNoiseSrc.buffer = this.noiseBuffer;
      this.jetNoiseSrc.loop = true;
      this.jetFilter = this.ctx.createBiquadFilter();
      this.jetFilter.type = 'lowpass';
      this.jetFilter.frequency.value = 340;
      this.jetFilter.Q.value = 0.8;
      this.jetGain = this.ctx.createGain();
      this.jetGain.gain.value = 0;

      this.jetWhineOsc = this.ctx.createOscillator();
      this.jetWhineOsc.type = 'sine';
      this.jetWhineOsc.frequency.value = 235;
      const whineGain = this.ctx.createGain();
      whineGain.gain.value = 0.08;

      this.jetNoiseSrc.connect(this.jetFilter);
      this.jetWhineOsc.connect(whineGain);
      whineGain.connect(this.jetFilter);
      this.jetFilter.connect(this.jetGain);
      this.jetGain.connect(this.aircraftPanner);
      this.jetNoiseSrc.start();
      this.jetWhineOsc.start();

      // Prop branch: soft dual-harmonic piston hum through bandpass filter
      this.propOsc = this.ctx.createOscillator();
      this.propOsc.type = 'sawtooth';
      this.propOsc.frequency.value = 82;
      this.propOsc2 = this.ctx.createOscillator();
      this.propOsc2.type = 'triangle';
      this.propOsc2.frequency.value = 164;
      const propSubGain = this.ctx.createGain();
      propSubGain.gain.value = 0.45;
      this.propFilter = this.ctx.createBiquadFilter();
      this.propFilter.type = 'lowpass';
      this.propFilter.frequency.value = 310;
      this.propFilter.Q.value = 1.6;
      this.propGain = this.ctx.createGain();
      this.propGain.gain.value = 0;

      this.propOsc.connect(this.propFilter);
      this.propOsc2.connect(propSubGain);
      propSubGain.connect(this.propFilter);
      this.propFilter.connect(this.propGain);
      this.propGain.connect(this.aircraftPanner);
      this.propOsc.start();
      this.propOsc2.start();
    } catch {
      this.ctx = null;
    }
  }

  public setPreferences(volume: number, muted: boolean): void {
    this.masterVolume = volume;
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : volume, this.ctx.currentTime, 0.05);
    }
  }

  public updateListener(camera: THREE.Camera): void {
    if (!this.ctx) return;
    const listener = this.ctx.listener;
    if (!listener) return;

    camera.getWorldPosition(this.tmpListenerPos);
    camera.getWorldDirection(this.tmpListenerFwd);
    camera.getWorldQuaternion(this.tmpListenerQuat);
    this.tmpListenerUp.set(0, 1, 0).applyQuaternion(this.tmpListenerQuat).normalize();

    const now = this.ctx.currentTime;
    const tc = 0.02;

    if (typeof listener.positionX !== 'undefined' && listener.positionX) {
      listener.positionX.setTargetAtTime(this.tmpListenerPos.x, now, tc);
      listener.positionY.setTargetAtTime(this.tmpListenerPos.y, now, tc);
      listener.positionZ.setTargetAtTime(this.tmpListenerPos.z, now, tc);
    } else if (typeof listener.setPosition === 'function') {
      listener.setPosition(this.tmpListenerPos.x, this.tmpListenerPos.y, this.tmpListenerPos.z);
    }

    if (typeof listener.forwardX !== 'undefined' && listener.forwardX) {
      listener.forwardX.setTargetAtTime(this.tmpListenerFwd.x, now, tc);
      listener.forwardY.setTargetAtTime(this.tmpListenerFwd.y, now, tc);
      listener.forwardZ.setTargetAtTime(this.tmpListenerFwd.z, now, tc);
      listener.upX.setTargetAtTime(this.tmpListenerUp.x, now, tc);
      listener.upY.setTargetAtTime(this.tmpListenerUp.y, now, tc);
      listener.upZ.setTargetAtTime(this.tmpListenerUp.z, now, tc);
    } else if (typeof listener.setOrientation === 'function') {
      listener.setOrientation(
        this.tmpListenerFwd.x,
        this.tmpListenerFwd.y,
        this.tmpListenerFwd.z,
        this.tmpListenerUp.x,
        this.tmpListenerUp.y,
        this.tmpListenerUp.z
      );
    }
  }

  public updateAircraft(info: AudibleAircraftInfo | null): void {
    if (
      !this.ctx ||
      !this.aircraftPanner ||
      !this.aircraftGain ||
      !this.jetGain ||
      !this.jetFilter ||
      !this.jetNoiseSrc ||
      !this.jetWhineOsc ||
      !this.propGain ||
      !this.propFilter ||
      !this.propOsc ||
      !this.propOsc2
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    if (!info || this.muted) {
      this.aircraftGain.gain.setTargetAtTime(0, now, 0.28);
      this.jetGain.gain.setTargetAtTime(0, now, 0.25);
      this.propGain.gain.setTargetAtTime(0, now, 0.25);
      return;
    }

    this.setPannerPosition(this.aircraftPanner, info.pos.x, info.pos.y, info.pos.z, now, 0.08);

    const doppler = THREE.MathUtils.clamp(info.dopplerRatio, 0.72, 1.38);
    const nearFactor = 1 - THREE.MathUtils.clamp(info.distanceM / 4500, 0, 1);
    // Smooth roll-out toward the 4500 m audible horizon so flyovers fade naturally.
    const horizonFade = 1 - THREE.MathUtils.smoothstep(info.distanceM, 2800, 4500);

    this.aircraftGain.gain.setTargetAtTime(horizonFade, now, 0.16);

    if (info.isJet) {
      const targetJetGain = 0.28 * (0.55 + 0.45 * nearFactor);
      this.jetGain.gain.setTargetAtTime(targetJetGain, now, 0.2);
      this.propGain.gain.setTargetAtTime(0, now, 0.18);
      this.jetFilter.frequency.setTargetAtTime((280 + 300 * nearFactor) * doppler, now, 0.12);
      this.jetNoiseSrc.playbackRate.setTargetAtTime(doppler, now, 0.1);
      this.jetWhineOsc.frequency.setTargetAtTime(235 * doppler, now, 0.1);
    } else {
      const targetPropGain = 0.09 * (0.55 + 0.45 * nearFactor);
      this.jetGain.gain.setTargetAtTime(0, now, 0.18);
      this.propGain.gain.setTargetAtTime(targetPropGain, now, 0.2);
      this.propFilter.frequency.setTargetAtTime((260 + 210 * nearFactor) * doppler, now, 0.12);
      this.propOsc.frequency.setTargetAtTime(82 * doppler, now, 0.1);
      this.propOsc2.frequency.setTargetAtTime(164 * doppler, now, 0.1);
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
    if (!this.ctx || !this.windGain || !this.windFilter || !this.rainGain || !this.creekGain) return;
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

    // Occasional daytime Bay Area birdsong
    if (isNightFactor < 0.45 && weather.condition !== 'rain') {
      this.birdTimer -= dt;
      if (this.birdTimer <= 0) {
        this.birdTimer = 6.5 + Math.random() * 11;
        this.playBirdCall(isRedwoodBiome);
      }
    }
  }

  public playFootstep(surface: SurfaceKind, isJogging: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const vol = isJogging ? 0.18 : 0.11;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    let dur = 0.09;
    switch (surface) {
      case 'paved':
        filter.type = 'bandpass';
        filter.frequency.value = 1150 + Math.random() * 250;
        filter.Q.value = 3.2;
        dur = 0.055;
        break;
      case 'wood':
        filter.type = 'bandpass';
        filter.frequency.value = 260 + Math.random() * 55;
        filter.Q.value = 4.5;
        dur = 0.1;
        break;
      case 'redwood-duff':
        filter.type = 'lowpass';
        filter.frequency.value = 420 + Math.random() * 90;
        dur = 0.11;
        break;
      case 'grass':
        filter.type = 'highpass';
        filter.frequency.value = 1800 + Math.random() * 400;
        dur = 0.12;
        break;
      default: // dirt & gravel crunch
        filter.type = 'bandpass';
        filter.frequency.value = 900 + Math.random() * 350;
        filter.Q.value = 1.4;
        dur = 0.095;
        break;
    }

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 2.2, dur + 0.02);
  }

  public playUphillBreath(effort: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastBreathTime < 3.5) return;
    this.lastBreathTime = now;

    const clampedEffort = THREE.MathUtils.clamp(effort, 0.15, 1.0);
    const dur = 0.68 + clampedEffort * 0.3;
    const peak = 0.018 + clampedEffort * 0.036;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const formant = this.ctx.createBiquadFilter();
    formant.type = 'bandpass';
    formant.frequency.setValueAtTime(640 + clampedEffort * 120, now);
    formant.frequency.exponentialRampToValueAtTime(380, now + dur);
    formant.Q.value = 1.25;

    const low = this.ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 1700;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0005, now);
    gain.gain.linearRampToValueAtTime(peak, now + dur * 0.24);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + dur);

    src.connect(formant);
    formant.connect(low);
    low.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 1.8, dur + 0.04);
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

  public playHawkCry(worldPos?: THREE.Vector3): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    let x: number;
    let y: number;
    let z: number;
    if (worldPos) {
      x = worldPos.x;
      y = worldPos.y;
      z = worldPos.z;
    } else {
      const ang = Math.random() * Math.PI * 2;
      const dist = 45 + Math.random() * 35;
      x = this.tmpListenerPos.x + Math.cos(ang) * dist;
      y = this.tmpListenerPos.y + 28 + Math.random() * 24;
      z = this.tmpListenerPos.z + Math.sin(ang) * dist;
    }

    const panner = this.createSpatialPanner(x, y, z, 35, 650, 0.85, now);

    const osc = this.ctx.createOscillator();
    const oscHarm = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const harmGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(2520, now);
    osc.frequency.exponentialRampToValueAtTime(1420, now + 0.72);

    oscHarm.type = 'triangle';
    oscHarm.frequency.setValueAtTime(3780, now);
    oscHarm.frequency.exponentialRampToValueAtTime(2150, now + 0.68);
    harmGain.gain.value = 0.28;

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2150, now);
    filter.frequency.exponentialRampToValueAtTime(1600, now + 0.7);
    filter.Q.value = 4.6;

    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.065, now + 0.055);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.78);

    osc.connect(filter);
    oscHarm.connect(harmGain);
    harmGain.connect(filter);
    filter.connect(g);
    g.connect(panner);
    panner.connect(this.masterGain);

    osc.onended = () => {
      try {
        panner.disconnect();
      } catch {
        // already disconnected
      }
    };
    osc.start(now);
    oscHarm.start(now);
    osc.stop(now + 0.82);
    oscHarm.stop(now + 0.82);
  }

  private createSpatialPanner(
    x: number,
    y: number,
    z: number,
    refDistance: number,
    maxDistance: number,
    rolloffFactor: number,
    now: number
  ): PannerNode {
    const panner = this.ctx!.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = refDistance;
    panner.maxDistance = maxDistance;
    panner.rolloffFactor = rolloffFactor;
    this.setPannerPosition(panner, x, y, z, now, 0);
    return panner;
  }

  private setPannerPosition(
    panner: PannerNode,
    x: number,
    y: number,
    z: number,
    now: number,
    timeConstant: number
  ): void {
    if (typeof panner.positionX !== 'undefined' && panner.positionX) {
      if (timeConstant > 0) {
        panner.positionX.setTargetAtTime(x, now, timeConstant);
        panner.positionY.setTargetAtTime(y, now, timeConstant);
        panner.positionZ.setTargetAtTime(z, now, timeConstant);
      } else {
        panner.positionX.setValueAtTime(x, now);
        panner.positionY.setValueAtTime(y, now);
        panner.positionZ.setValueAtTime(z, now);
      }
    } else if (typeof panner.setPosition === 'function') {
      panner.setPosition(x, y, z);
    }
  }

  private pickBirdSpecies(isRedwood: boolean): BirdSpecies {
    this.birdCycleIdx++;
    if (isRedwood) {
      const r = this.birdCycleIdx % 4;
      return r === 0 ? 'scrub-jay' : 'hermit-thrush';
    }
    const r = this.birdCycleIdx % 5;
    if (r === 0 || r === 2) return 'meadowlark';
    if (r === 1 || r === 3) return 'quail';
    return 'scrub-jay';
  }

  private playBirdCall(isRedwood: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const ang = Math.random() * Math.PI * 2;
    const dist = 18 + Math.random() * 34;
    const px = this.tmpListenerPos.x + Math.cos(ang) * dist;
    const py = this.tmpListenerPos.y + 3 + Math.random() * 11;
    const pz = this.tmpListenerPos.z + Math.sin(ang) * dist;

    const panner = this.createSpatialPanner(px, py, pz, 12, 180, 1.0, now);
    panner.connect(this.masterGain);

    const species = this.pickBirdSpecies(isRedwood);
    const cleanup = () => {
      try {
        panner.disconnect();
      } catch {
        // already disconnected
      }
    };

    if (species === 'meadowlark') {
      // Western Meadowlark: bright cascading flute phrase
      const notes = [2650, 3220, 2940, 2380, 2760, 2040];
      notes.forEach((freq, idx) => {
        if (!this.ctx) return;
        const t = now + idx * 0.125;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        osc.frequency.exponentialRampToValueAtTime(freq * (idx % 2 === 0 ? 1.04 : 0.86), t + 0.11);
        g.gain.setValueAtTime(0.0005, t);
        g.gain.linearRampToValueAtTime(0.052, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0005, t + 0.12);
        osc.connect(g);
        g.connect(panner);
        if (idx === notes.length - 1) osc.onended = cleanup;
        osc.start(t);
        osc.stop(t + 0.13);
      });
    } else if (species === 'quail') {
      // California Quail: classic 3-note "chi-CA-go!"
      const phrase = [
        { offset: 0.0, f0: 1520, f1: 1840, dur: 0.1, peak: 0.036 },
        { offset: 0.14, f0: 2150, f1: 2320, dur: 0.24, peak: 0.072 },
        { offset: 0.42, f0: 1960, f1: 1480, dur: 0.19, peak: 0.044 },
      ];
      phrase.forEach((n, idx) => {
        if (!this.ctx) return;
        const t = now + n.offset;
        const osc = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(n.f0, t);
        osc.frequency.exponentialRampToValueAtTime(n.f1, t + n.dur);
        filter.type = 'bandpass';
        filter.frequency.value = (n.f0 + n.f1) * 0.5;
        filter.Q.value = 3.2;
        g.gain.setValueAtTime(0.0005, t);
        g.gain.linearRampToValueAtTime(n.peak, t + 0.025);
        g.gain.exponentialRampToValueAtTime(0.0005, t + n.dur);
        osc.connect(filter);
        filter.connect(g);
        g.connect(panner);
        if (idx === phrase.length - 1) osc.onended = cleanup;
        osc.start(t);
        osc.stop(t + n.dur + 0.02);
      });
    } else if (species === 'scrub-jay') {
      // California Scrub-Jay: rhythmic raspy "shreek-shreek"
      const calls = [0, 0.34];
      calls.forEach((offset, idx) => {
        if (!this.ctx) return;
        const t = now + offset;
        const dur = 0.21;
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(2150, t);
        osc.frequency.exponentialRampToValueAtTime(1420, t + dur);

        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1950, t);
        filter.frequency.exponentialRampToValueAtTime(1500, t + dur);
        filter.Q.value = 2.8;

        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0005, t);
        g.gain.linearRampToValueAtTime(0.04, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0005, t + dur);

        osc.connect(filter);
        if (this.noiseBuffer) {
          const nSrc = this.ctx.createBufferSource();
          nSrc.buffer = this.noiseBuffer;
          const nGain = this.ctx.createGain();
          nGain.gain.value = 0.45;
          nSrc.connect(nGain);
          nGain.connect(filter);
          nSrc.start(t, Math.random() * 1.5, dur + 0.02);
        }
        filter.connect(g);
        g.connect(panner);
        if (idx === calls.length - 1) osc.onended = cleanup;
        osc.start(t);
        osc.stop(t + dur + 0.02);
      });
    } else {
      // Hermit Thrush: clear resonant flute tone followed by high ethereal chord
      const seq = [
        { offset: 0.0, freq: 1860, dur: 0.34, peak: 0.048 },
        { offset: 0.36, freq: 2480, dur: 0.14, peak: 0.036 },
        { offset: 0.48, freq: 2960, dur: 0.16, peak: 0.034 },
        { offset: 0.62, freq: 2210, dur: 0.18, peak: 0.032 },
        { offset: 0.78, freq: 3320, dur: 0.22, peak: 0.026 },
      ];
      seq.forEach((n, idx) => {
        if (!this.ctx) return;
        const t = now + n.offset;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(n.freq, t);
        osc.frequency.exponentialRampToValueAtTime(n.freq * 1.03, t + n.dur);
        g.gain.setValueAtTime(0.0005, t);
        g.gain.linearRampToValueAtTime(n.peak, t + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0005, t + n.dur);
        osc.connect(g);
        g.connect(panner);
        if (idx === seq.length - 1) osc.onended = cleanup;
        osc.start(t);
        osc.stop(t + n.dur + 0.02);
      });
    }
  }
}
