# Bay Area Foothills Hiking

Realistic, diegetic first-person hiking game set across iconic public trails in the San Francisco Bay Area foothills.

## Language

### Places & Routes

**Trail**:
A named Bay Area foothill hiking route (loop or out-and-back) with a distinct terrain profile, biome, and sequence of Landmarks.
_Avoid_: Level, map, stage, preserve

**Trailhead**:
The entry point of a Trail where hikers start and arrive when Fast Traveling between Trails.
_Avoid_: Spawn point, start node

**Landmark**:
A named point of interest positioned along a Trail (including its Trailhead) marked on the Trail Map and documentable in the Journal.
_Avoid_: Waypoint, POI, checkpoint, pin

**Distant Vista**:
The real-world Bay Area landscape beyond a Trail's playable boundary — regional hills, San Francisco Bay, bridges, and real-world 3D buildings detailed enough to inspect through Binoculars.
_Avoid_: Skybox, background card, fake horizon

### Diegetic Gear & Paper

**Backpack**:
The hiker's physical pack opened in first person (`G`) to rummage through and equip Trail gear, maps, and the Journal.
_Avoid_: Inventory, menu, loadout

**Trail Map**:
A physical folded paper topographic map of the current Trail pulled out in hand (`M`), used for navigation and finger-pointed Fast Travel to Landmarks.
_Avoid_: Minimap, radar, map modal

**Regional Map**:
A physical folded paper map of the Bay Area foothills kept in the Backpack, used for finger-pointed Fast Travel to any Trailhead.
_Avoid_: Trailhead menu, teleport menu, world select

**Journal**:
The hiker's physical paper notebook kept in the Backpack for documenting Trails, Landmark Entries, Wildlife observations, and mounted Camera Prints.
_Avoid_: Trail Passport, logbook, profile, codex, achievements

**Compass**:
A physical hand-held magnetic compass carried in the Backpack for reading heading without a screen HUD.
_Avoid_: Compass bar, HUD compass

**Binoculars**:
Physical optical binoculars carried in the Backpack for zooming in on distant Landmarks, horizons, and Wildlife.
_Avoid_: Zoom, scope, spyglass

**Headlamp**:
A toggleable first-person light beam carried for illuminating Trails, Paper Maps, and the Journal at Twilight and Night.
_Avoid_: Flashlight, torch, lantern

**Camera**:
A physical handheld camera carried in the Backpack and raised to the eye to frame and shoot Trail photographs; the starter model is an instant-print film camera whose physical controls are all functional.
_Avoid_: Photo mode, screenshot tool

**Print**:
A physical instant photograph ejected by the Camera that develops in-hand and can be mounted into the Journal or exported as an image file.
_Avoid_: Snapshot, screenshot, photo card

**Gear Model**:
A specific physical make and variant of a Trail gear item (such as a Camera, Watch, Binoculars, Headlamp, or Backpack) whose real-world controls and behavior are faithfully modeled, allowing new models to be acquired and swapped into gear slots over time.
_Avoid_: Skin, cosmetic, item tier, upgrade

**Watch**:
The hiker's physical analog wristwatch raised on command to read the current time directly from its hands.
_Avoid_: Clock HUD, timer

**Weather Forecast**:
A printed paper daily forecast sheet carried by the hiker; because it is physical paper, its printed predictions remain static from the moment it was taken until replaced by a newer sheet.
_Avoid_: Live weather widget, weather HUD

**Trail Bulletin**:
A physical park notice board stationed at Trailheads and select stopping points along a Trail where hikers can take a freshly printed Weather Forecast sheet (replenishing after 15 minutes when unobserved).
_Avoid_: Kiosk UI, weather station

### Interaction & Progression

**Action Prompt**:
The minimal contextual list of currently available actions anchored in the bottom-right corner—the sole non-diegetic UI element on screen.
_Avoid_: HUD, tooltip, button bar

**Fast Travel**:
Moving the hiker's physical finger over a destination on the Trail Map or Regional Map and confirming the bottom-right Action Prompt to trigger a travel cutscene.
_Avoid_: Teleport, warp, instant jump

**Entry**:
A handwritten/inked record in the Journal for a Landmark (Visited or Hiked) or a spotted Wildlife species.
_Avoid_: Stamp, check-in, badge, unlock

**Visited**:
The base Entry tier for a Landmark reached by either Fast Travel or walking.
_Avoid_: Seen, unlocked

**Hiked**:
The earned Entry tier for a Landmark reached on foot without Fast Traveling directly onto it.
_Avoid_: Walked, verified, authentic

**Completed**:
The status of a Trail whose every Landmark has earned a Hiked Entry.
_Avoid_: Finished, cleared, mastered

### Living World

**Time of Day**:
The sky, sun/moon position, fog, and starfield phase synced to real-time Pacific Time across Trails (offsettable by resting on a trail bench), read physically on the Analog Watch.
_Avoid_: Weather, mood, lighting preset

**Season**:
The live Bay Area calendar phase synced to the real-world date, driving foothill grass greenness, spring wildflower blooms, oak foliage vibrancy, sun arc, and seasonal creek flow.
_Avoid_: Biome skin, summer/winter mode, palette preset

**Wildlife**:
Native Bay Area foothill fauna (such as Red-Tailed Hawks, Mule Deer, Wild Turkeys, and Monarch Butterflies) plus authentic Stanford Dish pasture grazing cattle inhabiting Trails and reacting to hikers; Trails remain solitary with no human NPCs.
_Avoid_: NPCs, mobs, animals, critters

**Aircraft**:
Real-world Bay Area commercial jets and light planes synced from live flight transponder data (with realistic SFO/SJC/PAO/SQL corridor fallback), positioned in true 3D GPS coordinates and altitude relative to the hiker's location so bearing, elevation angle, sound delay, and acoustic Doppler shift are physically exact from every spot.
_Avoid_: Ambient plane prop, skybox plane

### Editions & Fidelity

**Web Edition**:
The primary, cloud-native flagship release running in modern browsers (WebGPU / WebGL2) with AAA photorealistic visual quality, real-world USGS LiDAR Trails, photogrammetry, botanical 3D flora, binocular-grade Distant Vistas, and full diegetic gameplay playable via a shared link.
_Avoid_: Web version, lite port, front end

**Desktop Edition**:
The archived Unreal Engine 5.3 standalone release preserved on the `desktop` Git branch (Milestones 1–2).
_Avoid_: UE5 version, PC build, main version

**Quality Preset**:
One of six playable visual fidelity tiers (`F1`–`F6`, from mobile Battery up to **`F6 Photorealistic Max`** targeting `>= 60 FPS` on RTX 5080) with startup GPU probing highlighting recommended presets **green** and unrecommended presets **red** in the Journal back cover, progressively streaming tier-matched assets without changing Trail layout or gameplay.
_Avoid_: Graphics mode, quality setting, detail level
