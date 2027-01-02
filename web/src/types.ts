export type LandmarkKind =
  | 'gate'
  | 'kiosk'
  | 'dish'
  | 'mission-pole'
  | 'bench'
  | 'overlook'
  | 'bridge'
  | 'lake'
  | 'signpost'
  | 'summit-marker'
  | 'barn'
  | 'rock-cairn'
  | 'radio-tower'
  | 'giant-redwood'
  | 'mine-ruins';

export type TrailSurfaceType = 'paved' | 'dirt' | 'redwood-duff' | 'gravel';
export type SurfaceKind = TrailSurfaceType | 'grass' | 'wood';

export type GraphicsQuality = 'battery' | 'low' | 'medium' | 'high' | 'ultra' | 'photorealistic';

export const QUALITY_ORDER: readonly GraphicsQuality[] = [
  'battery',
  'low',
  'medium',
  'high',
  'ultra',
  'photorealistic',
];

export type RendererBackend = 'webgpu' | 'webgl2';

export interface HardwareProbeResult {
  activeBackend: RendererBackend;
  webgpuAvailable: boolean;
  adapterName: string;
  maxTextureSize: number;
  estimatedVramGB: number;
  supportsFloat16: boolean;
  supportsCompressedTex: boolean;
  recommended: Record<GraphicsQuality, boolean>;
  highestRecommended: GraphicsQuality;
}

export type DiegeticMode =
  | 'hiking'
  | 'backpack'
  | 'trail-map'
  | 'regional-map'
  | 'journal'
  | 'forecast'
  | 'watch'
  | 'compass'
  | 'binoculars'
  | 'camera'
  | 'bench'
  | 'cutscene';

export type WeatherCondition =
  | 'clear'
  | 'partly-cloudy'
  | 'overcast'
  | 'fog'
  | 'drizzle'
  | 'rain';

export type WildlifeSpecies =
  | 'red-tailed-hawk'
  | 'turkey-vulture'
  | 'california-scrub-jay'
  | 'california-quail'
  | 'western-meadowlark'
  | 'mule-deer'
  | 'wild-turkey'
  | 'monarch-butterfly';

export interface BiomeConfig {
  id: string;
  label: string;
  accentColor: string;
  skyTop: number;
  skyHorizon: number;
  fogColor: number;
  fogDensity: number;
  sunColor: number;
  sunIntensity: number;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  hemiSky: number;
  hemiGround: number;
  groundLow: number;
  groundMid: number;
  groundHigh: number;
  rockColor: number;
  trailColor: number;
  trailEdgeColor: number;
  trailSurface: TrailSurfaceType;
  trailWidth: number;
  foliage: {
    coastLiveOak: number;
    blueOak: number;
    redwood: number;
    chaparral: number;
    grass: number;
    wildflowers: number;
    boulders: number;
    grassColorA: number;
    grassColorB: number;
    oakLeafColorA: number;
    oakLeafColorB: number;
  };
}

export interface TerrainHill {
  x: number;
  z: number;
  radius: number;
  height: number;
}

export interface WaterFeature {
  x: number;
  z: number;
  radiusX: number;
  radiusZ: number;
  rotation?: number;
  waterLevelOffset: number;
}

export interface LandmarkDefinition {
  id: string;
  name: string;
  kind: LandmarkKind;
  t: number;
  propOffset?: number;
  description: string;
  featured?: boolean;
  /** Whether a Trail Bulletin notice board with forecast papers stands here */
  hasBulletin?: boolean;
}

export interface WildlifeConfig {
  hawks: number;
  deer: number;
  turkeys: number;
  butterflies: number;
}

export interface TrailDefinition {
  id: string;
  name: string;
  shortName: string;
  region: string;
  city: string;
  description: string;
  lat: number;
  lon: number;
  /** Normalized position [0..1, 0..1] on the Regional Paper Map */
  regionalMapPos: [number, number];
  /** Compass bearing (0=N, 90=E, 180=S, 270=W) toward SF Bay if visible */
  bayDirectionDeg?: number;
  /** Compass bearing toward Pacific Ocean if visible */
  oceanDirectionDeg?: number;
  showHooverTower?: boolean;
  distanceMiles: number;
  elevationGainFt: number;
  baseElevationFt: number;
  feetPerMeter: number;
  difficulty: 'Easy' | 'Moderate' | 'Challenging';
  isLoop: boolean;
  seed: number;
  biome: BiomeConfig;
  wildlife: WildlifeConfig;
  waypoints: [number, number][];
  hills: TerrainHill[];
  slopeX: number;
  slopeZ: number;
  noiseAmplitude: number;
  noiseScale: number;
  waterFeatures?: WaterFeature[];
  landmarks: LandmarkDefinition[];
}

export interface ResolvedLandmark {
  def: LandmarkDefinition;
  teleportPos: { x: number; y: number; z: number };
  propPos: { x: number; y: number; z: number };
  tangent: { x: number; z: number };
  mileMarker: number;
  elevationFt: number;
}

export interface HourlyForecastEntry {
  hourLabel: string;
  tempF: number;
  condition: WeatherCondition;
  conditionLabel: string;
  windMph: number;
  precipPct: number;
}

export interface LiveWeatherSnapshot {
  trailId: string;
  trailName: string;
  city: string;
  fetchedAtMs: number;
  isLiveApi: boolean;
  tempF: number;
  humidityPct: number;
  cloudCoverPct: number;
  windMph: number;
  windDirectionDeg: number;
  precipMm: number;
  condition: WeatherCondition;
  conditionLabel: string;
  hourly: HourlyForecastEntry[];
}

/** Static paper weather forecast copy carried in the hiker's pack */
export interface PrintedForecastSheet {
  trailId: string;
  trailName: string;
  city: string;
  issuedLabel: string; // e.g., "DEC 26 • 2:15 PM PST"
  issuedAtMs: number;
  tempF: number;
  humidityPct: number;
  windMph: number;
  conditionLabel: string;
  hourly: HourlyForecastEntry[];
}

export interface BulletinState {
  hasSheet: boolean;
  lastTakenAtMs: number;
}

export interface JournalPreferences {
  quality: GraphicsQuality;
  mouseSensitivity: number; // 0.5 .. 2.0
  invertY: boolean;
  masterVolume: number; // 0 .. 1
  muted: boolean;
}

export type EntryTier = 'visited' | 'hiked';

export interface JournalEntryRecord {
  landmarkId: string;
  trailId: string;
  tier: EntryTier;
  recordedAtLabel: string;
}

export interface WildlifeSpottingRecord {
  species: WildlifeSpecies;
  firstSpottedTrail: string;
  firstSpottedDate: string;
  sightings: number;
}

export interface JournalData {
  entries: Record<string, JournalEntryRecord>;
  wildlife: Partial<Record<WildlifeSpecies, WildlifeSpottingRecord>>;
  totalMilesHiked: number;
  totalElevationClimbedFt: number;
  preferences: JournalPreferences;
}

export interface ActionPromptItem {
  key: string;
  label: string;
  primary?: boolean;
}

export interface PlayerSnapshot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  elevationFt: number;
  distanceWalkedMiles: number;
  nearestLandmark: ResolvedLandmark | null;
  nearestLandmarkDistMeters: number;
}
