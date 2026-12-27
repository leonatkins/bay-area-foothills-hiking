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
  height: number; // positive for hill, negative for basin/valley
}

export interface WaterFeature {
  x: number;
  z: number;
  radiusX: number;
  radiusZ: number;
  rotation?: number;
  waterLevelOffset: number; // relative to center ground height
}

export interface LandmarkDefinition {
  id: string;
  name: string;
  kind: LandmarkKind;
  /** Normalized position [0, 1] along the trail spline */
  t: number;
  /** Optional lateral offset in meters (+ right, - left of trail tangent) for placing the 3D prop beside the trail */
  propOffset?: number;
  /** Optional forward look angle override (radians) when teleporting here */
  description: string;
  /** Display elevation label or auto-computed if omitted */
  featured?: boolean;
}

export interface TrailDefinition {
  id: string;
  name: string;
  shortName: string;
  region: string;
  city: string;
  description: string;
  distanceMiles: number;
  elevationGainFt: number;
  baseElevationFt: number;
  feetPerMeter: number;
  difficulty: 'Easy' | 'Moderate' | 'Challenging';
  isLoop: boolean;
  seed: number;
  biome: BiomeConfig;
  /** Control points in XZ world coordinates (within roughly -175..175) */
  waypoints: [number, number][];
  /** Macro hills & valleys shaping this trail's topography */
  hills: TerrainHill[];
  /** General planar slope across the preserve */
  slopeX: number;
  slopeZ: number;
  noiseAmplitude: number;
  noiseScale: number;
  waterFeatures?: WaterFeature[];
  landmarks: LandmarkDefinition[];
}

export interface ResolvedLandmark {
  def: LandmarkDefinition;
  /** Point on the trail where player teleports */
  teleportPos: { x: number; y: number; z: number };
  /** Point where the 3D landmark prop is built */
  propPos: { x: number; y: number; z: number };
  /** Direction vector along the trail at this landmark */
  tangent: { x: number; z: number };
  /** Distance from trailhead along the trail in displayed miles */
  mileMarker: number;
  /** Elevation in feet */
  elevationFt: number;
}

export interface PlayerSnapshot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  elevationFt: number;
  distanceWalkedMiles: number;
  nearestLandmark: ResolvedLandmark | null;
  nearestLandmarkDistFt: number;
}
