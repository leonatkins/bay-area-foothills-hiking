import {
  BulletinState,
  HourlyForecastEntry,
  LiveWeatherSnapshot,
  PrintedForecastSheet,
  TrailDefinition,
  WeatherCondition,
} from '../types';
import {
  loadBulletinStates,
  loadCarriedForecast,
  saveBulletinStates,
  saveCarriedForecast,
} from '../game/storage';

const CACHE_TTL_MS = 15 * 60 * 1000;
const BULLETIN_REFILL_MS = 15 * 60 * 1000;

function wmoToCondition(code: number): { condition: WeatherCondition; label: string } {
  if (code === 0) return { condition: 'clear', label: 'Clear Skies' };
  if (code === 1 || code === 2) return { condition: 'partly-cloudy', label: 'Partly Cloudy' };
  if (code === 3) return { condition: 'overcast', label: 'Overcast' };
  if (code === 45 || code === 48) return { condition: 'fog', label: 'Coastal Fog' };
  if (code >= 51 && code <= 57) return { condition: 'drizzle', label: 'Light Drizzle' };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82) || code >= 95) {
    return { condition: 'rain', label: 'Rain Showers' };
  }
  return { condition: 'partly-cloudy', label: 'Partly Cloudy' };
}

export interface PacificTimeParts {
  hours24: number;
  minutes: number;
  seconds: number;
  decimalHours: number;
  dateLabel: string;
  timeLabel: string;
}

export class WeatherAndClockSystem {
  private readonly cache = new Map<string, LiveWeatherSnapshot>();
  private readonly pending = new Map<string, Promise<LiveWeatherSnapshot>>();
  private bulletinStates: Record<string, BulletinState>;
  private carriedForecast: PrintedForecastSheet | null;
  private benchOffsetMinutes = 0;

  constructor() {
    this.bulletinStates = loadBulletinStates();
    this.carriedForecast = loadCarriedForecast();
  }

  /** Returns live America/Los_Angeles Pacific Time + any resting-on-bench offset */
  public getPacificTime(): PacificTimeParts {
    const now = new Date(Date.now() + this.benchOffsetMinutes * 60 * 1000);
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hour12: false,
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(now);

    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0';
    const rawH = parseInt(get('hour'), 10);
    const hours24 = rawH === 24 ? 0 : rawH;
    const minutes = parseInt(get('minute'), 10);
    const seconds = parseInt(get('second'), 10);
    const month = get('month').toUpperCase();
    const day = get('day');
    const h12 = hours24 % 12 || 12;
    const ampm = hours24 >= 12 ? 'PM' : 'AM';
    const mm = String(minutes).padStart(2, '0');

    return {
      hours24,
      minutes,
      seconds,
      decimalHours: hours24 + minutes / 60 + seconds / 3600,
      dateLabel: `${month} ${day}`,
      timeLabel: `${h12}:${mm} ${ampm} PT`,
    };
  }

  public advanceBenchTime(deltaMinutes: number): void {
    this.benchOffsetMinutes += deltaMinutes;
  }

  public resetBenchTimeOffset(): void {
    this.benchOffsetMinutes = 0;
  }

  /** Gets cached or fallback weather synchronously, and refreshes live Open-Meteo in background */
  public getWeatherImmediate(trail: TrailDefinition): LiveWeatherSnapshot {
    const existing = this.cache.get(trail.id);
    if (existing) return existing;
    const fallback = this.buildFallbackWeather(trail);
    this.cache.set(trail.id, fallback);
    return fallback;
  }

  public async fetchLiveWeather(trail: TrailDefinition): Promise<LiveWeatherSnapshot> {
    const cached = this.cache.get(trail.id);
    if (cached && cached.isLiveApi && Date.now() - cached.fetchedAtMs < CACHE_TTL_MS) {
      return cached;
    }

    const existingReq = this.pending.get(trail.id);
    if (existingReq) return existingReq;

    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${trail.lat}&longitude=${trail.lon}` +
      `&current=temperature_2m,relative_humidity_2m,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,precipitation` +
      `&hourly=temperature_2m,weather_code,wind_speed_10m,precipitation_probability` +
      `&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=America%2FLos_Angeles&forecast_days=1`;

    const promise = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json) => {
        const cur = json.current ?? {};
        const mapped = wmoToCondition(Number(cur.weather_code ?? 0));

        const hourly: HourlyForecastEntry[] = [];
        const hTimes: string[] = json.hourly?.time ?? [];
        const hTemps: number[] = json.hourly?.temperature_2m ?? [];
        const hCodes: number[] = json.hourly?.weather_code ?? [];
        const hWinds: number[] = json.hourly?.wind_speed_10m ?? [];
        const hPrecip: number[] = json.hourly?.precipitation_probability ?? [];

        // Sample 6 evenly spaced time slots across the day (7am, 10am, 1pm, 4pm, 7pm, 10pm)
        const targetHours = [7, 10, 13, 16, 19, 22];
        for (const hr of targetHours) {
          const idx = Math.min(hTimes.length - 1, hr);
          if (idx >= 0) {
            const hm = wmoToCondition(Number(hCodes[idx] ?? 0));
            const h12 = hr % 12 || 12;
            const ampm = hr >= 12 ? 'PM' : 'AM';
            hourly.push({
              hourLabel: `${h12} ${ampm}`,
              tempF: Math.round(Number(hTemps[idx] ?? 62)),
              condition: hm.condition,
              conditionLabel: hm.label,
              windMph: Math.round(Number(hWinds[idx] ?? 7)),
              precipPct: Math.round(Number(hPrecip[idx] ?? 0)),
            });
          }
        }

        const snap: LiveWeatherSnapshot = {
          trailId: trail.id,
          trailName: trail.name,
          city: trail.city,
          fetchedAtMs: Date.now(),
          isLiveApi: true,
          tempF: Math.round(Number(cur.temperature_2m ?? 62)),
          humidityPct: Math.round(Number(cur.relative_humidity_2m ?? 58)),
          cloudCoverPct: Math.round(Number(cur.cloud_cover ?? 22)),
          windMph: Math.round(Number(cur.wind_speed_10m ?? 8)),
          windDirectionDeg: Math.round(Number(cur.wind_direction_10m ?? 285)),
          precipMm: Number(cur.precipitation ?? 0),
          condition: mapped.condition,
          conditionLabel: mapped.label,
          hourly: hourly.length > 0 ? hourly : this.buildFallbackHourly(trail),
        };
        this.cache.set(trail.id, snap);

        // If player hasn't carried any forecast paper yet, initialize their starting paper once from initial trail
        if (!this.carriedForecast) {
          this.carriedForecast = this.printSheetFromLive(snap);
          saveCarriedForecast(this.carriedForecast);
        }

        return snap;
      })
      .catch(() => {
        const fb = this.buildFallbackWeather(trail);
        this.cache.set(trail.id, fb);
        if (!this.carriedForecast) {
          this.carriedForecast = this.printSheetFromLive(fb);
          saveCarriedForecast(this.carriedForecast);
        }
        return fb;
      })
      .finally(() => {
        this.pending.delete(trail.id);
      });

    this.pending.set(trail.id, promise);
    return promise;
  }

  public getCarriedForecast(defaultTrail: TrailDefinition): PrintedForecastSheet {
    if (!this.carriedForecast) {
      const snap = this.getWeatherImmediate(defaultTrail);
      this.carriedForecast = this.printSheetFromLive(snap);
      saveCarriedForecast(this.carriedForecast);
    }
    return this.carriedForecast;
  }

  public hasBulletinSheet(bulletinId: string): boolean {
    const st = this.bulletinStates[bulletinId];
    return st ? st.hasSheet : true;
  }

  /** Takes the printed forecast sheet from a Trail Bulletin, replacing the hiker's static carried sheet */
  public takeForecastFromBulletin(
    bulletinId: string,
    trail: TrailDefinition
  ): PrintedForecastSheet | null {
    if (!this.hasBulletinSheet(bulletinId)) return null;

    const live = this.getWeatherImmediate(trail);
    const printed = this.printSheetFromLive(live);
    this.carriedForecast = printed;
    saveCarriedForecast(printed);

    this.bulletinStates[bulletinId] = {
      hasSheet: false,
      lastTakenAtMs: Date.now(),
    };
    saveBulletinStates(this.bulletinStates);
    return printed;
  }

  /**
   * Silently replenishes a Trail Bulletin 15 minutes after being taken,
   * ONLY while the player is not looking at it.
   */
  public checkBulletinRefill(bulletinId: string, isPlayerLookingAtBoard: boolean): boolean {
    const st = this.bulletinStates[bulletinId];
    if (!st || st.hasSheet) return true;
    if (isPlayerLookingAtBoard) return false;
    if (Date.now() - st.lastTakenAtMs >= BULLETIN_REFILL_MS) {
      this.bulletinStates[bulletinId] = {
        hasSheet: true,
        lastTakenAtMs: st.lastTakenAtMs,
      };
      saveBulletinStates(this.bulletinStates);
      return true;
    }
    return false;
  }

  private printSheetFromLive(snap: LiveWeatherSnapshot): PrintedForecastSheet {
    const pt = this.getPacificTime();
    return {
      trailId: snap.trailId,
      trailName: snap.trailName,
      city: snap.city,
      issuedLabel: `${pt.dateLabel} • ${pt.timeLabel}`,
      issuedAtMs: Date.now(),
      tempF: snap.tempF,
      humidityPct: snap.humidityPct,
      windMph: snap.windMph,
      conditionLabel: snap.conditionLabel,
      hourly: snap.hourly.map((h) => ({ ...h })),
    };
  }

  private buildFallbackHourly(trail: TrailDefinition): HourlyForecastEntry[] {
    const coastal = trail.oceanDirectionDeg !== undefined;
    const baseT = coastal ? 56 : 63;
    return [
      {
        hourLabel: '7 AM',
        tempF: baseT - 8,
        condition: coastal ? 'fog' : 'partly-cloudy',
        conditionLabel: coastal ? 'Coastal Fog' : 'Morning Haze',
        windMph: 6,
        precipPct: coastal ? 15 : 5,
      },
      {
        hourLabel: '10 AM',
        tempF: baseT - 2,
        condition: 'partly-cloudy',
        conditionLabel: 'Partly Cloudy',
        windMph: 8,
        precipPct: 5,
      },
      {
        hourLabel: '1 PM',
        tempF: baseT + 5,
        condition: 'clear',
        conditionLabel: 'Clear Skies',
        windMph: coastal ? 12 : 9,
        precipPct: 0,
      },
      {
        hourLabel: '4 PM',
        tempF: baseT + 3,
        condition: 'clear',
        conditionLabel: 'Breezy Sun',
        windMph: coastal ? 14 : 11,
        precipPct: 0,
      },
      {
        hourLabel: '7 PM',
        tempF: baseT - 4,
        condition: coastal ? 'fog' : 'partly-cloudy',
        conditionLabel: coastal ? 'Marine Layer' : 'Cooling Dusk',
        windMph: 9,
        precipPct: 5,
      },
      {
        hourLabel: '10 PM',
        tempF: baseT - 9,
        condition: 'clear',
        conditionLabel: 'Clear Night',
        windMph: 5,
        precipPct: 5,
      },
    ];
  }

  private buildFallbackWeather(trail: TrailDefinition): LiveWeatherSnapshot {
    const coastal = trail.oceanDirectionDeg !== undefined;
    const hourly = this.buildFallbackHourly(trail);
    return {
      trailId: trail.id,
      trailName: trail.name,
      city: trail.city,
      fetchedAtMs: Date.now(),
      isLiveApi: false,
      tempF: coastal ? 57 : 64,
      humidityPct: coastal ? 78 : 54,
      cloudCoverPct: coastal ? 48 : 18,
      windMph: coastal ? 13 : 8,
      windDirectionDeg: 285,
      precipMm: 0,
      condition: coastal ? 'partly-cloudy' : 'clear',
      conditionLabel: coastal ? 'Coastal Breeze' : 'Clear Skies',
      hourly,
    };
  }
}
