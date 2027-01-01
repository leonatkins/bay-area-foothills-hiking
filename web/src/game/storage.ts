import {
  BulletinState,
  GraphicsQuality,
  JournalData,
  JournalPreferences,
  PrintedForecastSheet,
  QUALITY_ORDER,
} from '../types';

const KEY_JOURNAL = 'bay_area_hiking_v2_journal';
const KEY_FORECAST = 'bay_area_hiking_v2_forecast_sheet';
const KEY_BULLETINS = 'bay_area_hiking_v2_bulletins';

function isValidQuality(q: unknown): q is GraphicsQuality {
  return typeof q === 'string' && (QUALITY_ORDER as readonly string[]).includes(q);
}

export function hasSavedQualityPreference(): boolean {
  try {
    const raw = localStorage.getItem(KEY_JOURNAL);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<JournalData>;
    return isValidQuality(parsed.preferences?.quality);
  } catch {
    return false;
  }
}

export const DEFAULT_PREFERENCES: JournalPreferences = {
  quality: 'high',
  mouseSensitivity: 1.0,
  invertY: false,
  masterVolume: 0.7,
  muted: false,
};

export function createEmptyJournal(): JournalData {
  return {
    entries: {},
    wildlife: {},
    totalMilesHiked: 0,
    totalElevationClimbedFt: 0,
    preferences: { ...DEFAULT_PREFERENCES },
  };
}

export function loadJournalData(): JournalData {
  try {
    const raw = localStorage.getItem(KEY_JOURNAL);
    if (!raw) return createEmptyJournal();
    const parsed = JSON.parse(raw) as Partial<JournalData>;
    const prefs = parsed.preferences ?? ({} as Partial<JournalPreferences>);
    return {
      entries: parsed.entries ?? {},
      wildlife: parsed.wildlife ?? {},
      totalMilesHiked: typeof parsed.totalMilesHiked === 'number' ? parsed.totalMilesHiked : 0,
      totalElevationClimbedFt:
        typeof parsed.totalElevationClimbedFt === 'number' ? parsed.totalElevationClimbedFt : 0,
      preferences: {
        ...DEFAULT_PREFERENCES,
        ...prefs,
        quality: isValidQuality(prefs.quality) ? prefs.quality : DEFAULT_PREFERENCES.quality,
      },
    };
  } catch {
    return createEmptyJournal();
  }
}

export function saveJournalData(data: JournalData): void {
  try {
    localStorage.setItem(KEY_JOURNAL, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadCarriedForecast(): PrintedForecastSheet | null {
  try {
    const raw = localStorage.getItem(KEY_FORECAST);
    if (!raw) return null;
    return JSON.parse(raw) as PrintedForecastSheet;
  } catch {
    return null;
  }
}

export function saveCarriedForecast(sheet: PrintedForecastSheet): void {
  try {
    localStorage.setItem(KEY_FORECAST, JSON.stringify(sheet));
  } catch {
    // Ignore
  }
}

export function loadBulletinStates(): Record<string, BulletinState> {
  try {
    const raw = localStorage.getItem(KEY_BULLETINS);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, BulletinState>;
  } catch {
    return {};
  }
}

export function saveBulletinStates(states: Record<string, BulletinState>): void {
  try {
    localStorage.setItem(KEY_BULLETINS, JSON.stringify(states));
  } catch {
    // Ignore
  }
}
