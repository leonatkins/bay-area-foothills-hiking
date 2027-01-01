import * as T from 'three';
import { LiveWeatherSnapshot } from '../types';
import { setMarineWeather } from './marine';
import { cloudMap, cloudFields, opticalDepth, type Satellite } from './cloudMap';
import { clouds } from './clouds';

type Level = { wind: number[]; cover: number; height: number; humidity: number };
type Weather = {
  time: number;
  profile?: {
    time: number;
    levels: Level[];
    lcl: number;
    rain: number;
    code: number;
    cape: number;
    temperature: number;
    surfaceRH?: number;
    wind10?: number[];
  };
  airport?: {
    time: number;
    id: string;
    rain?: boolean;
    thunder?: boolean;
    layers: { feet: number; cover: string; type?: string }[];
  };
  satellite?: Satellite;
};

function gridTexture() {
  const map = new T.DataTexture(new Uint8Array(4), 1, 1);
  map.magFilter = map.minFilter = T.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function weatherSky(elevation: number) {
  const layers = [0, 1, 2].map(() => new T.Vector4());
  const bounds = layers.map(() => new T.Vector2());
  const forms = layers.map(() => new T.Vector3());
  const winds = layers.map(() => new T.Vector2());
  const shifts = layers.map(() => new T.Vector2());
  const map = gridTexture();
  const motion = gridTexture();
  const typeMap = gridTexture();
  const optics = { cover: 0, ice: 0, depth: 0, low: 0, humidity: 0.5 };

  let nearby: ReturnType<typeof cloudMap> | null = null;
  let nextSample = 0;
  let formationLabel = '';
  let statusLabel = 'Offline sky';
  let hasLiveSky = false;
  let connected = false;
  let timerId: number | null = null;
  let lastFallbackKey = '';

  const uniforms = {
    typeMap: { value: typeMap },
    bounds: { value: bounds },
    decks: { value: layers },
    forms: { value: forms },
    shifts: { value: shifts },
    coverageMap: { value: map },
    motionMap: { value: motion },
    mapSize: { value: 0 },
    elapsed: { value: 0 },
    observer: { value: new T.Vector3() },
    lowerDeck: { value: 0 },
  };
  let scanClock = 0;
  let last = performance.now();
  let shade = 0.05;

  function sampleLocal(field: ReturnType<typeof cloudMap>) {
    const { cover, motion: mot, types } = field;
    const width = Math.sqrt(types.length / 4);
    const center = (width - 1) / 2;
    const spacing = uniforms.mapSize.value / width;
    const weights = new Float32Array(clouds.length);
    let count = 0;
    let ice = 0;
    let depth = 0;
    let low = 0;
    let area = 0;
    for (let y = -4; y <= 4; y++) {
      for (let x = -4; x <= 4; x++) {
        const start = 4 * ((center + y) * width + center + x);
        const drift = (channel: number) => ((mot[start + channel] - 128) / 1.9) * uniforms.elapsed.value * 0.001;
        const u = center + x + Math.round((uniforms.observer.value.x - drift(0)) / spacing);
        const v = center + y + Math.round((uniforms.observer.value.z - drift(1)) / spacing);
        if (u < 0 || u >= width || v < 0 || v >= width) continue;
        const i = 4 * (v * width + u);
        if (!mot[i + 3]) continue;
        count++;
        const id = types[i] - 1;
        if (id < 0) continue;
        const amount = Math.min(1, (cover[i] + cover[i + 1] + cover[i + 2]) / 255);
        area += amount;
        low += cover[i] / 255;
        weights[id] += amount;
        depth += amount * (opticalDepth(types[i + 1]) ?? clouds[id][7]);
        ice += amount * (types[i + 2] === 4 ? 1 : types[i + 2] === 3 ? 0.5 : 0);
      }
    }
    if (!count) return;
    optics.cover = area / count;
    optics.low = Math.max(low / count, uniforms.lowerDeck.value * optics.cover);
    optics.depth = area ? depth / area : 0;
    optics.ice = area ? ice / area : 0;
    const names = clouds
      .map(([name], i) => ({ name: name.split(' ')[0], weight: weights[i] }))
      .filter((t) => t.weight > area * 0.12)
      .sort((a, b) => b.weight - a.weight);
    const summary = Array.from(new Set(names.map((t) => t.name))).slice(0, 2);
    formationLabel = summary.length ? 'Likely nearby · ' + summary.join(' and ') : 'Clear nearby';
  }

  function update(camera: T.Camera) {
    const now = performance.now();
    const dt = Math.min(0.25, Math.max(0, (now - last) / 1000));
    last = now;
    shifts.forEach((s, i) => s.addScaledVector(winds[i], dt * 0.001));
    uniforms.elapsed.value = Math.max(0, (now - scanClock) / 1000);
    uniforms.observer.value.copy(camera.position).multiplyScalar(0.001);
    uniforms.observer.value.y += elevation * 0.001;
    if (nearby && now >= nextSample) {
      sampleLocal(nearby);
      nextSample = now + 2000;
    }
    return shade;
  }

  function apply(data?: Weather) {
    const sat = data?.satellite;
    const p = data?.profile;
    const report = data?.airport;
    const ceiling = report?.layers.find((l) => l.feet > 0 && ['BKN', 'OVC', 'VV'].includes(l.cover));
    const lowest = ceiling ?? report?.layers.find((l) => l.feet > 0);
    setMarineWeather(p, lowest?.feet);
    optics.humidity = T.MathUtils.clamp((p?.levels[0]?.humidity ?? 50) * 0.01, 0, 1);
    const low = lowest ? Math.max(0.16, lowest.feet * 0.0003048) : elevation * 0.001 + (p?.lcl ?? 850) / 1000;
    const thunder = report?.thunder || (p?.code ?? 0) >= 95 || report?.layers.some((l) => l.type === 'CB');
    const levels =
      p?.levels ??
      [0.35, 0.49, 0.19].map((cover, i) => ({ cover, wind: [0, 0], height: [850, 3500, 9000][i], humidity: 50 }));
    const codes = [
      thunder ? 5 : report?.rain || (p?.rain ?? 0) > 0.15 ? 6 : p && p.cape > 450 ? 4 : low < 0.5 ? 1 : levels[0].cover > 0.55 ? 2 : 3,
      levels[1].cover > 0.68 ? 7 : levels[1].wind[0] > 14 && levels[1].humidity > 65 ? 8 : 0,
      levels[2].cover > 0.65 ? 10 : levels[2].humidity > 70 ? 11 : 9,
    ];
    const dominant = levels.reduce((best, l, i) => (l.cover > levels[best].cover ? i : best), 0);
    const field = sat
      ? cloudMap(sat, p?.temperature ?? 15, levels[dominant].wind, [low + 0.55, 4.2, 9][dominant], {
          thunder,
          rain: report?.rain || (p?.rain ?? 0) > 0.15,
          cape: p?.cape,
          towering: report?.layers.some((l) => l.type === 'TCU'),
          wave: codes[1] === 8,
        })
      : null;
    nearby = field;
    nextSample = 0;
    if (sat && field) {
      uniforms.mapSize.value = sat.width * sat.spacing;
      scanClock = performance.now() - Math.max(0, data!.time - sat.time) * 1000;
    } else {
      uniforms.mapSize.value = 0;
    }
    // Only infer an obscured lower ceiling with local overcast evidence.
    uniforms.lowerDeck.value = field && field.local > 0.8 && ceiling && low < 2.7 ? (ceiling.cover === 'OVC' ? 0.94 : 0.68) : 0;
    const measured = sat?.motion;
    const moving =
      measured && p
        ? levels.reduce((best, l, i) => {
            const diff = (w: number[]) => Math.hypot(w[0] - measured.wind[0], w[1] - measured.wind[1]);
            return l.cover > 0.15 && diff(l.wind) < diff(levels[best].wind) ? i : best;
          }, dominant)
        : dominant;
    let transmission = 1;
    levels.forEach((level, i) => {
      const [, family, base, depth, scale, stretch, , extinction] = clouds[codes[i]];
      const top = field?.tops[i] || 0;
      const fallback = i === 0 ? Math.min(2.3, low) : Math.max(i === 1 ? 2.5 : 6, level.height * 0.001 || base);
      const thickness = top
        ? Math.max(Math.min(depth, Math.max(0.3, top * 0.42)), Math.min(0.24 * top, (field!.high[i] - field!.low[i]) * 0.18))
        : depth;
      const altitude = top ? Math.max(0.16, top - thickness) : fallback;
      layers[i].set(i === 0 && uniforms.lowerDeck.value ? low : altitude, thickness, scale, stretch);
      // March only the occupied altitude range. Each sample tests the
      // individual cell height, including narrow bands over the horizon.
      const bottom = layers[i].x;
      const min = field && top ? Math.max(0.12, Math.min(bottom, field.low[i] - thickness)) : bottom;
      const max = field && top ? Math.max(bottom + thickness, field.high[i]) : bottom + thickness;
      bounds[i].set(min, max - min);
      const cover = level.cover;
      forms[i].set(family, cover, extinction);
      winds[i].fromArray(measured && (i === moving || !p) ? measured.wind : level.wind);
      transmission *= 1 - cover * (1 - Math.exp(-extinction * 0.52));
    });
    if (field && sat) {
      const { density, shape } = cloudFields(field, sat.spacing, clouds, {
        cover: uniforms.lowerDeck.value,
        profile: codes[0],
        top: layers[0].x + layers[0].y,
      });
      for (const [tex, bytes] of [
        [map, density],
        [motion, field.motion],
        [typeMap, shape],
      ] as const) {
        tex.dispose();
        tex.image = { data: bytes, width: sat.width, height: tex === motion ? sat.width : 3 * sat.width };
        tex.needsUpdate = true;
      }
    } else {
      formationLabel = '';
      optics.cover = 1 - transmission;
      optics.depth = clouds[codes[dominant]][7];
      optics.low = levels[0].cover;
      optics.ice = levels[2].cover;
    }
    shade = field ? 0.8 * field.local + 0.2 * (1 - transmission) : (1 - transmission) * 0.65;
  }

  /**
   * Drives clouds, marine fog, and wind from the app's Open-Meteo LiveWeatherSnapshot
   * whenever the Vercel GOES-West `/api/sky` endpoint is unavailable.
   */
  function syncFallbackWeather(snapshot: LiveWeatherSnapshot) {
    if (hasLiveSky) return;
    const key = [
      snapshot.condition,
      Math.round(snapshot.cloudCoverPct),
      Math.round(snapshot.humidityPct),
      Math.round(snapshot.windMph),
      Math.round(snapshot.windDirectionDeg),
      snapshot.precipMm.toFixed(1),
    ].join('|');
    if (key === lastFallbackKey) return;
    lastFallbackKey = key;

    const cFrac = T.MathUtils.clamp(snapshot.cloudCoverPct / 100, 0, 1);
    const speedMs = Math.max(0.2, snapshot.windMph * 0.44704);
    const dirRad = T.MathUtils.degToRad(snapshot.windDirectionDeg);
    // Meteorological bearing = direction wind blows FROM; convert to east/south velocity vector.
    const wx = -Math.sin(dirRad) * speedMs;
    const wz = Math.cos(dirRad) * speedMs;
    const isFog = snapshot.condition === 'fog';
    const isRain = snapshot.condition === 'rain' || snapshot.condition === 'drizzle' || snapshot.precipMm > 0.1;
    const code = isFog ? 45 : snapshot.condition === 'rain' ? 61 : snapshot.condition === 'drizzle' ? 51 : 0;
    const lowCover = isFog ? Math.max(cFrac, 0.72) : isRain ? Math.max(cFrac, 0.82) : cFrac * 0.68;
    const midCover = isRain ? Math.max(cFrac * 0.9, 0.65) : cFrac * 0.55;
    const highCover = T.MathUtils.clamp(cFrac * 0.42, 0.04, 0.75);
    const rh = T.MathUtils.clamp(snapshot.humidityPct, 10, 100);
    const lcl = isFog ? 120 : Math.max(220, (100 - rh) * 26);

    apply({
      time: Date.now() / 1000,
      profile: {
        time: Date.now() / 1000,
        lcl,
        rain: snapshot.precipMm,
        code,
        cape: 0,
        temperature: ((snapshot.tempF - 32) * 5) / 9,
        surfaceRH: rh,
        wind10: [wx, wz],
        levels: [
          { cover: lowCover, wind: [wx * 1.4, wz * 1.4], height: isFog ? 420 : 1050, humidity: rh },
          { cover: midCover, wind: [wx * 2.1, wz * 2.1], height: 3600, humidity: Math.max(25, rh - 12) },
          { cover: highCover, wind: [wx * 3.0, wz * 3.0], height: 9200, humidity: Math.max(20, rh - 25) },
        ],
      },
    });
    statusLabel = snapshot.isLiveApi ? 'Open-Meteo' : 'Offline sky';
  }

  apply();

  function connect(redraw?: () => void) {
    if (connected) return;
    connected = true;
    let expires = 0;
    let previous: Weather | undefined;

    async function refresh() {
      if (!connected) return;
      try {
        const res = await fetch('/api/sky', { signal: AbortSignal.timeout(20000) });
        const contentType = res.headers.get('content-type') || '';
        if (!res.ok || !contentType.includes('application/json')) throw Error('Unavailable');
        const data: Weather = await res.json();
        if (!connected) return;
        if (!data.profile && !data.satellite) throw Error();
        const clockDelta = Date.now() / 1000 - data.time;
        const age = Math.max(0, Number(res.headers.get('Age')) || 0, Math.abs(clockDelta) < 3600 ? clockDelta : 0);
        data.time += age;
        const sat = data.satellite;
        if (sat && data.time - sat.time > 1200) delete data.satellite;
        if (!data.profile && previous?.profile && data.time - previous.profile.time < 5400) data.profile = previous.profile;
        if (!data.airport && previous?.airport && data.time - previous.airport.time < 5400) data.airport = previous.airport;
        if (
          previous?.satellite &&
          data.time - previous.satellite.time < 1200 &&
          (!data.satellite || previous.satellite.time > data.satellite.time)
        ) {
          data.satellite = previous.satellite;
        }
        if (!data.profile && !data.satellite) throw Error();
        previous = data;
        hasLiveSky = true;
        apply(data);
        const time = new Date((data.satellite?.time ?? data.time) * 1000).toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
          timeZone: 'America/Los_Angeles',
        });
        statusLabel = [data.satellite ? 'GOES-West ' + time + ' PT' : 'Model ' + time + ' PT', data.airport?.id, data.profile ? 'Open-Meteo' : undefined]
          .filter(Boolean)
          .join(' · ');
        expires = Date.now() + (data.satellite ? 1200 - data.time + data.satellite.time : 900) * 1000;
      } catch {
        if (!connected) return;
        if (Date.now() > expires) {
          hasLiveSky = false;
          lastFallbackKey = '';
          statusLabel = 'Offline sky · Weather unavailable';
        } else {
          statusLabel = 'Last weather update · Retrying';
        }
      }
      redraw?.();
      if (connected) {
        timerId = window.setTimeout(refresh, 120000);
      }
    }

    if (typeof window !== 'undefined' && window.location.protocol !== 'file:') {
      void refresh();
    } else {
      statusLabel = 'Offline sky';
    }
  }

  function dispose() {
    connected = false;
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    map.dispose();
    motion.dispose();
    typeMap.dispose();
  }

  return {
    uniforms,
    update,
    connect,
    syncFallbackWeather,
    optics,
    dispose,
    get formationLabel() {
      return formationLabel;
    },
    get statusLabel() {
      return statusLabel;
    },
    get hasLiveSky() {
      return hasLiveSky;
    },
  };
}
