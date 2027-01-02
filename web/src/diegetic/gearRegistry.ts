/**
 * Extensible Diegetic Gear Model Registry for Bay Area Foothills Hiking.
 * Defines canonical physical gear slots, starter and unlockable Bay Area field hardware
 * models, and query helpers shared by viewmodels, Backpack, and Journal systems.
 */

export type GearSlot =
  | 'camera'
  | 'watch'
  | 'binoculars'
  | 'headlamp'
  | 'compass'
  | 'backpack';

export interface GearModelDef {
  id: string;
  slot: GearSlot;
  displayName: string;
  era: string;
  description: string;
  starterUnlocked: boolean;
  specs: Record<string, string>;
}

export const GEAR_CATALOG: readonly GearModelDef[] = [
  {
    id: 'camera-bay-instant-600',
    slot: 'camera',
    displayName: 'Bay Instant 600 Field Camera',
    era: '1984',
    description:
      'Rugged matte-leatherette instant-print trail camera with manual exposure dial, knurled focus ring, and 4-second developing archival prints mountable in your Journal.',
    starterUnlocked: true,
    specs: {
      Format: 'Instant Integral Square Print',
      Lens: '110mm f/8 Coated Glass',
      Exposure: '-2.0 to +2.0 EV Manual Dial',
      Focus: '0.6 m – ∞ Manual Barrel',
    },
  },
  {
    id: 'camera-slr-35mm',
    slot: 'camera',
    displayName: 'Peninsula FM-2 35mm SLR',
    era: '1982',
    description:
      'All-mechanical brass-and-chrome 35mm rangefinder/SLR built for crisp low-light redwood canyons and golden-hour ridge panoramas.',
    starterUnlocked: false,
    specs: {
      Format: '35mm Fine-Grain Slide Film',
      Lens: '50mm f/1.8 Multi-Coated Prime',
      Exposure: '-2.0 to +2.0 EV Center-Weighted',
      Focus: '0.45 m – ∞ Split-Prism Manual',
    },
  },
  {
    id: 'watch-field-quartz',
    slot: 'watch',
    displayName: 'Foothills 40mm Field Watch',
    era: '1991',
    description:
      'Anti-glare olive dial with Super-LumiNova Pacific Time hands, brushed stainless case, and hand-stitched saddle-leather wrist strap.',
    starterUnlocked: true,
    specs: {
      Case: '40 mm Brushed 316L Steel',
      TimeZone: 'Pacific Time (Live / Simulated)',
      Lume: 'Super-LumiNova C3',
      Strap: '20 mm Saddle Leather',
    },
  },
  {
    id: 'watch-altimeter-chrono',
    slot: 'watch',
    displayName: 'Santa Cruz Altimeter Chronograph',
    era: '1998',
    description:
      'Barometric ridge altimeter and mechanical field chronograph calibrated for coastal foothills climbs from sea level to 2,800 ft.',
    starterUnlocked: false,
    specs: {
      Case: '42 mm Bead-Blasted Titanium',
      Altimeter: 'Barometric 0 – 4,500 ft',
      Lume: 'Tritium Micro-Tubes',
      Strap: '20 mm Olive Canvas Webbing',
    },
  },
  {
    id: 'bino-8x42-roof',
    slot: 'binoculars',
    displayName: 'Diablo 8×42 Roof-Prism Binoculars',
    era: '2004',
    description:
      'Rubber-armored waterproof optics tuned for spotting soaring Red-Tailed Hawks, Turkey Vultures, and distant San Francisco Bay landmarks.',
    starterUnlocked: true,
    specs: {
      Magnification: '8× Optical Zoom (13°–26° FOV)',
      Objective: '42 mm Emerald Multi-Coated',
      Prism: 'BaK-4 Phase-Corrected Roof',
      Weight: '690 g Armored Magnesium',
    },
  },
  {
    id: 'headlamp-350lm-trail',
    slot: 'headlamp',
    displayName: 'Coast Range 350 lm Trail Headlamp',
    era: '2016',
    description:
      'Warm-spectrum 3800K LED headlamp engineered to preserve night vision on oak-shaded descents and misty coastal twilight trails.',
    starterUnlocked: true,
    specs: {
      Output: '350 lm Warm 3800K Beam',
      Throw: '62 m Flood + Spot Optic',
      Weather: 'IPX6 Coastal Fog & Rain',
      Runtime: '18 hr Regulated',
    },
  },
  {
    id: 'compass-brass-lensatic',
    slot: 'compass',
    displayName: 'Surveyor Brass Field Compass',
    era: '1976',
    description:
      'Fluid-damped solid brass pocket compass calibrated for Bay Area 13.0°E magnetic declination with hinged sighting mirror lid.',
    starterUnlocked: true,
    specs: {
      Housing: '58 mm Solid Turned Brass',
      Declination: '13.0°E Engraved Index',
      Damping: 'Silicone Fluid Capsule',
      Graduations: '5° Precision Azimuth Ring',
    },
  },
  {
    id: 'pack-canvas-28l',
    slot: 'backpack',
    displayName: 'Waxed Canvas Foothills Daypack 28L',
    era: '1988',
    description:
      'Weatherproof olive waxed-canvas rucksack with brass buckles and dedicated sleeves for USGS paper maps, Journal, Forecast Sheet, and optics.',
    starterUnlocked: true,
    specs: {
      Capacity: '28 Liters',
      Fabric: '18 oz Waxed Cotton Duck',
      Hardware: 'Solid Cast Brass Buckles',
      Layout: 'Direct Physical Top-Load Pockets',
    },
  },
] as const;

export function getGearModelsBySlot(slot: GearSlot): GearModelDef[] {
  return GEAR_CATALOG.filter((m) => m.slot === slot);
}

export function getDefaultGearModel(slot: GearSlot): GearModelDef {
  const inSlot = getGearModelsBySlot(slot);
  const starter = inSlot.find((m) => m.starterUnlocked);
  if (starter) return starter;
  if (inSlot.length > 0) return inSlot[0];
  throw new Error(`No gear model registered for slot "${slot}"`);
}

export function getGearModelById(id: string): GearModelDef | undefined {
  return GEAR_CATALOG.find((m) => m.id === id);
}
