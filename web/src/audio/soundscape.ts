import { LiveWeatherSnapshot, SurfaceKind } from '../types';

/**
 * Pure Web Audio API spatialized procedural soundscape & diegetic foley engine.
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

  private masterVolume = 0.7;
  private muted = false;
  private birdTimer = 5;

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

    // Occasional daytime birdsong (Western Meadowlark / Hermit Thrush)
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

  public playHawkCry(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(2450, now);
    osc.frequency.exponentialRampToValueAtTime(1450, now + 0.65);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1900;
    filter.Q.value = 5.0;

    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.035, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

    osc.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.75);
  }

  private playBirdCall(isRedwood: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = isRedwood ? [1850, 2320, 2100] : [2650, 3100, 2400, 2900];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.13;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * (isRedwood ? 1.06 : 0.92), t + 0.1);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.028, t + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.13);
    });
  }
}
