# Stanford Dish reference coverage

[Milestone 3](../../MILESTONE_3.md) · [Reference requirements](../README.md) · [Camera manifest](../../../web/public/shared/dish/dish_manifest.json)

**Initial inventory at `618269e`** • Seven shot IDs, six distinct views from five positions, zero verified matches. RB-001 remains open. Start with the oak grove and the paved Trail. These targets come from the game manifest. Verify their locations and sight lines before planning field captures.

| Shot ID | Subject to match | FOV | Field photo |
| --- | --- | ---: | --- |
| `01_closeup_flora_trail` | Paved loop edge, wild oats and oak | 64° | Missing |
| `02_stanford_dish_46m` | Dish, hut and compound fence | 58° | Missing |
| `03_oak_grove_closeup` | Coast live oak bark, trunk and canopy | 55° | Missing |
| `04_ridge_vista_bay` | Midday ridge, Palo Alto and Bay | 64° | Missing |
| `05_binoculars_hoover_paloalto` | Hoover Tower through Binoculars from the ridge | 18° | Missing |
| `06_golden_hour_dish` | Low sun on the Dish and oaks | 60° | Missing |
| `07_pathtracer_reference` | Same pose, field of view and sun as shot 06 | 60° | Missing, shared target with 06 |

Capture all seven IDs. Shots 04 and 05 share a position but require different framing. Shots 06 and 07 can share a verified photograph. Count it once when reporting independent evidence. The archived path-traced image is secondary material evidence only.

## Updating coverage

1. Record a candidate's source, rights, date, Pacific time, position, elevation, heading, field of view and axis, Season, weather and uncertainty. Distinguish verified observations from inferred data. Keep sensitive metadata private.
2. Confirm the real pose and lighting against the browser capture. The initial [shot hook](../../../web/src/main.ts) picks 1 pm or 5:21 pm Pacific time by sun pitch. Replace that approximation with reproducible observation conditions before grading.
3. Follow the [reference manifest schema](../README.md). Link each verified match to its entry. Record gaps, conflicting or stale evidence, reason for each change and next research action here. Reserve separate photos for independent review.
