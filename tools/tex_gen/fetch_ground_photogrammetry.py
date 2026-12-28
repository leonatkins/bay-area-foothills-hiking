"""
Cross-platform Python fetcher for Poly Haven CC0 4K ground photogrammetry scans.
Replaces the legacy Windows PowerShell script (archived on the `desktop` branch).

Downloads 4K (fallback 2K) PBR textures for the 5 Bay Area foothill strata into
`.cache/Textures4K/<Layer>/` for conversion by `fetch_flora_cc0.py` into WebP/KTX2
assets under `web/public/shared/common/textures/`.
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import requests

TOOLS_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = TOOLS_DIR.parent
OUT_ROOT = REPO_ROOT / ".cache" / "Textures4K"

HEADERS = {"User-Agent": "BayAreaFoothillsPipeline/2.0"}

LAYER_SPECS: list[tuple[str, list[str], str]] = [
    ("DishAsphalt", ["asphalt_04", "asphalt_02", "asphalt_01", "damaged_asphalt"], r"asphalt"),
    ("FoothillDirt", ["brown_mud_dry", "gravelly_sand", "coast_sand_rocks_02", "dirt_floor"], r"dirt|gravel|mud_dry"),
    ("GoldenMeadow", ["sparse_grass", "aerial_grass_rock", "forrest_ground_01", "dry_grass"], r"grass"),
    ("FranciscanRock", ["rock_face", "cliff_side", "rock_boulder_dry", "sandstone_cracks"], r"rock_face|cliff|sandstone"),
    ("DrainageSilt", ["river_small_rocks", "brown_mud_02", "mud_cracked_dry_03", "pebble_ground_01"], r"river|pebble|mud"),
]

CHANNEL_SPECS: list[tuple[str, list[str]]] = [
    ("Albedo", ["Diffuse", "col"]),
    # Keep nor_dx first so fetch_flora_cc0.py's DX->OpenGL green-channel flip remains consistent
    ("Normal", ["nor_dx", "nor_gl"]),
    ("Rough", ["Rough", "rough"]),
    ("AO", ["AO", "ao"]),
    ("Disp", ["Displacement", "disp"]),
]


def pick_asset(all_names: list[str], preferred: list[str], fallback_regex: str) -> str | None:
    name_set = set(all_names)
    for candidate in preferred:
        if candidate in name_set:
            return candidate
    matches = sorted(n for n in all_names if re.search(fallback_regex, n))
    return matches[0] if matches else None


def download_file(url: str, dest: Path) -> None:
    if dest.exists() and dest.stat().st_size > 1024:
        print(f"  Cached -> {dest.name}")
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    print(f"  Downloading -> {dest.name} ...")
    with requests.get(url, headers=HEADERS, timeout=60, stream=True) as resp:
        resp.raise_for_status()
        with open(dest, "wb") as f:
            for chunk in resp.iter_content(chunk_size=131072):
                if chunk:
                    f.write(chunk)


def main() -> None:
    OUT_ROOT.mkdir(parents=True, exist_ok=True)
    print("Querying Poly Haven CC0 4K photogrammetry catalog...")
    catalog: dict[str, Any] = requests.get(
        "https://api.polyhaven.com/assets?t=textures", headers=HEADERS, timeout=30
    ).json()
    all_names = list(catalog.keys())

    manifest: dict[str, Any] = {}
    for layer, preferred, fallback_re in LAYER_SPECS:
        asset_id = pick_asset(all_names, preferred, fallback_re)
        if not asset_id:
            print(f"[WARN] No Poly Haven asset matched for {layer}")
            continue
        print(f"\n[{layer}] Selected Poly Haven CC0 scan: {asset_id}")
        layer_dir = OUT_ROOT / layer
        layer_dir.mkdir(parents=True, exist_ok=True)

        files: dict[str, Any] = requests.get(
            f"https://api.polyhaven.com/files/{asset_id}", headers=HEADERS, timeout=30
        ).json()
        saved: dict[str, str] = {}

        for ch, candidates in CHANNEL_SPECS:
            found = next((files[c] for c in candidates if c in files), None)
            if not isinstance(found, dict):
                continue
            res_obj = found.get("4k") or found.get("2k")
            if not isinstance(res_obj, dict):
                continue

            if ch == "Albedo" and "jpg" in res_obj:
                fmt_obj, ext = res_obj["jpg"], "jpg"
            elif "png" in res_obj:
                fmt_obj, ext = res_obj["png"], "png"
            elif "jpg" in res_obj:
                fmt_obj, ext = res_obj["jpg"], "jpg"
            elif "exr" in res_obj:
                fmt_obj, ext = res_obj["exr"], "exr"
            else:
                continue

            url = fmt_obj.get("url")
            if not url:
                continue
            dest = layer_dir / f"T_{layer}_{ch}.{ext}"
            download_file(url, dest)
            saved[ch] = str(dest.relative_to(REPO_ROOT))

        manifest[layer] = {"assetId": asset_id, "files": saved}

    manifest_path = OUT_ROOT / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"\nSaved 4K Photogrammetry Manifest -> {manifest_path}")


if __name__ == "__main__":
    main()
