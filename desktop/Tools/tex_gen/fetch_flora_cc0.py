"""
Fetches real CC0 Poly Haven photogrammetry (oak bark 4K + CC0 3D nature scans),
converts Desktop 4K ground textures into compact 1K WebP for the shared Web common pool,
and synthesizes high-resolution botanical leaf/grass/wildflower alpha cutout textures
for both Desktop (PNG) and Web (WebP).
"""
from __future__ import annotations

import json
import math
import os
import random
from pathlib import Path
from typing import Any

import numpy as np
import requests
from PIL import Image, ImageDraw, ImageFilter

TOOLS_DIR = Path(__file__).resolve().parent.parent
DESKTOP_ROOT = TOOLS_DIR.parent
REPO_ROOT = DESKTOP_ROOT.parent

TEX4K_DIR = DESKTOP_ROOT / "Generated" / "Textures4K"
RAW_MODELS_DIR = DESKTOP_ROOT / "Generated" / "RawDownloads" / "PolyHavenModels"
FLORA_TEX_DESKTOP = TEX4K_DIR / "Flora"
WEB_COMMON_TEX = REPO_ROOT / "web" / "public" / "shared" / "common" / "textures"

HEADERS = {"User-Agent": "BayAreaFoothillsPipeline/1.0"}


def download_file(url: str, dest: Path) -> bool:
    if dest.exists() and dest.stat().st_size > 1024:
        return True
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        r = requests.get(url, headers=HEADERS, timeout=60, stream=True)
        r.raise_for_status()
        with open(dest, "wb") as f:
            for chunk in r.iter_content(chunk_size=131072):
                if chunk:
                    f.write(chunk)
        return True
    except Exception as exc:
        print(f"[WARN] Failed downloading {url}: {exc}")
        return False


def fetch_oak_bark_4k() -> None:
    """Download real 4K CC0 oak bark photogrammetry from Poly Haven."""
    asset_id = "jolcham_oak_bark_01"
    out_dir = TEX4K_DIR / "OakBark"
    out_dir.mkdir(parents=True, exist_ok=True)
    print(f"Fetching Poly Haven 4K CC0 Oak Bark ({asset_id})...")
    files_json = requests.get(
        f"https://api.polyhaven.com/files/{asset_id}", headers=HEADERS, timeout=20
    ).json()

    mapping = {
        "Diffuse": ("T_OakBark_Albedo", ["jpg", "png"]),
        "nor_dx": ("T_OakBark_Normal", ["png", "jpg"]),
        "Rough": ("T_OakBark_Rough", ["png", "jpg"]),
        "AO": ("T_OakBark_AO", ["png", "jpg"]),
    }
    manifest: dict[str, str] = {}
    for ph_key, (stem, exts) in mapping.items():
        node = files_json.get(ph_key, {})
        res_node = node.get("4k") or node.get("2k") or node.get("1k") or {}
        url = None
        chosen_ext = "png"
        for ext in exts:
            if ext in res_node and "url" in res_node[ext]:
                url = res_node[ext]["url"]
                chosen_ext = ext
                break
        if not url:
            continue
        dest = out_dir / f"{stem}.{chosen_ext}"
        if download_file(url, dest):
            manifest[ph_key] = str(dest)
            # Export 1K WebP for Web shared common pool
            WEB_COMMON_TEX.mkdir(parents=True, exist_ok=True)
            web_dest = WEB_COMMON_TEX / f"{stem}.webp"
            if not web_dest.exists():
                img = Image.open(dest)
                if ph_key == "Diffuse":
                    img = img.convert("RGB")
                elif ph_key == "nor_dx":
                    img = img.convert("RGB")
                    # Convert DirectX normal (-Y) to OpenGL normal (+Y) for Three.js!
                    arr = np.array(img, dtype=np.uint8)
                    arr[:, :, 1] = 255 - arr[:, :, 1]
                    img = Image.fromarray(arr, mode="RGB")
                else:
                    img = img.convert("L")
                img = img.resize((1024, 1024), Image.Resampling.LANCZOS)
                img.save(web_dest, "WEBP", quality=84, method=5)

    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"Oak bark 4K + 1K WebP ready ({len(manifest)} channels).")


def fetch_cc0_models() -> None:
    """Download real CC0 3D scanned boulders, grass, and shrubs from Poly Haven."""
    model_ids = [
        "boulder_01",
        "namaqualand_boulder_02",
        "grass_medium_01",
        "wild_rooibos_bush",
        "shrub_01",
    ]
    for mid in model_ids:
        mdir = RAW_MODELS_DIR / mid
        gltf_dest = mdir / f"{mid}.gltf"
        if gltf_dest.exists() and gltf_dest.stat().st_size > 512:
            print(f"[Cached] Poly Haven CC0 model: {mid}")
            continue
        print(f"Fetching Poly Haven CC0 3D model: {mid}...")
        try:
            info = requests.get(
                f"https://api.polyhaven.com/files/{mid}", headers=HEADERS, timeout=20
            ).json()
            gltf_root = info.get("gltf", {})
            res_node = gltf_root.get("2k") or gltf_root.get("1k") or gltf_root.get("4k")
            if not res_node or "gltf" not in res_node:
                print(f"[WARN] No glTF entry for {mid}")
                continue
            entry = res_node["gltf"]
            download_file(entry["url"], gltf_dest)
            for rel_path, inc in entry.get("include", {}).items():
                inc_dest = mdir / rel_path
                download_file(inc["url"], inc_dest)
            print(f"Downloaded CC0 3D scan: {mid} ({len(entry.get('include', {}))} included files)")
        except Exception as exc:
            print(f"[WARN] Skipping {mid}: {exc}")


def convert_ground_textures_to_webp() -> None:
    """Convert existing 4K Poly Haven ground scans to compact 1024x1024 WebP in web/public/shared/common/textures/."""
    WEB_COMMON_TEX.mkdir(parents=True, exist_ok=True)
    layers = ["DishAsphalt", "FoothillDirt", "GoldenMeadow", "FranciscanRock", "DrainageSilt"]
    channels = [
        ("Albedo", ".jpg", "RGB", False, 82),
        ("Normal", ".png", "RGB", True, 85),
        ("Rough", ".png", "L", False, 80),
    ]
    converted = 0
    for layer in layers:
        ldir = TEX4K_DIR / layer
        if not ldir.exists():
            continue
        for ch, ext, mode, flip_g, q in channels:
            src = ldir / f"T_{layer}_{ch}{ext}"
            if not src.exists():
                alt = ldir / f"T_{layer}_{ch}.png"
                src = alt if alt.exists() else src
            if not src.exists():
                continue
            dst = WEB_COMMON_TEX / f"T_{layer}_{ch}.webp"
            if dst.exists() and dst.stat().st_size > 4096:
                converted += 1
                continue
            img = Image.open(src).convert(mode)
            if flip_g:
                # Poly Haven ground normals are DirectX (-Y); flip G to OpenGL (+Y) for Three.js
                arr = np.array(img, dtype=np.uint8)
                arr[:, :, 1] = 255 - arr[:, :, 1]
                img = Image.fromarray(arr, mode="RGB")
            img = img.resize((1024, 1024), Image.Resampling.LANCZOS)
            img.save(dst, "WEBP", quality=q, method=5)
            converted += 1
    print(f"Shared Web 1K WebP ground textures ready ({converted} files).")


def _draw_serrated_leaf(
    draw_col: ImageDraw.ImageDraw,
    draw_alp: ImageDraw.ImageDraw,
    draw_hgt: ImageDraw.ImageDraw,
    cx: float,
    cy: float,
    angle: float,
    length: float,
    width: float,
    color: tuple[int, int, int],
    serrations: int = 5,
    lobed: bool = False,
) -> None:
    cos_a, sin_a = math.cos(angle), math.sin(angle)
    pts_l = []
    pts_r = []
    steps = 18
    for i in range(steps + 1):
        u = i / steps
        # Cupped oval leaf profile
        base_w = math.sin(u * math.pi) ** 0.72 * width * 0.5
        if lobed:
            lobe = 0.72 + 0.36 * math.sin(u * math.pi * serrations) ** 2
            w = base_w * lobe
        else:
            tooth = 1.0 + 0.14 * math.sin(u * math.pi * serrations * 2.0) * math.sin(u * math.pi)
            w = base_w * tooth
        lx = u * length
        for side, bucket in ((-1, pts_l), (1, pts_r)):
            px = cx + cos_a * lx - sin_a * (side * w)
            py = cy + sin_a * lx + cos_a * (side * w)
            bucket.append((px, py))
    poly = pts_l + list(reversed(pts_r))
    draw_col.polygon(poly, fill=color)
    draw_alp.polygon(poly, fill=255)
    # Leaf midrib highlight & height ridge
    tip_x = cx + cos_a * length * 0.92
    tip_y = cy + sin_a * length * 0.92
    vein_col = (
        min(255, int(color[0] * 1.18 + 12)),
        min(255, int(color[1] * 1.2 + 12)),
        min(255, int(color[2] * 1.12 + 8)),
    )
    draw_col.line([(cx, cy), (tip_x, tip_y)], fill=vein_col, width=max(1, int(width * 0.08)))
    draw_hgt.polygon(poly, fill=165)
    draw_hgt.line([(cx, cy), (tip_x, tip_y)], fill=235, width=max(2, int(width * 0.14)))


def _height_to_normal(height_img: Image.Image, strength: float = 3.0, directx: bool = False) -> Image.Image:
    h = np.asarray(height_img.filter(ImageFilter.GaussianBlur(radius=1.2)), dtype=np.float32) / 255.0
    gx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * strength
    gy = (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) * strength
    if directx:
        gy = -gy
    nz = np.ones_like(h)
    inv = 1.0 / np.sqrt(gx * gx + gy * gy + nz * nz)
    nx = (-gx * inv * 0.5 + 0.5) * 255.0
    ny = (-gy * inv * 0.5 + 0.5) * 255.0
    nz_u8 = (nz * inv * 0.5 + 0.5) * 255.0
    rgb = np.stack([nx, ny, nz_u8], axis=-1).clip(0, 255).astype(np.uint8)
    return Image.fromarray(rgb, mode="RGB")


def _dilate_rgb_bleed(rgb_img: Image.Image, alpha_img: Image.Image, passes: int = 10) -> Image.Image:
    """Bleed leaf RGB colors into transparent background so mipmaps never get dark/white fringes!"""
    rgb = np.asarray(rgb_img, dtype=np.uint8).copy()
    mask = np.asarray(alpha_img, dtype=np.uint8) > 16
    for _ in range(passes):
        if mask.all():
            break
        acc = np.zeros((rgb.shape[0], rgb.shape[1], 3), dtype=np.float32)
        cnt = np.zeros((rgb.shape[0], rgb.shape[1]), dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            sm = np.roll(np.roll(mask, dy, axis=0), dx, axis=1)
            sr = np.roll(np.roll(rgb, dy, axis=0), dx, axis=1)
            acc += sr * sm[:, :, None]
            cnt += sm
        fill = (~mask) & (cnt > 0)
        rgb[fill] = (acc[fill] / cnt[fill, None]).astype(np.uint8)
        mask[fill] = True
    return Image.fromarray(rgb, mode="RGB")


def generate_botanical_leaf_card(
    name: str,
    seed: int,
    palette: list[tuple[int, int, int]],
    twig_color: tuple[int, int, int],
    leaf_len: tuple[float, float],
    leaf_w: tuple[float, float],
    count: int,
    lobed: bool = False,
    serrations: int = 5,
) -> None:
    """Generates a 1024x1024 botanical branching twig + leaf sprig cutout (PNG for UE5 + WebP for Web)."""
    FLORA_TEX_DESKTOP.mkdir(parents=True, exist_ok=True)
    WEB_COMMON_TEX.mkdir(parents=True, exist_ok=True)

    size = 1024
    col = Image.new("RGB", (size, size), (45, 58, 32))
    alp = Image.new("L", (size, size), 0)
    hgt = Image.new("L", (size, size), 80)
    dcol, dalp, dhgt = ImageDraw.Draw(col), ImageDraw.Draw(alp), ImageDraw.Draw(hgt)
    rng = random.Random(seed)

    # Central woody stem + 7 organic side shoots
    cx, by = size * 0.5, size * 0.95
    branches: list[tuple[float, float, float, float, float]] = []
    # Main stem curve
    pts = [(cx, by)]
    x, y = cx, by
    for s in range(1, 9):
        x += rng.uniform(-22, 22)
        y -= size * 0.095
        pts.append((x, y))
        w_twig = max(3, int(14 - s * 1.2))
        dcol.line([pts[-2], pts[-1]], fill=twig_color, width=w_twig)
        dalp.line([pts[-2], pts[-1]], fill=255, width=w_twig)
        dhgt.line([pts[-2], pts[-1]], fill=190, width=w_twig)
        if s >= 2:
            for side in (-1, 1):
                ang = -math.pi * 0.5 + side * rng.uniform(0.45, 1.12)
                blen = rng.uniform(160, 290) * (1.15 - s * 0.07)
                ex = x + math.cos(ang) * blen
                ey = y + math.sin(ang) * blen
                dcol.line([(x, y), (ex, ey)], fill=twig_color, width=max(2, w_twig - 3))
                dalp.line([(x, y), (ex, ey)], fill=255, width=max(2, w_twig - 3))
                dhgt.line([(x, y), (ex, ey)], fill=175, width=max(2, w_twig - 3))
                branches.append((x, y, ex, ey, ang))

    # Populate dense realistic leaves along every shoot + crown cluster
    for _ in range(count):
        sx, sy, ex, ey, bang = rng.choice(branches)
        t = rng.uniform(0.12, 1.04)
        lx = sx + (ex - sx) * t + rng.uniform(-16, 16)
        ly = sy + (ey - sy) * t + rng.uniform(-16, 16)
        lang = bang + rng.uniform(-1.15, 1.15)
        ll = rng.uniform(*leaf_len)
        lw = rng.uniform(*leaf_w)
        base = rng.choice(palette)
        jitter = rng.uniform(0.84, 1.14)
        c = tuple(max(0, min(255, int(v * jitter))) for v in base)
        _draw_serrated_leaf(dcol, dalp, dhgt, lx, ly, lang, ll, lw, c, serrations=serrations, lobed=lobed)

    # Also add terminal cluster at top of main stem
    tx, ty = pts[-1]
    for _ in range(max(18, count // 5)):
        ang = rng.uniform(-math.pi, 0.25)
        ll = rng.uniform(*leaf_len) * 0.92
        lw = rng.uniform(*leaf_w) * 0.92
        base = rng.choice(palette)
        jitter = rng.uniform(0.88, 1.16)
        c = tuple(max(0, min(255, int(v * jitter))) for v in base)
        _draw_serrated_leaf(
            dcol, dalp, dhgt, tx + rng.uniform(-24, 24), ty + rng.uniform(-24, 24),
            ang, ll, lw, c, serrations=serrations, lobed=lobed
        )

    col = _dilate_rgb_bleed(col, alp, passes=12)
    rgba = col.copy()
    rgba.putalpha(alp)

    nrm_dx = _height_to_normal(hgt, strength=3.2, directx=True)
    nrm_gl = _height_to_normal(hgt, strength=3.2, directx=False)

    # Save Desktop 1024 PNGs (RGBA Albedo+Alpha, DX Normal)
    rgba.save(FLORA_TEX_DESKTOP / f"{name}_RGBA.png", "PNG")
    nrm_dx.save(FLORA_TEX_DESKTOP / f"{name}_Normal.png", "PNG")

    # Save Web 512 WebP (ultra-compact alpha cutout + GL normal)
    rgba.resize((512, 512), Image.Resampling.LANCZOS).save(
        WEB_COMMON_TEX / f"{name}_RGBA.webp", "WEBP", quality=86, method=5
    )
    nrm_gl.resize((512, 512), Image.Resampling.LANCZOS).save(
        WEB_COMMON_TEX / f"{name}_Normal.webp", "WEBP", quality=82, method=5
    )
    print(f"Generated botanical card: {name}")


def generate_grass_and_wildflower_cards() -> None:
    """Generates California Wild Oat (Avena fatua) & Spring Poppy/Lupine botanical cutout textures."""
    FLORA_TEX_DESKTOP.mkdir(parents=True, exist_ok=True)
    WEB_COMMON_TEX.mkdir(parents=True, exist_ok=True)

    size = 1024
    # 1. California Wild Oat / Bunchgrass (neutral-pale warm straw so Season shader shifts green <-> golden cleanly!)
    col = Image.new("RGB", (size, size), (175, 165, 120))
    alp = Image.new("L", (size, size), 0)
    hgt = Image.new("L", (size, size), 80)
    dcol, dalp, dhgt = ImageDraw.Draw(col), ImageDraw.Draw(alp), ImageDraw.Draw(hgt)
    rng = random.Random(4242)

    for i in range(95):
        bx = rng.uniform(size * 0.08, size * 0.92)
        by = size * 0.99
        bh = rng.uniform(size * 0.36, size * 0.92)
        bend = rng.uniform(-160, 160)
        bw = rng.uniform(7, 15)
        shade = rng.uniform(0.84, 1.12)
        # Neutral warm-olive oat tone (shader tints emerald in Winter/Spring, golden in Summer/Fall)
        base_r = int(min(255, 198 * shade))
        base_g = int(min(255, 188 * shade))
        base_b = int(min(255, 128 * shade))
        segs = 10
        prev = (bx, by)
        for s in range(1, segs + 1):
            u = s / segs
            px = bx + bend * (u * u)
            py = by - bh * u + abs(bend) * 0.14 * (u * u * u)
            w = max(1, int(bw * (1.0 - u * 0.84)))
            # Slightly darker roots for grounded AO!
            root_ao = 0.55 + 0.45 * min(1.0, u * 2.2)
            c = (int(base_r * root_ao), int(base_g * root_ao), int(base_b * root_ao))
            dcol.line([prev, (px, py)], fill=c, width=w)
            dalp.line([prev, (px, py)], fill=255, width=w)
            dhgt.line([prev, (px, py)], fill=int(150 + 80 * u), width=w)
            prev = (px, py)
        # Drooping Wild Oat seed panicle spikelets on taller stalks
        if bh > size * 0.62 and i % 3 == 0:
            tx, ty = prev
            for k in range(5):
                sx = tx + rng.uniform(-24, 24)
                sy = ty + k * 16 + rng.uniform(-6, 12)
                dcol.line([(tx, ty + k * 10), (sx, sy)], fill=(208, 192, 134), width=2)
                dalp.line([(tx, ty + k * 10), (sx, sy)], fill=255, width=2)
                dcol.ellipse([sx - 6, sy - 11, sx + 6, sy + 11], fill=(224, 206, 146))
                dalp.ellipse([sx - 6, sy - 11, sx + 6, sy + 11], fill=255)
                dhgt.ellipse([sx - 6, sy - 11, sx + 6, sy + 11], fill=235)

    col = _dilate_rgb_bleed(col, alp, passes=10)
    rgba = col.copy()
    rgba.putalpha(alp)
    rgba.save(FLORA_TEX_DESKTOP / "T_WildOat_Blade_RGBA.png", "PNG")
    _height_to_normal(hgt, 2.5, True).save(FLORA_TEX_DESKTOP / "T_WildOat_Blade_Normal.png", "PNG")
    rgba.resize((512, 512), Image.Resampling.LANCZOS).save(
        WEB_COMMON_TEX / "T_WildOat_Blade_RGBA.webp", "WEBP", quality=85, method=5
    )
    _height_to_normal(hgt, 2.5, False).resize((512, 512), Image.Resampling.LANCZOS).save(
        WEB_COMMON_TEX / "T_WildOat_Blade_Normal.webp", "WEBP", quality=80, method=5
    )

    # 2. Spring California Poppy & Lupine Wildflower Card
    col2 = Image.new("RGB", (size, size), (82, 118, 52))
    alp2 = Image.new("L", (size, size), 0)
    hgt2 = Image.new("L", (size, size), 80)
    dcol2, dalp2, dhgt2 = ImageDraw.Draw(col2), ImageDraw.Draw(alp2), ImageDraw.Draw(hgt2)
    rng2 = random.Random(7777)
    for i in range(42):
        bx = rng2.uniform(size * 0.12, size * 0.88)
        bh = rng2.uniform(size * 0.35, size * 0.78)
        bend = rng2.uniform(-90, 90)
        tx = bx + bend
        ty = size * 0.98 - bh
        dcol2.line([(bx, size * 0.98), (tx, ty)], fill=(78, 116, 54), width=5)
        dalp2.line([(bx, size * 0.98), (tx, ty)], fill=255, width=5)
        dhgt2.line([(bx, size * 0.98), (tx, ty)], fill=170, width=5)
        if i % 3 == 0:
            # Golden California Poppy (4 silky cupped petals!)
            for p in range(4):
                a = p * math.pi * 0.5 + rng2.uniform(-0.2, 0.2)
                px = tx + math.cos(a) * 18
                py = ty + math.sin(a) * 14
                dcol2.ellipse([px - 17, py - 15, px + 17, py + 15], fill=(242, 132, 18))
                dalp2.ellipse([px - 17, py - 15, px + 17, py + 15], fill=255)
                dhgt2.ellipse([px - 17, py - 15, px + 17, py + 15], fill=235)
            dcol2.ellipse([tx - 7, ty - 7, tx + 7, ty + 7], fill=(252, 204, 42))
        elif i % 3 == 1:
            # Purple California Lupine flower spire
            for step in range(8):
                ly = ty - step * 13
                r = 12 - step * 0.9
                dcol2.ellipse([tx - r, ly - r * 0.8, tx + r, ly + r * 0.8], fill=(104, 82, 178))
                dalp2.ellipse([tx - r, ly - r * 0.8, tx + r, ly + r * 0.8], fill=255)
                dhgt2.ellipse([tx - r, ly - r * 0.8, tx + r, ly + r * 0.8], fill=220)

    col2 = _dilate_rgb_bleed(col2, alp2, passes=10)
    rgba2 = col2.copy()
    rgba2.putalpha(alp2)
    rgba2.save(FLORA_TEX_DESKTOP / "T_Wildflower_Bloom_RGBA.png", "PNG")
    rgba2.resize((512, 512), Image.Resampling.LANCZOS).save(
        WEB_COMMON_TEX / "T_Wildflower_Bloom_RGBA.webp", "WEBP", quality=85, method=5
    )
    print("Generated Wild Oat & California Wildflower botanical cards.")


def main() -> None:
    fetch_oak_bark_4k()
    fetch_cc0_models()
    convert_ground_textures_to_webp()

    # Coast Live Oak (Quercus agrifolia): rich dark California olive-green serrated holly leaves
    generate_botanical_leaf_card(
        name="T_CoastLiveOak_Leaf",
        seed=101,
        palette=[(56, 76, 38), (68, 90, 44), (48, 66, 32), (82, 102, 52)],
        twig_color=(72, 58, 46),
        leaf_len=(64, 112),
        leaf_w=(36, 62),
        count=145,
        lobed=False,
        serrations=5,
    )
    # Blue Oak (Quercus douglasii): softer blue-sage lobed oak leaves
    generate_botanical_leaf_card(
        name="T_BlueOak_Leaf",
        seed=202,
        palette=[(84, 106, 78), (96, 118, 88), (72, 92, 68), (108, 126, 94)],
        twig_color=(98, 90, 82),
        leaf_len=(72, 118),
        leaf_w=(42, 68),
        count=130,
        lobed=True,
        serrations=4,
    )
    # Coyote Brush (Baccharis pilularis): dense small bright-olive chaparral leaves
    generate_botanical_leaf_card(
        name="T_CoyoteBrush_Leaf",
        seed=303,
        palette=[(78, 98, 52), (92, 110, 58), (64, 82, 42), (104, 118, 66)],
        twig_color=(86, 72, 54),
        leaf_len=(32, 56),
        leaf_w=(18, 30),
        count=240,
        lobed=False,
        serrations=3,
    )
    generate_grass_and_wildflower_cards()
    print("ALL CC0 FLORA & SHARED COMMON TEXTURES READY.")


if __name__ == "__main__":
    main()
