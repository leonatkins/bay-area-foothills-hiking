# Stanford Dish reference coverage

[Milestone 3](../../MILESTONE_3.md) · [Reference requirements](../README.md) · [Camera manifest](../../../web/public/shared/dish/dish_manifest.json) · [Curated manifest](manifest.json)

**Batch 4 curation** • Four verified CC/CC0 real Stanford Dish photographs curated from Wikimedia Commons covering Shots `02`, `04`, `05` (secondary crop target), `06`/`07` (shared lighting target), plus a close-up Dish truss structural reference. Shots `01` (trailside flora close-up) and `03` (Coast Live Oak bark/canopy close-up) plus exact pose-matched field captures and owner sign-off remain open under **RB-001**.

| Shot ID | Subject to match | FOV | Field photo |
| --- | --- | ---: | --- |
| `01_closeup_flora_trail` | Paved loop edge, wild oats and oak | 64° | Missing (close-up flora/asphalt match still needed) |
| `02_stanford_dish_46m` | Dish, hut and compound fence | 58° | Curated: [`02_stanford_dish_46m.jpg`](02_stanford_dish_46m.jpg) (CC0, EXIF GPS `37.410667, -122.179333`, 2011-03-15) + structural ref [`02b_dish_closeup_structure.jpg`](02b_dish_closeup_structure.jpg) (CC BY 2.0, 2006-03-11) |
| `03_oak_grove_closeup` | Coast live oak bark, trunk and canopy | 55° | Missing (dedicated on-trail oak close-up needed) |
| `04_ridge_vista_bay` | Midday ridge, Palo Alto and Bay | 64° | Curated: [`04_ridge_vista_bay.jpg`](04_ridge_vista_bay.jpg) (CC BY-SA 4.0, King of Hearts, EXIF GPS `37.416399, -122.180140`, 2013-01-20 15:50 PT) |
| `05_binoculars_hoover_paloalto` | Hoover Tower through Binoculars from the ridge | 18° | Secondary reference only: telephoto crop region of [`04_ridge_vista_bay.jpg`](04_ridge_vista_bay.jpg) |
| `06_golden_hour_dish` | Low sun on the Dish and oaks | 60° | Curated: [`06_golden_hour_dish.jpg`](06_golden_hour_dish.jpg) (CC BY 2.0, John Loo, 2011-01-25 07:28 sunrise golden light; GPS/heading inferred) |
| `07_pathtracer_reference` | Same pose, field of view and sun as shot 06 | 60° | Shared target with `06_golden_hour_dish` |

## Key Visual Observations from Real Photos

1. **Palo Alto & Stanford Vista (`04_ridge_vista_bay.jpg`)**: A nearly continuous deep olive/forest-green urban tree canopy conceals residential streets between the foothills and SF Bay; Hoover Tower rises cleanly as a pale sandstone shaft topped by a modest terracotta dome and lantern above the treetops, backed by crisp blue-hazed East Bay ridges.
2. **46 m Stanford Dish (`02_stanford_dish_46m.jpg`, `02b_dish_closeup_structure.jpg`)**: The reflector reads as a light silver/galvanized radial lattice dish mounted on a weathered pale blue-steel truss pedestal with a prominent tripod and receiver housing.
3. **Golden-Hour Light (`06_golden_hour_dish.jpg`)**: Low solar elevation turns the sky warm apricot-gold near the horizon with cool dark shadowed foothills and crisp silhouetted ridges.

## Updating coverage

1. Record a candidate's source, rights, date, Pacific time, position, elevation, heading, field of view and axis, Season, weather and uncertainty. Distinguish verified observations from inferred data. Keep sensitive metadata private.
2. Confirm the real pose and lighting against the browser capture. The [shot hook](../../../web/src/main.ts) uses solar ephemeris (solar noon + 1.25h or 4.8° golden hour). Replace that approximation with exact matched dates/times for final owner sign-off.
3. Next action: source CC0/CC-BY photographs specifically matching Shot `01_closeup_flora_trail` (paved edge + wild oats/poppies) and Shot `03_oak_grove_closeup` (Coast Live Oak fissured bark/canopy).
