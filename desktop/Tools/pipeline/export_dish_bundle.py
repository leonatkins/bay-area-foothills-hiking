"""
Stanford Dish Shared Bundle & Unified Ecological Placement Exporter (Milestone 2)
Reads Milestone 1's real eroded 2017x2017 USGS LiDAR heightmap + 5 geological masks and outputs:
  1. web/public/shared/dish/height_513.bin       (513x513 uint16 LE heightmap, ~526 KB)
  2. web/public/shared/dish/splat_1024.webp      (1024x1024 RGBA WebP geological splat, ~120 KB)
  3. web/public/shared/dish/dish_manifest.json   (GPS origin, elevation bounds, surveyed loop, 6 Landmarks, 7 shared verification cameras)
  4. web/public/shared/dish/dish_instances.bin   (Compact quantized binary instance table: 12 bytes/instance!)
  5. desktop/Generated/SharedAssets/dish_instances.json (Exact same placements for UE 5.3 HISMC & Landmark spawning!)

Canonical coordinate convention shared across Desktop (UE 5.3) & Web (Three.js):
  - Origin (0, 0) = Stanford Dish center (37.4085°N, -122.1795°W), midElevM = (minElevM + maxElevM)/2
  - east_m  in [-1008, +1008]  -> UE X_cm = east_m * 100   | Web X = east_m
  - north_m in [-1008, +1008]  -> UE Y_cm = north_m * 100  | Web Z = -north_m
  - z_m     = elevM - midElevM -> UE Z_cm = z_m * 100      | Web Y = z_m
"""
from __future__ import annotations

import json
import math
import random
import struct
import zlib
from pathlib import Path

import numpy as np
from PIL import Image

TOOLS_DIR = Path(__file__).resolve().parent.parent
DESKTOP_ROOT = TOOLS_DIR.parent
REPO_ROOT = DESKTOP_ROOT.parent

TERRAIN_DIR = DESKTOP_ROOT / "Generated" / "Terrain"
DESKTOP_SHARED = DESKTOP_ROOT / "Generated" / "SharedAssets"
WEB_DISH_DIR = REPO_ROOT / "web" / "public" / "shared" / "dish"

ORIGIN_LAT = 37.4085
ORIGIN_LON = -122.1795
MIN_LAT = ORIGIN_LAT - 0.00908
MAX_LAT = ORIGIN_LAT + 0.00908
MIN_LON = ORIGIN_LON - 0.01142
MAX_LON = ORIGIN_LON + 0.01142

# Exact surveyed Stanford Dish Loop GPS waypoints (identical to erode_terrain.cpp!)
DISH_LOOP_GPS = [
    (37.4090, -122.1790),
    (37.4106, -122.1768),
    (37.4126, -122.1755),
    (37.4145, -122.1762),
    (37.4152, -122.1785),
    (37.4144, -122.1815),
    (37.4124, -122.1842),
    (37.4095, -122.1856),
    (37.4066, -122.1845),
    (37.4048, -122.1818),
    (37.4055, -122.1782),
    (37.4072, -122.1774),
]

# Asset type enum shared by Desktop JSON & Web binary loader
ASSET_TYPES = [
    "oak_live_0",       # 0
    "oak_live_1",       # 1
    "oak_live_2",       # 2
    "oak_live_3",       # 3
    "oak_blue_0",       # 4
    "oak_blue_1",       # 5
    "oak_blue_2",       # 6
    "coyote_brush_0",   # 7
    "coyote_brush_1",   # 8
    "shrub_cc0_0",      # 9
    "shrub_cc0_1",      # 10
    "wild_oat_0",       # 11
    "wild_oat_1",       # 12
    "wild_oat_2",       # 13
    "wildflower_patch", # 14
    "boulder_cc0_0",    # 15
    "boulder_cc0_1",    # 16
    "prop_ranch_fence", # 17
    "landmark_stanford_dish", # 18
    "landmark_kiosk",   # 19
    "landmark_bench",   # 20
    "landmark_signpost",# 21
    "landmark_gate",    # 22
]
TYPE_TO_ID = {name: i for i, name in enumerate(ASSET_TYPES)}


def load_16bit_png_raw(path: Path, n: int) -> np.ndarray:
    """Reads the 16-bit grayscale PNG written by erode_terrain.cpp."""
    data = path.read_bytes()
    pos = 8
    idat = bytearray()
    while pos + 8 <= len(data):
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        ctype = data[pos + 4 : pos + 8]
        if ctype == b"IDAT":
            idat.extend(data[pos + 8 : pos + 8 + length])
        pos += 12 + length
    raw = zlib.decompress(bytes(idat))
    arr = np.frombuffer(raw, dtype=np.uint8).reshape(n, 1 + n * 2)[:, 1:]
    return arr.view(">u2").astype(np.uint16)


def load_8bit_png_raw(path: Path, n: int) -> np.ndarray:
    return np.asarray(Image.open(path).convert("L"), dtype=np.uint8).reshape(n, n)


def gps_to_en(lat: float, lon: float) -> tuple[float, float]:
    east = ((lon - MIN_LON) / (MAX_LON - MIN_LON) - 0.5) * 2016.0
    north = ((lat - MIN_LAT) / (MAX_LAT - MIN_LAT) - 0.5) * 2016.0
    return east, north


def main() -> None:
    WEB_DISH_DIR.mkdir(parents=True, exist_ok=True)
    DESKTOP_SHARED.mkdir(parents=True, exist_ok=True)

    info = json.loads((TERRAIN_DIR / "dish_terrain_info.json").read_text(encoding="utf-8"))
    N = int(info["size"])
    min_elev = float(info["minElevM"])
    max_elev = float(info["maxElevM"])
    span_m = float(info["spanM"])
    mid_elev = 0.5 * (min_elev + max_elev)
    half_m = (N - 1) * 0.5  # 1008.0

    print(f"Loading eroded {N}x{N} Stanford Dish heightmap & 5 masks...")
    h16 = load_16bit_png_raw(TERRAIN_DIR / "dish_height_16bit.png", N)
    m_asph = load_8bit_png_raw(TERRAIN_DIR / "dish_mask_asphalt.png", N)
    m_dirt = load_8bit_png_raw(TERRAIN_DIR / "dish_mask_dirt.png", N)
    m_bed = load_8bit_png_raw(TERRAIN_DIR / "dish_mask_bedrock.png", N)
    m_sed = load_8bit_png_raw(TERRAIN_DIR / "dish_mask_sediment.png", N)

    # 1. Export exact 513x513 16-bit LE heightmap for Web via bilinear resampling over [0..N-1]
    coords = np.linspace(0.0, N - 1.0, 513, dtype=np.float32)
    ix = np.clip(np.floor(coords).astype(np.int32), 0, N - 2)
    fx = coords - ix
    row_interp = h16[:, ix] * (1.0 - fx[None, :]) + h16[:, ix + 1] * fx[None, :]
    h513_f = row_interp[ix, :] * (1.0 - fx[:, None]) + row_interp[ix + 1, :] * fx[:, None]
    h513 = np.clip(np.round(h513_f), 0, 65535).astype("<u2")
    assert h513.shape == (513, 513)
    (WEB_DISH_DIR / "height_513.bin").write_bytes(h513.tobytes())

    # 2. Export 1024x1024 RGBA WebP geological splat (R=asphalt, G=dirt, B=bedrock, A=sediment; rem=meadow)
    rgba_2017 = np.stack([m_asph, m_dirt, m_bed, m_sed], axis=-1)
    splat_img = Image.fromarray(rgba_2017, mode="RGBA").resize((1024, 1024), Image.Resampling.BILINEAR)
    splat_img.save(WEB_DISH_DIR / "splat_1024.webp", "WEBP", quality=88, method=5)

    # Height & slope sampler in canonical (east_m, north_m) -> z_m relative to mid_elev
    z_grid = (h16.astype(np.float32) / 65535.0 - 0.5) * span_m

    def sample_z(east: float, north: float) -> float:
        gx = max(0.0, min(N - 1.001, east + half_m))
        gy = max(0.0, min(N - 1.001, half_m - north))
        ix, iy = int(gx), int(gy)
        fx, fy = gx - ix, gy - iy
        z00 = z_grid[iy, ix]
        z10 = z_grid[iy, ix + 1]
        z01 = z_grid[iy + 1, ix]
        z11 = z_grid[iy + 1, ix + 1]
        return float((z00 * (1 - fx) + z10 * fx) * (1 - fy) + (z01 * (1 - fx) + z11 * fx) * fy)

    def sample_slope(east: float, north: float) -> float:
        dzde = (sample_z(east + 2.0, north) - sample_z(east - 2.0, north)) * 0.25
        dzdn = (sample_z(east, north + 2.0) - sample_z(east, north - 2.0)) * 0.25
        return math.hypot(dzde, dzdn)

    def sample_masks(east: float, north: float) -> tuple[float, float, float, float]:
        gx = max(0, min(N - 1, int(round(east + half_m))))
        gy = max(0, min(N - 1, int(round(half_m - north))))
        return (
            m_asph[gy, gx] / 255.0,
            m_dirt[gy, gx] / 255.0,
            m_bed[gy, gx] / 255.0,
            m_sed[gy, gx] / 255.0,
        )

    # Build dense trail loop polyline in (east, north) for road clearance & landmark placement
    loop_en = [gps_to_en(lat, lon) for lat, lon in DISH_LOOP_GPS]
    dense_loop: list[tuple[float, float]] = []
    m = len(loop_en)
    for i in range(m):
        p0 = loop_en[(i - 1) % m]
        p1 = loop_en[i]
        p2 = loop_en[(i + 1) % m]
        p3 = loop_en[(i + 2) % m]
        for s in range(16):
            t = s / 16.0
            t2, t3 = t * t, t * t * t
            e = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3)
            n = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
            dense_loop.append((e, n))

    def dist_to_road(e: float, n: float) -> float:
        best = 1e9
        for re, rn in dense_loop[::2]:
            d = math.hypot(e - re, n - rn)
            if d < best:
                best = d
        return best

    # 3. Locate the highest central hilltop inside the loop for the iconic 46m Stanford Dish Radio Telescope!
    best_dish = (0.0, 20.0, -999.0)
    for e_cand in range(-180, 120, 10):
        for n_cand in range(-140, 220, 10):
            if dist_to_road(e_cand, n_cand) > 42.0:
                z = sample_z(e_cand, n_cand)
                if z > best_dish[2]:
                    best_dish = (float(e_cand), float(n_cand), z)
    dish_e, dish_n, dish_z = best_dish
    print(f"Placed 46m Stanford Dish Radio Telescope on real hilltop: east={dish_e:.1f}m, north={dish_n:.1f}m, elev={dish_z + mid_elev:.1f}m")

    instances: list[dict] = []

    def add_inst(asset: str, east: float, north: float, yaw_deg: float, scale: float, z_override: float | None = None) -> None:
        z = sample_z(east, north) if z_override is None else z_override
        instances.append({
            "type": asset,
            "typeId": TYPE_TO_ID[asset],
            "east": round(east, 2),
            "north": round(north, 2),
            "z": round(z, 2),
            "yawDeg": round(yaw_deg % 360.0, 1),
            "scale": round(scale, 3),
        })

    # Hero Landmarks along Stanford Dish
    add_inst("landmark_stanford_dish", dish_e, dish_n, 0.0, 1.0, dish_z)

    # 6 Landmarks along the surveyed loop (exact match to Web trailData.ts Dish landmarks!)
    lm_specs = [
        ("dish-gate", "Stanford Ave Trailhead Gate", "gate", 0.00, 6.5, True),
        ("dish-kiosk", "Foothills Orientation Kiosk", "kiosk", 0.04, 7.5, True),
        ("dish-east-bench", "Oak Ridge Overlook Bench", "bench", 0.24, 6.2, False),
        ("dish-telescope", "The Stanford Dish (150-ft Radio Telescope)", "dish", 0.44, 0.0, False),
        ("dish-west-ridge", "Santa Cruz Mountains Overlook", "signpost", 0.68, 6.2, True),
        ("dish-south-bench", "Matadero Valley Bench", "bench", 0.85, 6.2, False),
    ]
    resolved_landmarks = []
    dn_len = len(dense_loop)
    for lid, lname, lkind, t_frac, off_m, has_bulletin in lm_specs:
        idx = int(t_frac * dn_len) % dn_len
        p = dense_loop[idx]
        p_next = dense_loop[(idx + 2) % dn_len]
        tx = p_next[0] - p[0]
        tn = p_next[1] - p[1]
        tlen = max(1e-4, math.hypot(tx, tn))
        tx, tn = tx / tlen, tn / tlen
        # Right perpendicular
        rx, rn = tn, -tx
        if lkind == "dish":
            pe, pn = dish_e, dish_n
        else:
            pe, pn = p[0] + rx * off_m, p[1] + rn * off_m
        yaw_deg = math.degrees(math.atan2(tx, tn))
        if lkind == "gate":
            add_inst("landmark_gate", p[0], p[1], yaw_deg, 1.0)
        elif lkind == "kiosk":
            add_inst("landmark_kiosk", pe, pn, yaw_deg + 90.0, 1.0)
        elif lkind == "bench":
            add_inst("landmark_bench", pe, pn, yaw_deg - 90.0, 1.0)
        elif lkind == "signpost":
            add_inst("landmark_signpost", pe, pn, yaw_deg + 90.0, 1.0)

        resolved_landmarks.append({
            "id": lid,
            "name": lname,
            "kind": lkind,
            "t": t_frac,
            "hasBulletin": has_bulletin,
            "roadEast": round(p[0], 2),
            "roadNorth": round(p[1], 2),
            "roadZ": round(sample_z(p[0], p[1]), 2),
            "propEast": round(pe, 2),
            "propNorth": round(pn, 2),
            "propZ": round(sample_z(pe, pn), 2),
            "tanEast": round(tx, 4),
            "tanNorth": round(tn, 4),
        })

    # 4. Ecological Flora & Boulder Placement (Deterministic Seeded)
    rng = random.Random(20261227)

    # Spatial grid for minimum tree spacing
    tree_pts: list[tuple[float, float]] = []

    def too_close_tree(e: float, n: float, min_d: float) -> bool:
        for te, tn in tree_pts:
            if (e - te) ** 2 + (n - tn) ** 2 < min_d * min_d:
                return True
        return False

    # Coast Live Oaks (520 trees — clustered in moist drainage valleys, north slopes & scenic groves near trail!)
    oak_attempts = 0
    while len(tree_pts) < 520 and oak_attempts < 28000:
        oak_attempts += 1
        e = rng.uniform(-940.0, 940.0)
        n = rng.uniform(-940.0, 940.0)
        if math.hypot(e - dish_e, n - dish_n) < 42.0:
            continue
        wa, wd, wb, ws = sample_masks(e, n)
        if wa > 0.08 or wd > 0.35 or wb > 0.42:
            continue
        if dist_to_road(e, n) < 8.5:
            continue
        slope = sample_slope(e, n)
        if slope > 0.48:
            continue
        # Ecological grove probability: higher in moist drainage channels & organic cluster pockets
        grove = 0.5 + 0.5 * math.sin(e * 0.011 + 0.8) * math.cos(n * 0.012 - 0.5)
        prob = 0.14 + ws * 0.65 + grove * 0.38
        if rng.random() > prob:
            continue
        if too_close_tree(e, n, 12.5):
            continue
        tree_pts.append((e, n))
        add_inst(f"oak_live_{rng.randint(0, 3)}", e, n, rng.uniform(0, 360), rng.uniform(0.78, 1.38))

    # Blue Oaks (210 taller savanna oaks on warmer mid/upper hillsides)
    blue_count = 0
    for _ in range(9000):
        if blue_count >= 210:
            break
        e = rng.uniform(-940.0, 940.0)
        n = rng.uniform(-940.0, 940.0)
        if math.hypot(e - dish_e, n - dish_n) < 44.0:
            continue
        wa, wd, wb, ws = sample_masks(e, n)
        if wa > 0.05 or wd > 0.30 or wb > 0.38 or dist_to_road(e, n) < 10.0:
            continue
        if sample_slope(e, n) > 0.44 or too_close_tree(e, n, 14.0):
            continue
        if sample_z(e, n) < -18.0:
            continue
        tree_pts.append((e, n))
        blue_count += 1
        add_inst(f"oak_blue_{rng.randint(0, 2)}", e, n, rng.uniform(0, 360), rng.uniform(0.85, 1.32))

    # Coyote Brush & CC0 Chaparral Shrubs (780 natural bushy California shrubs — excluding vertical weed stalk shrub_cc0_1!)
    shrub_assets = ["coyote_brush_0", "coyote_brush_1", "shrub_cc0_0"]
    shrub_count = 0
    for _ in range(14000):
        if shrub_count >= 780:
            break
        e = rng.uniform(-950.0, 950.0)
        n = rng.uniform(-950.0, 950.0)
        if math.hypot(e - dish_e, n - dish_n) < 33.0:
            continue
        wa, wd, wb, ws = sample_masks(e, n)
        if wa > 0.05 or dist_to_road(e, n) < 5.0 or sample_slope(e, n) > 0.62:
            continue
        shrub_count += 1
        add_inst(rng.choice(shrub_assets), e, n, rng.uniform(0, 360), rng.uniform(0.70, 1.45))

    # CC0 Franciscan Boulders (260 boulders on steep bedrock slopes & gullies)
    boulder_count = 0
    for _ in range(9000):
        if boulder_count >= 260:
            break
        e = rng.uniform(-940.0, 940.0)
        n = rng.uniform(-940.0, 940.0)
        if math.hypot(e - dish_e, n - dish_n) < 34.0:
            continue
        wa, wd, wb, ws = sample_masks(e, n)
        if wa > 0.05 or dist_to_road(e, n) < 6.0:
            continue
        if wb < 0.14 and ws < 0.25 and rng.random() > 0.08:
            continue
        boulder_count += 1
        add_inst(f"boulder_cc0_{rng.randint(0, 1)}", e, n, rng.uniform(0, 360), rng.uniform(0.65, 2.2))

    # Dense California Wild Oat Grass & Spring Wildflowers (focused heavily around trail corridor + rolling hills!)
    grass_count = 0
    for _ in range(28000):
        if grass_count >= 7200:
            break
        # 55% concentrated within 140m of Dish loop for lush hiker-eye density; 45% across open foothills
        if rng.random() < 0.55:
            re, rn = rng.choice(dense_loop)
            ang = rng.uniform(0, math.pi * 2.0)
            rad = rng.uniform(4.2, 135.0)
            e = max(-960.0, min(960.0, re + math.cos(ang) * rad))
            n = max(-960.0, min(960.0, rn + math.sin(ang) * rad))
        else:
            e = rng.uniform(-950.0, 950.0)
            n = rng.uniform(-950.0, 950.0)
        if math.hypot(e - dish_e, n - dish_n) < 28.5:
            continue
        wa, wd, wb, ws = sample_masks(e, n)
        if wa > 0.05 or wd > 0.55 or wb > 0.45:
            continue
        if sample_slope(e, n) > 0.55:
            continue
        grass_count += 1
        if rng.random() < 0.08:
            add_inst("wildflower_patch", e, n, rng.uniform(0, 360), rng.uniform(0.75, 1.35))
        else:
            add_inst(f"wild_oat_{rng.randint(0, 2)}", e, n, rng.uniform(0, 360), rng.uniform(0.72, 1.55))

    # Outer 2km Ranch Perimeter Fence along playable preserve border (±975m -> realistic physical boundary!)
    border = 970.0
    step = 10.0
    for pos_m in np.arange(-border + 5.0, border, step):
        add_inst("prop_ranch_fence", float(pos_m), border, 0.0, 1.0)
        add_inst("prop_ranch_fence", float(pos_m), -border, 180.0, 1.0)
        add_inst("prop_ranch_fence", border, float(pos_m), 90.0, 1.0)
        add_inst("prop_ranch_fence", -border, float(pos_m), 270.0, 1.0)

    # 5. Define 7 Shared Verification Camera Poses (exact same real-world viewpoints on RTX 5080 & Browser!)
    # Pose 1: Trailhead looking along paved road with Coast Live Oaks + Dish visible ahead
    p0 = dense_loop[0]
    p0_z = sample_z(p0[0], p0[1])
    # Pose 2: Close-up oak grove & wild oat meadow beside paved Dish loop
    oak_sample = tree_pts[0]
    # Pose 3: Dramatic view looking up at the 46m Stanford Dish Radio Telescope from the trail
    dish_view_e, dish_view_n = dish_e + 88.0, dish_n + 62.0
    dish_view_z = sample_z(dish_view_e, dish_view_n)
    # Pose 4: High Ridge Midday Vista overlooking Foothills, Oaks, Dish, Stanford & SF Bay
    ridge_e, ridge_n = 110.0, 125.0
    ridge_z = sample_z(ridge_e, ridge_n)
    # Pose 5: Binocular-Zoom Distant Vista aimed straight at Hoover Tower (east=+1112m, north=+2109m) + real Palo Alto buildings + SF Bay!
    hoover_e, hoover_n = 1112.0, 2109.0
    hoover_z = 26.0 - mid_elev + 45.0  # Stanford campus (~26m elev) + mid-tower height

    verification_shots = [
        {
            "id": "01_closeup_flora_trail",
            "label": "Close-up: Paved Dish Loop, Wild Oats & Coast Live Oak",
            "east": round(p0[0] + 12.0, 2),
            "north": round(p0[1] + 18.0, 2),
            "z": round(sample_z(p0[0] + 12.0, p0[1] + 18.0) + 1.72, 2),
            "lookEast": round(dish_e, 2),
            "lookNorth": round(dish_n, 2),
            "lookZ": round(dish_z + 16.0, 2),
            "fovDeg": 64.0,
            "sunPitchDeg": -40.0,
            "sunYawDeg": -135.0,
            "pathTraced": False,
        },
        {
            "id": "02_stanford_dish_46m",
            "label": "46m Stanford Dish Radio Telescope, SRI Hut & Fence",
            "east": round(dish_view_e, 2),
            "north": round(dish_view_n, 2),
            "z": round(dish_view_z + 3.5, 2),
            "lookEast": round(dish_e, 2),
            "lookNorth": round(dish_n, 2),
            "lookZ": round(dish_z + 18.0, 2),
            "fovDeg": 58.0,
            "sunPitchDeg": -38.0,
            "sunYawDeg": -125.0,
            "pathTraced": False,
        },
        {
            "id": "03_oak_grove_closeup",
            "label": "Coast Live Oak Trunk, Bark & Serrated Canopy Close-up",
            "east": round(oak_sample[0] + 9.5, 2),
            "north": round(oak_sample[1] + 6.0, 2),
            "z": round(sample_z(oak_sample[0] + 9.5, oak_sample[1] + 6.0) + 1.9, 2),
            "lookEast": round(oak_sample[0], 2),
            "lookNorth": round(oak_sample[1], 2),
            "lookZ": round(sample_z(oak_sample[0], oak_sample[1]) + 3.6, 2),
            "fovDeg": 55.0,
            "sunPitchDeg": -34.0,
            "sunYawDeg": -120.0,
            "pathTraced": False,
        },
        {
            "id": "04_ridge_vista_bay",
            "label": "Midday Ridge Panorama: Oaks, Foothills, Palo Alto & SF Bay",
            "east": round(ridge_e, 2),
            "north": round(ridge_n, 2),
            "z": round(ridge_z + 5.5, 2),
            "lookEast": round(hoover_e, 2),
            "lookNorth": round(hoover_n, 2),
            "lookZ": round(hoover_z - 12.0, 2),
            "fovDeg": 64.0,
            "sunPitchDeg": -46.0,
            "sunYawDeg": -140.0,
            "pathTraced": False,
        },
        {
            "id": "05_binoculars_hoover_paloalto",
            "label": "Binoculars 3.5x Zoom: Hoover Tower, Real 3D Stanford/Palo Alto Buildings & Bay",
            "east": round(ridge_e, 2),
            "north": round(ridge_n, 2),
            "z": round(ridge_z + 5.5, 2),
            "lookEast": round(hoover_e, 2),
            "lookNorth": round(hoover_n, 2),
            "lookZ": round(hoover_z, 2),
            "fovDeg": 18.0,
            "sunPitchDeg": -36.0,
            "sunYawDeg": -130.0,
            "pathTraced": False,
        },
        {
            "id": "06_golden_hour_dish",
            "label": "Golden Hour Grazing Light: Stanford Dish & California Oaks",
            "east": round(dish_view_e + 22.0, 2),
            "north": round(dish_view_n - 18.0, 2),
            "z": round(sample_z(dish_view_e + 22.0, dish_view_n - 18.0) + 4.0, 2),
            "lookEast": round(dish_e, 2),
            "lookNorth": round(dish_n, 2),
            "lookZ": round(dish_z + 15.0, 2),
            "fovDeg": 60.0,
            "sunPitchDeg": -12.0,
            "sunYawDeg": -105.0,
            "pathTraced": False,
        },
        {
            "id": "07_pathtracer_reference",
            "label": "64-SPP Path Tracer Reference: Stanford Dish & California Oaks",
            "east": round(dish_view_e + 22.0, 2),
            "north": round(dish_view_n - 18.0, 2),
            "z": round(sample_z(dish_view_e + 22.0, dish_view_n - 18.0) + 4.0, 2),
            "lookEast": round(dish_e, 2),
            "lookNorth": round(dish_n, 2),
            "lookZ": round(dish_z + 15.0, 2),
            "fovDeg": 60.0,
            "sunPitchDeg": -12.0,
            "sunYawDeg": -105.0,
            "pathTraced": True,
        },
    ]

    # 6. Write Desktop JSON + Web Manifest JSON + Compact Binary Instance Table (12 bytes/instance!)
    # Binary format: Header = magic b'BAFI' (4B) + uint32 count (4B)
    # Per record (12B): int16 east_dm, int16 north_dm, int16 z_dm, uint16 scale_mm, uint8 typeId, uint8 yaw_u8, uint16 pad
    bin_buf = bytearray(struct.pack("<4sI", b"BAFI", len(instances)))
    for inst in instances:
        e_dm = max(-32767, min(32767, int(round(inst["east"] * 10.0))))
        n_dm = max(-32767, min(32767, int(round(inst["north"] * 10.0))))
        z_dm = max(-32767, min(32767, int(round(inst["z"] * 10.0))))
        sc_mm = max(10, min(65535, int(round(inst["scale"] * 1000.0))))
        yaw_u8 = int(round((inst["yawDeg"] / 360.0) * 255.0)) & 0xFF
        bin_buf.extend(struct.pack("<hhhHBBH", e_dm, n_dm, z_dm, sc_mm, inst["typeId"], yaw_u8, 0))

    (WEB_DISH_DIR / "dish_instances.bin").write_bytes(bytes(bin_buf))

    desktop_payload = {
        "originLat": ORIGIN_LAT,
        "originLon": ORIGIN_LON,
        "minElevM": min_elev,
        "maxElevM": max_elev,
        "midElevM": mid_elev,
        "spanM": span_m,
        "assetTypes": ASSET_TYPES,
        "landmarks": resolved_landmarks,
        "verificationShots": verification_shots,
        "instances": instances,
    }
    (DESKTOP_SHARED / "dish_instances.json").write_text(json.dumps(desktop_payload, indent=2), encoding="utf-8")

    web_manifest = {
        "trailId": "dish-trail",
        "originLat": ORIGIN_LAT,
        "originLon": ORIGIN_LON,
        "worldSizeM": 2016.0,
        "heightGridSize": 513,
        "minElevM": min_elev,
        "maxElevM": max_elev,
        "midElevM": mid_elev,
        "spanM": span_m,
        "assetTypes": ASSET_TYPES,
        "loopWaypointsEN": [[round(e, 2), round(n, 2)] for e, n in dense_loop[::4]],
        "landmarks": resolved_landmarks,
        "verificationShots": verification_shots,
    }
    (WEB_DISH_DIR / "dish_manifest.json").write_text(json.dumps(web_manifest, indent=2), encoding="utf-8")

    print(
        f"Exported Stanford Dish shared bundle: {len(instances)} instances "
        f"(height_513.bin={(WEB_DISH_DIR / 'height_513.bin').stat().st_size // 1024} KB, "
        f"splat_1024.webp={(WEB_DISH_DIR / 'splat_1024.webp').stat().st_size // 1024} KB, "
        f"dish_instances.bin={len(bin_buf) // 1024} KB)"
    )


if __name__ == "__main__":
    main()
