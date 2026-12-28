import {
  EntryTier,
  JournalData,
  JournalPreferences,
  ResolvedLandmark,
  TrailDefinition,
  WildlifeSpecies,
} from '../types';
import { createEmptyJournal, loadJournalData, saveJournalData } from './storage';

const HIKED_MIN_METERS = 40;

export class ProgressionManager {
  private data: JournalData;
  private metersWalkedSinceFastTravel = 0;
  private activeTrail: TrailDefinition | null = null;
  private spawnedTrailheadLandmarkId: string | null = null;
  private lastElevationFt: number | null = null;
  private saveTimer = 0;

  constructor() {
    this.data = loadJournalData();
  }

  public flush(): void {
    if (this.saveTimer > 0) {
      saveJournalData(this.data);
      this.saveTimer = 0;
    }
  }

  public getData(): JournalData {
    return this.data;
  }

  public getPreferences(): JournalPreferences {
    return this.data.preferences;
  }

  public updatePreferences(patch: Partial<JournalPreferences>): void {
    this.data.preferences = { ...this.data.preferences, ...patch };
    saveJournalData(this.data);
  }

  public resetProgressKeepPrefs(): void {
    const prefs = { ...this.data.preferences };
    this.data = createEmptyJournal();
    this.data.preferences = prefs;
    saveJournalData(this.data);
  }

  public onTrailLoaded(trail: TrailDefinition, trailheadLandmarkId: string): void {
    this.activeTrail = trail;
    this.spawnedTrailheadLandmarkId = trailheadLandmarkId;
    this.metersWalkedSinceFastTravel = 0;
    this.lastElevationFt = null;
  }

  public onFastTravel(destinationLandmarkId: string | null): void {
    if (destinationLandmarkId !== this.activeTrail?.landmarks[0]?.id) {
      this.spawnedTrailheadLandmarkId = null;
    } else {
      this.spawnedTrailheadLandmarkId = destinationLandmarkId;
    }
    this.metersWalkedSinceFastTravel = 0;
    this.lastElevationFt = null;
  }

  public onWalkStep(
    deltaMeters: number,
    deltaMilesDisplay: number,
    currentElevationFt: number,
    dt: number
  ): void {
    if (deltaMeters > 0) {
      this.metersWalkedSinceFastTravel += deltaMeters;
      this.data.totalMilesHiked += deltaMilesDisplay;

      // Auto-upgrade starting Trailhead to Hiked once hiker walks >= 40m from it
      if (
        this.activeTrail &&
        this.spawnedTrailheadLandmarkId &&
        this.metersWalkedSinceFastTravel >= HIKED_MIN_METERS
      ) {
        const existing = this.data.entries[this.spawnedTrailheadLandmarkId];
        if (!existing || existing.tier !== 'hiked') {
          this.data.entries[this.spawnedTrailheadLandmarkId] = {
            landmarkId: this.spawnedTrailheadLandmarkId,
            trailId: this.activeTrail.id,
            tier: 'hiked',
            recordedAtLabel: this.formatShortDate(),
          };
          saveJournalData(this.data);
        }
      }
    }

    if (this.lastElevationFt !== null) {
      const gain = currentElevationFt - this.lastElevationFt;
      if (gain > 0 && gain < 40) {
        this.data.totalElevationClimbedFt += gain;
      }
    }
    this.lastElevationFt = currentElevationFt;

    this.saveTimer += dt;
    if (this.saveTimer >= 8) {
      this.saveTimer = 0;
      saveJournalData(this.data);
    }
  }

  public getEligibleLandmarkTier(): EntryTier {
    return this.metersWalkedSinceFastTravel >= HIKED_MIN_METERS ? 'hiked' : 'visited';
  }

  public canRecordLandmark(lm: ResolvedLandmark): { canRecord: boolean; nextTier: EntryTier } {
    const nextTier = this.getEligibleLandmarkTier();
    const existing = this.data.entries[lm.def.id];
    if (!existing) return { canRecord: true, nextTier };
    if (existing.tier === 'visited' && nextTier === 'hiked') {
      return { canRecord: true, nextTier: 'hiked' };
    }
    return { canRecord: false, nextTier: existing.tier };
  }

  public recordLandmark(trailId: string, lm: ResolvedLandmark): EntryTier {
    const tier = this.getEligibleLandmarkTier();
    const existing = this.data.entries[lm.def.id];
    const finalTier: EntryTier =
      existing?.tier === 'hiked' || tier === 'hiked' ? 'hiked' : 'visited';

    this.data.entries[lm.def.id] = {
      landmarkId: lm.def.id,
      trailId,
      tier: finalTier,
      recordedAtLabel: this.formatShortDate(),
    };
    saveJournalData(this.data);
    return finalTier;
  }

  public recordWildlife(species: WildlifeSpecies, trailName: string): boolean {
    const prev = this.data.wildlife[species];
    if (prev) {
      prev.sightings += 1;
      saveJournalData(this.data);
      return false;
    }
    this.data.wildlife[species] = {
      species,
      firstSpottedTrail: trailName,
      firstSpottedDate: this.formatShortDate(),
      sightings: 1,
    };
    saveJournalData(this.data);
    return true;
  }

  public isTrailCompleted(trail: TrailDefinition): boolean {
    return trail.landmarks.every((l) => this.data.entries[l.id]?.tier === 'hiked');
  }

  public getTrailStats(trail: TrailDefinition): { visited: number; hiked: number; total: number } {
    let visited = 0;
    let hiked = 0;
    for (const l of trail.landmarks) {
      const e = this.data.entries[l.id];
      if (e) {
        visited++;
        if (e.tier === 'hiked') hiked++;
      }
    }
    return { visited, hiked, total: trail.landmarks.length };
  }

  private formatShortDate(): string {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      month: 'short',
      day: 'numeric',
    }).format(new Date());
  }
}
