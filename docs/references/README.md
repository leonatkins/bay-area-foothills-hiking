# Reference Photographs (`docs/references/`)

Ground-truth real-life Bay Area Trail photographs used to grade **Web Edition** renders under the [Realism Assurance Plan](../REALISM_ASSURANCE.md).

A scene's visual gate passes only when live browser renders (matched for GPS, heading, FOV, Pacific time, and season) fool a **fresh blinded AI vision-judge subagent** against these real photographs and receive **final human sign-off** from the project owner.

## Directory Layout

```text
docs/references/
├── README.md
└── <trail-id>/                  # e.g., dish/ (matches web/public/shared/<trail-id>/)
    ├── manifest.json            # Shot pairing, GPS, camera metadata, license/attribution
    ├── 01_closeup_trail.jpg     # Real photograph paired with canonical shot ID
    └── ...
```

## Sources & Licensing

- Prefer **Creative Commons (CC0 / CC BY)** or **public-domain** Bay Area photography (e.g., Wikimedia Commons, NPS/USGS archives), plus photographs directly provided by the project owner.
- Record author, source URL, and license for every image in `manifest.json`. Do **not** commit unlicensed copyrighted photos.

## `manifest.json` Schema

```json
{
  "trailId": "dish",
  "references": [
    {
      "shotId": "02_stanford_dish_46m",
      "file": "02_stanford_dish_46m.jpg",
      "lat": 37.4085,
      "lon": -122.1795,
      "headingDeg": 245,
      "elevationM": 152,
      "fovDeg": 50,
      "capturedDate": "2026-07-14",
      "pacificTime": "17:15",
      "season": "summer-golden",
      "weather": "clear",
      "source": "owner-supplied or URL",
      "license": "CC0 / CC-BY-4.0 / Owner"
    }
  ]
}
```
