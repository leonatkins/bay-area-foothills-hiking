/**
 * Live Bay Area Calendar Seasonality (ADR 0010).
 * Strictly synced to the real-world calendar date — identical formula to Desktop UE 5.3!
 *   - 0.0 = dry golden late-summer / early-fall foothills (Aug–Oct)
 *   - 1.0 = lush emerald winter / spring hills (Feb–Apr)
 */
export interface BayAreaSeasonState {
  /** 0.0 (golden dry) .. 1.0 (emerald green) */
  greenness: number;
  /** 0.0 .. 1.0 spring wildflower bloom strength (California Poppies & Lupines) */
  wildflowerBloom: number;
  /** Human-readable season name for diagnostics */
  label: string;
}

export function getLiveBayAreaSeason(date: Date = new Date()): BayAreaSeasonState {
  const startOfYear = new Date(date.getFullYear(), 0, 0);
  const diffMs = date.getTime() - startOfYear.getTime();
  const doy = Math.floor(diffMs / 86400000); // 1..366

  // Peak greenness around day 75 (mid-March), driest golden around day 258 (mid-September)
  const phase = Math.cos((2 * Math.PI * (doy - 75)) / 365.25);
  const raw = 0.5 + 0.5 * phase;
  const greenness = Math.max(0, Math.min(1, Math.pow(raw, 1.25)));

  // Wildflowers sprout lightly in late winter and peak strongly March–May
  const wildflowerBloom = Math.max(0, Math.min(1, (greenness - 0.42) / 0.58));

  const label =
    greenness > 0.72
      ? 'Emerald Winter/Spring'
      : greenness > 0.35
      ? 'Transitional Foothills'
      : 'Golden California Summer/Fall';

  return { greenness, wildflowerBloom, label };
}
