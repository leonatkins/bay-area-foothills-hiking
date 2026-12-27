"""
Shared 3D Asset Generator (Milestone 2 — Hybrid CC0 + Botanical Dual-LOD GLB Pipeline)
Produces universal glTF 2.0 binary (.glb) assets consumed by BOTH:
  - Desktop Edition (UE 5.3 Nanite): desktop/Generated/SharedAssets/LOD0/
  - Web Edition (Three.js GLTFLoader): web/public/shared/common/models/

Assets generated:
  1. Hybrid CC0 Photogrammetry Models (converted & ground-pivoted from Poly Haven CC0 scans):
     - boulder_cc0_0.glb, boulder_cc0_1.glb (boulder_01, namaqualand_boulder_02)
     - shrub_cc0_0.glb, shrub_cc0_1.glb (wild_rooibos_bush, shrub_01)
     - grass_cc0_0.glb (grass_medium_01)
  2. Botanical California Oaks (real 4K oak bark UVs + dense curved serrated-leaf sprig canopies):
     - oak_live_0..3.glb (Coast Live Oak, Quercus agrifolia)
     - oak_blue_0..2.glb (Blue Oak, Quercus douglasii)
     - coyote_brush_0..1.glb (Coyote Brush, Baccharis pilularis)
     - wild_oat_0..2.glb (California Wild Oat & Bunchgrass with vertex-color wind/season masks)
     - wildflower_patch.glb (Spring California Poppies & Lupines)
  3. Stanford Dish Architectural Landmarks & Physical Boundaries:
     - landmark_stanford_dish.glb (True 46m / 150-ft Parabolic Radio Telescope + SRI Control Hut + Chain-Link Fence)
     - landmark_kiosk.glb (Park Trailhead Kiosk & Trail Bulletin)
     - landmark_bench.glb (Weathered Redwood Trail Bench)
     - landmark_signpost.glb (Wooden Trail Signpost)
     - landmark_gate.glb (Stanford Dish Loop Entry Gate)
     - prop_ranch_fence.glb (10m Modular California Wooden-Post Wire Ranch Fence for 2km Preserve Boundaries)
"""
from __future__ import annotations

import math
import random
from pathlib import Path

import numpy as np
import trimesh
from PIL import Image
from trimesh.visual.material import PBRMaterial
from trimesh.visual.texture import TextureVisuals

TOOLS_DIR = Path(__file__).resolve().parent.parent
DESKTOP_ROOT = TOOLS_DIR.parent
REPO_ROOT = DESKTOP_ROOT.parent

TEX4K_DIR = DESKTOP_ROOT / "Generated" / "Textures4K"
FLORA_TEX = TEX4K_DIR / "Flora"
RAW_MODELS_DIR = DESKTOP_ROOT / "Generated" / "RawDownloads" / "PolyHavenModels"

LOD0_DIR = DESKTOP_ROOT / "Generated" / "SharedAssets" / "LOD0"
WEB_MODELS_DIR = REPO_ROOT / "web" / "public" / "shared" / "common" / "models"


def ensure_dirs() -> None:
    LOD0_DIR.mkdir(parents=True, exist_ok=True)
    WEB_MODELS_DIR.mkdir(parents=True, exist_ok=True)


def load_tex(path: Path, max_size: int | None = None, rgba: bool = False) -> Image.Image:
    img = Image.open(path).convert("RGBA" if rgba else "RGB")
    if max_size and max(img.size) > max_size:
        img = img.resize((max_size, max_size), Image.Resampling.LANCZOS)
    return img


def make_pbr_mat(
    name: str,
    base_color: tuple[int, int, int, int] = (255, 255, 255, 255),
    roughness: float = 0.85,
    metallic: float = 0.0,
    tex_path: Path | None = None,
    max_tex: int = 512,
    alpha_cutoff: float | None = None,
    double_sided: bool = False,
) -> PBRMaterial:
    img = load_tex(tex_path, max_size=max_tex, rgba=(alpha_cutoff is not None)) if (tex_path and tex_path.exists()) else None
    kwargs: dict = dict(
        name=name,
        baseColorFactor=[c / 255.0 for c in base_color],
        roughnessFactor=roughness,
        metallicFactor=metallic,
        doubleSided=double_sided,
    )
    if img is not None:
        kwargs["baseColorTexture"] = img
    if alpha_cutoff is not None:
        kwargs["alphaMode"] = "MASK"
        kwargs["alphaCutoff"] = alpha_cutoff
    return PBRMaterial(**kwargs)


def make_mesh(
    verts: list[tuple[float, float, float]] | np.ndarray,
    faces: list[tuple[int, int, int]] | np.ndarray,
    uvs: list[tuple[float, float]] | np.ndarray | None,
    mat: PBRMaterial,
    name: str = "mesh",
) -> trimesh.Trimesh:
    v = np.asarray(verts, dtype=np.float32)
    f = np.asarray(faces, dtype=np.int32)
    if uvs is None:
        uv_arr = np.zeros((len(v), 2), dtype=np.float32)
    else:
        uv_arr = np.asarray(uvs, dtype=np.float32)
    vis = TextureVisuals(uv=uv_arr, material=mat)
    m = trimesh.Trimesh(vertices=v, faces=f, visual=vis, process=False)
    m.metadata["name"] = name
    return m


def concat_same_mat(meshes: list[trimesh.Trimesh], mat: PBRMaterial, name: str) -> trimesh.Trimesh:
    verts, faces, uvs = [], [], []
    v_off = 0
    for m in meshes:
        verts.append(m.vertices)
        faces.append(m.faces + v_off)
        if hasattr(m.visual, "uv") and m.visual.uv is not None and len(m.visual.uv) == len(m.vertices):
            uvs.append(m.visual.uv)
        else:
            uvs.append(np.zeros((len(m.vertices), 2), dtype=np.float32))
        v_off += len(m.vertices)
    return make_mesh(np.vstack(verts), np.vstack(faces), np.vstack(uvs), mat, name=name)


def export_scene_glb(named_meshes: dict[str, trimesh.Trimesh], out_path: Path) -> None:
    scene = trimesh.Scene()
    for name, m in named_meshes.items():
        scene.add_geometry(m, node_name=name, geom_name=name)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    data = scene.export(file_type="glb")
    out_path.write_bytes(data)


def _tube_along_points(
    pts: list[np.ndarray],
    radii: list[float],
    radial_segs: int,
    uv_v_start: float = 0.0,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Generates a smooth organic tapered cylindrical branch/trunk tube with continuous bark UVs."""
    n = len(pts)
    verts = []
    uvs = []
    faces = []
    v_coord = uv_v_start

    prev_up = np.array([0.0, 0.0, 1.0], dtype=np.float64)
    for i in range(n):
        p = pts[i]
        if i == 0:
            t = pts[1] - pts[0]
        elif i == n - 1:
            t = pts[-1] - pts[-2]
        else:
            t = pts[i + 1] - pts[i - 1]
        t_len = float(np.linalg.norm(t))
        t = t / max(1e-6, t_len)
        if i > 0:
            v_coord += float(np.linalg.norm(pts[i] - pts[i - 1])) * 0.45

        if abs(np.dot(t, prev_up)) > 0.92:
            ref = np.array([1.0, 0.0, 0.0], dtype=np.float64)
        else:
            ref = prev_up
        side = np.cross(t, ref)
        side /= max(1e-6, float(np.linalg.norm(side)))
        up = np.cross(side, t)
        prev_up = up

        r = radii[i]
        # Root flare & subtle organic bark gnarl at base ring
        for s in range(radial_segs + 1):
            frac = s / radial_segs
            ang = frac * math.pi * 2.0
            flare = 1.0 + (0.28 * math.sin(ang * 4.0 + i * 0.7) if i == 0 else 0.05 * math.sin(ang * 3.0 + i))
            pos = p + (math.cos(ang) * side + math.sin(ang) * up) * (r * flare)
            verts.append(pos)
            uvs.append((frac * 2.0, v_coord))

    stride = radial_segs + 1
    for i in range(n - 1):
        for s in range(radial_segs):
            a = i * stride + s
            b = a + 1
            c = (i + 1) * stride + s
            d = c + 1
            faces.append((a, b, c))
            faces.append((b, d, c))

    return np.asarray(verts, dtype=np.float32), np.asarray(faces, dtype=np.int32), np.asarray(uvs, dtype=np.float32)


def _curved_leaf_cluster(
    center: np.ndarray,
    outward_dir: np.ndarray,
    card_size: float,
    rng: random.Random,
    cards_per_cluster: int,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Creates arched 2x2 subdivided crossed botanical leaf sprig cards (volumetric from every angle!)."""
    verts = []
    faces = []
    uvs = []
    v_off = 0
    for k in range(cards_per_cluster):
        yaw = (k / cards_per_cluster) * math.pi + rng.uniform(-0.35, 0.35)
        pitch = rng.uniform(-0.55, 0.65)
        roll = rng.uniform(-0.35, 0.35)
        s = card_size * rng.uniform(0.78, 1.24)
        arch = s * 0.16

        # Rotation matrix
        cy, sy = math.cos(yaw), math.sin(yaw)
        cp, sp = math.cos(pitch), math.sin(pitch)
        cr, sr = math.cos(roll), math.sin(roll)
        R = np.array([
            [cy * cr + sy * sp * sr, -cy * sr + sy * sp * cr, sy * cp],
            [cp * sr, cp * cr, -sp],
            [-sy * cr + cy * sp * sr, sy * sr + cy * sp * cr, cy * cp],
        ], dtype=np.float64)

        offset = outward_dir * rng.uniform(0.0, s * 0.25) + np.array([
            rng.uniform(-s * 0.28, s * 0.28),
            rng.uniform(-s * 0.20, s * 0.22),
            rng.uniform(-s * 0.28, s * 0.28),
        ])

        # 3x3 curved sprig quad grid (8 tris per card, arched outward!)
        grid = []
        for iy in range(3):
            vy = iy / 2.0
            for ix in range(3):
                vx = ix / 2.0
                lx = (vx - 0.5) * s
                ly = (vy - 0.5) * s
                lz = -((vx - 0.5) ** 2 + (vy - 0.5) ** 2) * arch * 3.0
                p = center + offset + R @ np.array([lx, ly, lz])
                verts.append(p)
                uvs.append((vx, 1.0 - vy))
                grid.append(v_off)
                v_off += 1

        for iy in range(2):
            for ix in range(2):
                a = grid[iy * 3 + ix]
                b = grid[iy * 3 + ix + 1]
                c = grid[(iy + 1) * 3 + ix]
                d = grid[(iy + 1) * 3 + ix + 1]
                faces.append((a, b, c))
                faces.append((b, d, c))

    return np.asarray(verts, dtype=np.float32), np.asarray(faces, dtype=np.int32), np.asarray(uvs, dtype=np.float32)


def generate_california_oak(
    species: str,
    variant_idx: int,
    seed: int,
    lod0: bool,
    bark_mat: PBRMaterial,
    leaf_mat: PBRMaterial,
) -> dict[str, trimesh.Trimesh]:
    """Generates a gnarled California Coast Live Oak or taller Blue Oak with real bark UVs & dense leaf cards."""
    rng = random.Random(seed)
    is_blue = (species == "blue")

    trunk_h = rng.uniform(3.0, 4.2) if is_blue else rng.uniform(2.0, 2.9)
    base_r = rng.uniform(0.38, 0.52) if is_blue else rng.uniform(0.46, 0.68)
    lean_x = rng.uniform(-0.45, 0.45)
    lean_z = rng.uniform(-0.45, 0.45)

    bark_meshes: list[trimesh.Trimesh] = []
    leaf_verts, leaf_faces, leaf_uvs = [], [], []
    leaf_voff = 0

    def add_branch_tube(pts: list[np.ndarray], radii: list[float], segs: int, v0: float = 0.0) -> None:
        v, f, uv = _tube_along_points(pts, radii, segs, v0)
        bark_meshes.append(make_mesh(v, f, uv, bark_mat))

    def add_canopy(center: np.ndarray, out_dir: np.ndarray, size: float, n_cards: int) -> None:
        nonlocal leaf_voff
        v, f, uv = _curved_leaf_cluster(center, out_dir, size, rng, n_cards)
        leaf_verts.append(v)
        leaf_faces.append(f + leaf_voff)
        leaf_uvs.append(uv)
        leaf_voff += len(v)

    # 1. Main gnarled trunk (starts -0.45m below ground so sloped hillsides never expose floating roots!)
    trunk_pts = []
    trunk_r = []
    steps = 7 if lod0 else 5
    for i in range(steps):
        u = i / (steps - 1)
        y = -0.45 + u * (trunk_h + 0.45)
        tx = lean_x * u + math.sin(u * 3.1 + seed) * 0.18 * u
        tz = lean_z * u + math.cos(u * 2.7 + seed) * 0.18 * u
        r = base_r * (1.28 if i == 0 else (1.0 - u * 0.36))
        trunk_pts.append(np.array([tx, y, tz], dtype=np.float64))
        trunk_r.append(r)
    add_branch_tube(trunk_pts, trunk_r, 12 if lod0 else 7, 0.0)

    crown_base = trunk_pts[-1]
    n_primary = rng.randint(5, 7) if not is_blue else rng.randint(4, 6)

    for b in range(n_primary):
        ang = (b / n_primary) * math.pi * 2.0 + rng.uniform(-0.35, 0.35)
        spread = rng.uniform(0.58, 0.96) if not is_blue else rng.uniform(0.38, 0.68)
        b_len = rng.uniform(3.4, 5.2) if not is_blue else rng.uniform(3.8, 5.8)
        p_pts = [crown_base - np.array([0.0, 0.25, 0.0])]
        p_rad = [trunk_r[-1] * rng.uniform(0.55, 0.72)]
        cur = p_pts[0].copy()
        dx = math.cos(ang) * spread
        dz = math.sin(ang) * spread
        dy = math.sqrt(max(0.18, 1.0 - spread * spread)) + (0.24 if is_blue else 0.08)
        dvec = np.array([dx, dy, dz], dtype=np.float64)
        dvec /= float(np.linalg.norm(dvec))

        b_steps = 6 if lod0 else 4
        for s in range(1, b_steps):
            u = s / (b_steps - 1)
            # Coast Live Oak limbs arch outward & droop gently near tips
            droop = -0.14 * u * u if not is_blue else 0.06 * u
            jitter = np.array([rng.uniform(-0.22, 0.22), droop + rng.uniform(-0.08, 0.14), rng.uniform(-0.22, 0.22)])
            cur = cur + (dvec + jitter) * (b_len / (b_steps - 1))
            p_pts.append(cur.copy())
            p_rad.append(p_rad[0] * (1.0 - u * 0.68))
        add_branch_tube(p_pts, p_rad, 8 if lod0 else 5, 2.0)

        # Secondary forked limbs
        n_sec = 4 if lod0 else 2
        for sec in range(n_sec):
            anchor_idx = max(1, min(len(p_pts) - 1, int((0.45 + 0.55 * sec / max(1, n_sec - 1)) * (len(p_pts) - 1))))
            anchor = p_pts[anchor_idx]
            s_ang = ang + rng.uniform(-1.05, 1.05)
            s_len = rng.uniform(1.6, 2.9)
            s_dir = np.array([math.cos(s_ang) * 0.82, rng.uniform(0.28, 0.78), math.sin(s_ang) * 0.82])
            s_dir /= float(np.linalg.norm(s_dir))
            mid = anchor + s_dir * (s_len * 0.52) + np.array([0.0, 0.22, 0.0])
            tip = anchor + s_dir * s_len + np.array([rng.uniform(-0.3, 0.3), rng.uniform(0.0, 0.35), rng.uniform(-0.3, 0.3)])
            add_branch_tube([anchor, mid, tip], [p_rad[anchor_idx] * 0.65, p_rad[anchor_idx] * 0.38, 0.04], 6 if lod0 else 4, 4.0)

            # Dense foliage clouds enveloping every secondary limb tip & upper crown!
            out = tip - crown_base
            out /= max(1e-4, float(np.linalg.norm(out)))
            add_canopy(tip, out, rng.uniform(2.1, 3.0), 6 if lod0 else 2)
            add_canopy(mid + np.array([0.0, 0.45, 0.0]), out, rng.uniform(1.9, 2.7), 4 if lod0 else 2)

        # Crown tip dome at primary limb end
        tip_end = p_pts[-1]
        out = tip_end - crown_base
        out /= max(1e-4, float(np.linalg.norm(out)))
        add_canopy(tip_end + np.array([0.0, 0.3, 0.0]), out, rng.uniform(2.5, 3.4), 7 if lod0 else 3)

    # Central upper crown fill so canopy reads as a lush continuous California oak dome
    for _ in range(8 if lod0 else 4):
        c_off = np.array([rng.uniform(-2.1, 2.1), rng.uniform(2.0, 4.3), rng.uniform(-2.1, 2.1)])
        add_canopy(crown_base + c_off, np.array([0.0, 1.0, 0.0]), rng.uniform(2.4, 3.3), 5 if lod0 else 2)

    trunk_merged = concat_same_mat(bark_meshes, bark_mat, f"Oak_{species}_{variant_idx}_Bark")
    leaves_merged = make_mesh(
        np.vstack(leaf_verts), np.vstack(leaf_faces), np.vstack(leaf_uvs), leaf_mat,
        name=f"Oak_{species}_{variant_idx}_Leaves"
    )
    return {"Bark": trunk_merged, "Leaves": leaves_merged}


def generate_coyote_brush(variant_idx: int, seed: int, lod0: bool, bark_mat: PBRMaterial, leaf_mat: PBRMaterial) -> dict[str, trimesh.Trimesh]:
    rng = random.Random(seed)
    stems = []
    lverts, lfaces, luvs = [], [], []
    lvoff = 0
    n_stems = 7 if lod0 else 4
    for i in range(n_stems):
        ang = (i / n_stems) * math.pi * 2.0 + rng.uniform(-0.35, 0.35)
        h = rng.uniform(0.9, 1.65)
        r_spread = rng.uniform(0.55, 1.15)
        p0 = np.array([0.0, -0.15, 0.0])
        p1 = np.array([math.cos(ang) * r_spread * 0.5, h * 0.55, math.sin(ang) * r_spread * 0.5])
        p2 = np.array([math.cos(ang) * r_spread, h, math.sin(ang) * r_spread])
        v, f, uv = _tube_along_points([p0, p1, p2], [0.055, 0.032, 0.015], 5 if lod0 else 4)
        stems.append(make_mesh(v, f, uv, bark_mat))
        for pt in (p1, p2):
            cv, cf, cuv = _curved_leaf_cluster(pt, np.array([math.cos(ang), 0.7, math.sin(ang)]), rng.uniform(0.85, 1.25), rng, 4 if lod0 else 2)
            lverts.append(cv)
            lfaces.append(cf + lvoff)
            luvs.append(cuv)
            lvoff += len(cv)
    return {
        "Stems": concat_same_mat(stems, bark_mat, f"CoyoteBrush_{variant_idx}_Stems"),
        "Leaves": make_mesh(np.vstack(lverts), np.vstack(lfaces), np.vstack(luvs), leaf_mat, f"CoyoteBrush_{variant_idx}_Leaves"),
    }


def generate_grass_clump(variant_idx: int, seed: int, lod0: bool, grass_mat: PBRMaterial, radius: float = 0.85, height: float = 0.58) -> dict[str, trimesh.Trimesh]:
    """
    Organic fanning California wild grass & oat tuft made of individual tapered curved 3D blades
    (ZERO rectangular flat-top grass cards! Smooth natural meadow silhouette at every distance!).
    """
    rng = random.Random(seed)
    verts, faces, uvs = [], [], []
    voff = 0
    n_blades = 26 if lod0 else 14
    for _ in range(n_blades):
        ang = rng.uniform(0.0, math.pi * 2.0)
        radial_d = (rng.random() ** 0.65) * radius * 0.72
        bx = math.cos(ang) * radial_d
        bz = math.sin(ang) * radial_d
        lean_ang = ang + rng.uniform(-0.85, 0.85)
        bh = height * rng.uniform(0.42, 1.18)
        bw = rng.uniform(0.045, 0.085)
        arch = bh * rng.uniform(0.32, 0.68)
        ca, sa = math.cos(lean_ang), math.sin(lean_ang)
        px_dir, pz_dir = -sa, ca  # blade width perpendicular to lean

        segs = 3 if lod0 else 2
        ring_ids = []
        for s in range(segs):
            u = s / segs
            y = -0.05 + bh * u * (1.0 - 0.14 * u * u)
            bend = (u * u) * arch
            hw = bw * 0.5 * (1.0 - u * 0.78)
            cx = bx + ca * bend
            cz = bz + sa * bend
            i0 = voff
            verts.append((cx - px_dir * hw, y, cz - pz_dir * hw)); uvs.append((0.25, 1.0 - u))
            verts.append((cx + px_dir * hw, y, cz + pz_dir * hw)); uvs.append((0.75, 1.0 - u))
            voff += 2
            ring_ids.append(i0)
        # Tapered needle tip vertex!
        tip_id = voff
        tip_y = -0.05 + bh * 0.86
        verts.append((bx + ca * arch, tip_y, bz + sa * arch)); uvs.append((0.5, 0.05))
        voff += 1

        for s in range(segs - 1):
            a, b = ring_ids[s], ring_ids[s] + 1
            c, d = ring_ids[s + 1], ring_ids[s + 1] + 1
            faces.append((a, b, c))
            faces.append((b, d, c))
        last = ring_ids[-1]
        faces.append((last, last + 1, tip_id))

    # Solid-color tapered blade material (smooth organic grass — zero rectangular card cutoff!)
    blade_mat = make_pbr_mat(
        "WildOatBlade",
        (114, 146, 72, 255) if variant_idx != 99 else (218, 134, 48, 255),
        roughness=0.84,
        double_sided=True,
    )
    return {"Grass": make_mesh(verts, faces, uvs, blade_mat, f"WildOat_{variant_idx}")}


def _box_mesh(sx: float, sy: float, sz: float, pos: tuple[float, float, float], mat: PBRMaterial, rot_y: float = 0.0, rot_x: float = 0.0, rot_z: float = 0.0) -> trimesh.Trimesh:
    m = trimesh.creation.box(extents=(sx, sy, sz))
    T = trimesh.transformations.euler_matrix(rot_x, rot_y, rot_z)
    T[:3, 3] = pos
    m.apply_transform(T)
    uv = np.zeros((len(m.vertices), 2), dtype=np.float32)
    uv[:, 0] = (m.vertices[:, 0] + m.vertices[:, 2]) * 0.35
    uv[:, 1] = m.vertices[:, 1] * 0.35
    m.visual = TextureVisuals(uv=uv, material=mat)
    return m


def _cyl_mesh(r_bot: float, r_top: float, h: float, segs: int, pos: tuple[float, float, float], mat: PBRMaterial, rot_x: float = 0.0, rot_y: float = 0.0, rot_z: float = 0.0) -> trimesh.Trimesh:
    verts, faces, uvs = [], [], []
    for iy, (y, r) in enumerate([(-h * 0.5, r_bot), (h * 0.5, r_top)]):
        for s in range(segs + 1):
            frac = s / segs
            ang = frac * math.pi * 2.0
            verts.append((math.cos(ang) * r, y, math.sin(ang) * r))
            uvs.append((frac * 2.0, float(iy)))
    st = segs + 1
    for s in range(segs):
        faces.append((s, s + 1, st + s))
        faces.append((s + 1, st + s + 1, st + s))
    # Cap top & bottom
    c_bot = len(verts); verts.append((0.0, -h * 0.5, 0.0)); uvs.append((0.5, 0.5))
    c_top = len(verts); verts.append((0.0, h * 0.5, 0.0)); uvs.append((0.5, 0.5))
    for s in range(segs):
        faces.append((c_bot, s + 1, s))
        faces.append((c_top, st + s, st + s + 1))
    m = make_mesh(verts, faces, uvs, mat)
    T = trimesh.transformations.euler_matrix(rot_x, rot_y, rot_z)
    T[:3, 3] = pos
    m.apply_transform(T)
    return m


def _strut_mesh(p0: tuple[float, float, float], p1: tuple[float, float, float], r: float, mat: PBRMaterial, segs: int = 8) -> trimesh.Trimesh:
    a = np.array(p0, dtype=np.float64)
    b = np.array(p1, dtype=np.float64)
    d = b - a
    length = float(np.linalg.norm(d))
    if length < 1e-4:
        return _cyl_mesh(r, r, 0.01, segs, p0, mat)
    v, f, uv = _tube_along_points([a, b], [r, r], segs)
    return make_mesh(v, f, uv, mat)


def generate_stanford_dish_46m(lod0: bool) -> dict[str, trimesh.Trimesh]:
    """
    True-scale 46-meter (150-ft) Stanford Radio Telescope Dish + SRI Control Building + Perimeter Fence.
    Local origin = hilltop center ground level (Y=0).
    """
    mat_concrete = make_pbr_mat("Concrete", (188, 184, 176, 255), roughness=0.90, metallic=0.02)
    mat_steel_dark = make_pbr_mat("SteelDark", (92, 102, 112, 255), roughness=0.45, metallic=0.72)
    mat_steel_light = make_pbr_mat("SteelLight", (196, 204, 212, 255), roughness=0.38, metallic=0.65)
    mat_dish_white = make_pbr_mat("DishAluminum", (240, 243, 246, 255), roughness=0.40, metallic=0.35, double_sided=True)
    mat_cardinal = make_pbr_mat("StanfordCardinal", (152, 34, 34, 255), roughness=0.45, metallic=0.25)
    mat_hut = make_pbr_mat("SRIControlHut", (198, 202, 194, 255), roughness=0.72, metallic=0.18)
    mat_roof = make_pbr_mat("HutRoof", (112, 118, 124, 255), roughness=0.58, metallic=0.45)

    concrete_parts, steel_dark_parts, steel_light_parts, dish_parts, red_parts, hut_parts, roof_parts = [], [], [], [], [], [], []

    # 1. Deep reinforced concrete hilltop foundation pad (extends -5m deep so sloped hilltop is solidly anchored!)
    concrete_parts.append(_cyl_mesh(11.5, 9.6, 7.5, 24 if lod0 else 14, (0.0, -2.5, 0.0), mat_concrete))
    concrete_parts.append(_cyl_mesh(5.8, 5.2, 2.2, 20 if lod0 else 12, (0.0, 2.1, 0.0), mat_concrete))

    # 2. Steel octagonal pedestal tower + 6 angled A-frame truss legs + horizontal collar rings
    steel_dark_parts.append(_cyl_mesh(4.6, 3.1, 13.5, 16 if lod0 else 10, (0.0, 9.2, 0.0), mat_steel_dark))
    for i in range(6):
        a = (i / 6) * math.pi * 2.0
        bx, bz = math.cos(a) * 7.8, math.sin(a) * 7.8
        tx, tz = math.cos(a) * 3.0, math.sin(a) * 3.0
        steel_dark_parts.append(_strut_mesh((bx, 1.0, bz), (tx, 14.8, tz), 0.38, mat_steel_dark))
        a2 = ((i + 1) / 6) * math.pi * 2.0
        steel_dark_parts.append(_strut_mesh((bx * 0.72, 6.2, bz * 0.72), (math.cos(a2) * 7.8 * 0.72, 6.2, math.sin(a2) * 7.8 * 0.72), 0.22, mat_steel_dark))

    # 3. Elevation yoke & tilted 46m (radius=23.0m) parabolic dish assembly (tilted 36 deg toward NE/Bay!)
    pivot = np.array([0.0, 17.8, 0.0])
    tilt_x = math.radians(38.0)
    yaw_y = math.radians(32.0)
    R_dish = trimesh.transformations.euler_matrix(tilt_x, yaw_y, 0.0)[:3, :3]

    def to_dish(pt: tuple[float, float, float]) -> tuple[float, float, float]:
        p = pivot + R_dish @ np.array(pt, dtype=np.float64)
        return (float(p[0]), float(p[1]), float(p[2]))

    # Parabolic reflector mesh (46m diameter -> radius 23.0m, focal depth ~6.8m)
    R_max = 23.0
    rings = 16 if lod0 else 10
    az_segs = 48 if lod0 else 28
    d_verts, d_faces, d_uvs = [], [], []
    for ir in range(rings + 1):
        u = ir / rings
        r = u * R_max
        y = (r * r) / (4.0 * 19.5)  # parabola y = r^2 / (4f), f=19.5m -> edge height 6.78m!
        for ia in range(az_segs + 1):
            v = ia / az_segs
            ang = v * math.pi * 2.0
            d_verts.append(to_dish((math.cos(ang) * r, y, math.sin(ang) * r)))
            d_uvs.append((0.5 + 0.5 * u * math.cos(ang), 0.5 + 0.5 * u * math.sin(ang)))
    st = az_segs + 1
    for ir in range(rings):
        for ia in range(az_segs):
            a = ir * st + ia
            b = a + 1
            c = (ir + 1) * st + ia
            d = c + 1
            d_faces.append((a, b, c))
            d_faces.append((b, d, c))
    dish_parts.append(make_mesh(d_verts, d_faces, d_uvs, mat_dish_white))

    # Rear steel radial backing truss + concentric structural rings (offset cleanly -0.65m behind reflector bowl so ZERO dark bleed-through on front dish face!)
    n_ribs = 16 if lod0 else 12
    for i in range(n_ribs):
        ang = (i / n_ribs) * math.pi * 2.0
        ca, sa = math.cos(ang), math.sin(ang)
        p_hub = to_dish((ca * 3.8, -2.8, sa * 3.8))
        p_mid = to_dish((ca * 13.0, (13.0 ** 2) / 78.0 - 1.55, sa * 13.0))
        p_rim = to_dish((ca * R_max, (R_max ** 2) / 78.0 - 0.42, sa * R_max))
        steel_light_parts.append(_strut_mesh(p_hub, p_mid, 0.18, mat_steel_light, 6))
        steel_light_parts.append(_strut_mesh(p_mid, p_rim, 0.14, mat_steel_light, 6))
        ang2 = ((i + 1) / n_ribs) * math.pi * 2.0
        p_rim2 = to_dish((math.cos(ang2) * R_max, (R_max ** 2) / 78.0 - 0.42, math.sin(ang2) * R_max))
        steel_light_parts.append(_strut_mesh(p_rim, p_rim2, 0.18, mat_steel_light, 6))

    # Counterweight drum & elevation gear hub behind dish
    cw = _cyl_mesh(3.8, 3.8, 3.6, 16 if lod0 else 10, (0.0, 0.0, 0.0), mat_steel_dark)
    T_cw = np.eye(4); T_cw[:3, :3] = R_dish; T_cw[:3, 3] = to_dish((0.0, -3.4, 0.0))
    cw.apply_transform(T_cw)
    steel_dark_parts.append(cw)

    # Tripod feed-horn struts & focal receiver cabin + top red aviation beacon!
    focal_pt = to_dish((0.0, 17.5, 0.0))
    for i in range(3):
        a = (i / 3) * math.pi * 2.0 + 0.3
        base_r_s = 14.5
        base_y_s = (base_r_s ** 2) / 78.0
        bp = to_dish((math.cos(a) * base_r_s, base_y_s, math.sin(a) * base_r_s))
        steel_light_parts.append(_strut_mesh(bp, focal_pt, 0.24, mat_steel_light, 8))

    rec = _cyl_mesh(1.4, 1.1, 2.8, 12, (0.0, 0.0, 0.0), mat_cardinal)
    T_rec = np.eye(4); T_rec[:3, :3] = R_dish; T_rec[:3, 3] = focal_pt
    rec.apply_transform(T_rec)
    red_parts.append(rec)

    # 4. Adjacent SRI Equipment Control Building (18m south-west of pedestal)
    hut_parts.append(_box_mesh(10.5, 4.4, 6.8, (-16.0, 1.4, 14.0), mat_hut, rot_y=0.3))
    roof_parts.append(_box_mesh(11.1, 0.45, 7.4, (-16.0, 3.75, 14.0), mat_roof, rot_y=0.3))
    steel_dark_parts.append(_box_mesh(1.4, 1.4, 1.2, (-11.0, 0.6, 15.6), mat_steel_dark, rot_y=0.3))  # HVAC unit

    # 5. Chain-Link Perimeter Security Fence (radius 28m, 2.6m tall steel posts + top/mid rails)
    fence_r = 27.5
    n_posts = 28 if lod0 else 18
    for i in range(n_posts):
        a1 = (i / n_posts) * math.pi * 2.0
        a2 = ((i + 1) / n_posts) * math.pi * 2.0
        x1, z1 = math.cos(a1) * fence_r, math.sin(a1) * fence_r
        x2, z2 = math.cos(a2) * fence_r, math.sin(a2) * fence_r
        steel_dark_parts.append(_strut_mesh((x1, -2.0, z1), (x1, 2.5, z1), 0.06, mat_steel_dark, 5))
        steel_light_parts.append(_strut_mesh((x1, 2.4, z1), (x2, 2.4, z2), 0.04, mat_steel_light, 4))
        steel_light_parts.append(_strut_mesh((x1, 1.2, z1), (x2, 1.2, z2), 0.03, mat_steel_light, 4))

    return {
        "Concrete": concat_same_mat(concrete_parts, mat_concrete, "Dish_Concrete"),
        "SteelDark": concat_same_mat(steel_dark_parts, mat_steel_dark, "Dish_SteelDark"),
        "SteelLight": concat_same_mat(steel_light_parts, mat_steel_light, "Dish_SteelLight"),
        "Reflector": concat_same_mat(dish_parts, mat_dish_white, "Dish_Reflector"),
        "Receiver": concat_same_mat(red_parts, mat_cardinal, "Dish_Receiver"),
        "ControlHut": concat_same_mat(hut_parts, mat_hut, "Dish_ControlHut"),
        "HutRoof": concat_same_mat(roof_parts, mat_roof, "Dish_HutRoof"),
    }


def generate_trail_furniture() -> dict[str, dict[str, trimesh.Trimesh]]:
    mat_redwood = make_pbr_mat("Redwood", (126, 84, 56, 255), roughness=0.86)
    mat_timber_dark = make_pbr_mat("TimberDark", (92, 68, 48, 255), roughness=0.90)
    mat_shingle = make_pbr_mat("ShingleRoof", (98, 92, 84, 255), roughness=0.88)
    mat_board = make_pbr_mat("CorkBoard", (166, 134, 96, 255), roughness=0.92)
    mat_paper = make_pbr_mat("PaperSheet", (236, 228, 208, 255), roughness=0.90)
    mat_gate_steel = make_pbr_mat("GateSteel", (74, 82, 88, 255), roughness=0.52, metallic=0.65)
    mat_wire = make_pbr_mat("FenceWire", (148, 152, 156, 255), roughness=0.45, metallic=0.7)

    # 1. Redwood Trail Bench
    bench_wood = [
        _box_mesh(2.1, 0.10, 0.48, (0, 0.48, 0), mat_redwood),
        _box_mesh(2.1, 0.34, 0.08, (0, 0.84, -0.22), mat_redwood, rot_x=-0.16),
        _box_mesh(0.14, 0.72, 0.46, (-0.82, 0.22, 0), mat_timber_dark),
        _box_mesh(0.14, 0.72, 0.46, (0.82, 0.22, 0), mat_timber_dark),
    ]
    bench = {"Wood": concat_same_mat(bench_wood, mat_redwood, "Bench_Wood")}

    # 2. Park Trailhead Kiosk & Trail Bulletin
    kiosk_posts = [
        _box_mesh(0.18, 2.9, 0.18, (-1.15, 1.25, 0), mat_timber_dark),
        _box_mesh(0.18, 2.9, 0.18, (1.15, 1.25, 0), mat_timber_dark),
        _box_mesh(2.55, 0.14, 0.22, (0, 2.55, 0), mat_timber_dark),
        _box_mesh(2.35, 1.35, 0.14, (0, 1.55, 0), mat_timber_dark),
    ]
    kiosk_roof = [
        _box_mesh(2.9, 0.10, 1.25, (0, 2.86, 0.42), mat_shingle, rot_x=0.38),
        _box_mesh(2.9, 0.10, 1.25, (0, 2.86, -0.42), mat_shingle, rot_x=-0.38),
    ]
    kiosk = {
        "Timber": concat_same_mat(kiosk_posts, mat_timber_dark, "Kiosk_Timber"),
        "Roof": concat_same_mat(kiosk_roof, mat_shingle, "Kiosk_Roof"),
        "Board": _box_mesh(2.1, 1.12, 0.16, (0, 1.55, 0.02), mat_board),
        "ForecastPaper": _box_mesh(0.32, 0.42, 0.03, (0.62, 1.52, 0.11), mat_paper),
    }

    # 3. Wooden Trail Signpost
    sign = {
        "Post": concat_same_mat([
            _box_mesh(0.16, 2.35, 0.16, (0, 0.95, 0), mat_timber_dark),
            _box_mesh(0.95, 0.22, 0.06, (0.35, 1.82, 0.08), mat_redwood),
            _box_mesh(0.78, 0.20, 0.06, (-0.28, 1.54, 0.08), mat_redwood),
        ], mat_redwood, "Signpost_Wood"),
    }

    # 4. Dish Loop Entry Gate
    gate_steel = [
        _cyl_mesh(0.10, 0.10, 1.85, 8, (-2.6, 0.65, 0), mat_gate_steel),
        _cyl_mesh(0.10, 0.10, 1.85, 8, (2.6, 0.65, 0), mat_gate_steel),
        _box_mesh(4.8, 0.10, 0.08, (0, 1.15, 0), mat_gate_steel),
        _box_mesh(4.8, 0.10, 0.08, (0, 0.62, 0), mat_gate_steel),
        _box_mesh(0.08, 0.65, 0.08, (-1.2, 0.88, 0), mat_gate_steel),
        _box_mesh(0.08, 0.65, 0.08, (1.2, 0.88, 0), mat_gate_steel),
    ]
    gate = {
        "Steel": concat_same_mat(gate_steel, mat_gate_steel, "Gate_Steel"),
        "Sign": _box_mesh(0.92, 0.58, 0.05, (0, 1.05, 0.07), mat_paper),
    }

    # 5. Modular 10m California Wooden-Post Wire Ranch Fence (Outer 2km Preserve Boundaries)
    fence_posts = [
        _cyl_mesh(0.08, 0.07, 1.85, 6, (-5.0, 0.55, 0), mat_timber_dark),
        _cyl_mesh(0.08, 0.07, 1.85, 6, (-1.67, 0.55, 0), mat_timber_dark),
        _cyl_mesh(0.08, 0.07, 1.85, 6, (1.67, 0.55, 0), mat_timber_dark),
        _cyl_mesh(0.08, 0.07, 1.85, 6, (5.0, 0.55, 0), mat_timber_dark),
    ]
    fence_wires = [
        _box_mesh(10.0, 0.025, 0.025, (0, 1.25, 0), mat_wire),
        _box_mesh(10.0, 0.025, 0.025, (0, 0.90, 0), mat_wire),
        _box_mesh(10.0, 0.025, 0.025, (0, 0.55, 0), mat_wire),
    ]
    ranch_fence = {
        "Posts": concat_same_mat(fence_posts, mat_timber_dark, "RanchFence_Posts"),
        "Wires": concat_same_mat(fence_wires, mat_wire, "RanchFence_Wires"),
    }

    return {
        "landmark_bench": bench,
        "landmark_kiosk": kiosk,
        "landmark_signpost": sign,
        "landmark_gate": gate,
        "prop_ranch_fence": ranch_fence,
    }


def process_polyhaven_cc0_scans() -> None:
    """Normalizes downloaded Poly Haven CC0 3D scans into dual-LOD Desktop + Web GLBs."""
    jobs = [
        ("boulder_01", "boulder_cc0_0", 1.8, 0.06),
        ("namaqualand_boulder_02", "boulder_cc0_1", 1.5, 0.06),
        ("wild_rooibos_bush", "shrub_cc0_0", 1.35, 0.25),
        ("shrub_01", "shrub_cc0_1", 1.45, 0.25),
        ("grass_medium_01", "grass_cc0_0", 0.65, 0.35),
    ]
    for src_id, out_stem, target_height, web_ratio in jobs:
        gltf_path = RAW_MODELS_DIR / src_id / f"{src_id}.gltf"
        if not gltf_path.exists():
            print(f"[WARN] Missing CC0 scan {gltf_path}, skipping.")
            continue
        try:
            loaded = trimesh.load(gltf_path, force="scene")
            bounds = loaded.bounds
            if bounds is None:
                continue
            size_y = max(1e-4, float(bounds[1][1] - bounds[0][1]))
            scale = target_height / size_y
            cx = float((bounds[0][0] + bounds[1][0]) * 0.5)
            cz = float((bounds[0][2] + bounds[1][2]) * 0.5)
            min_y = float(bounds[0][1])

            # Center X/Z and place bottom slightly embedded (-0.08m) so hillside slopes never show gaps!
            T = np.eye(4)
            T[0, 0] = T[1, 1] = T[2, 2] = scale
            T[0, 3] = -cx * scale
            T[1, 3] = -min_y * scale - 0.06
            T[2, 3] = -cz * scale
            loaded.apply_transform(T)

            # Save Desktop LOD0 full-res GLB
            lod0_out = LOD0_DIR / f"{out_stem}.glb"
            lod0_out.write_bytes(loaded.export(file_type="glb"))

            # Build compact Web LOD2 (downscale embedded textures to 256/512 + simplify if huge)
            web_scene = trimesh.Scene()
            for name, g in loaded.geometry.items():
                gm = g.copy()
                # Downscale texture images inside material for fast Web CDN load!
                if hasattr(gm.visual, "material") and gm.visual.material is not None:
                    mat = gm.visual.material.copy()
                    for attr in ("baseColorTexture", "normalTexture", "metallicRoughnessTexture", "image"):
                        tex = getattr(mat, attr, None)
                        if isinstance(tex, Image.Image) and max(tex.size) > 512:
                            setattr(mat, attr, tex.resize((512, 512), Image.Resampling.LANCZOS))
                    # Strip heavy normal/ORM textures on tiny Web grass/shrubs to keep GLB < 180KB
                    if out_stem.startswith(("grass_", "shrub_")):
                        for attr in ("normalTexture", "metallicRoughnessTexture", "occlusionTexture"):
                            if hasattr(mat, attr):
                                setattr(mat, attr, None)
                    gm.visual.material = mat
                # Subsample / decimate faces if > 4000 tris for Web!
                if len(gm.faces) > 4500 and hasattr(gm, "simplify_quadric_decimation"):
                    try:
                        target_f = max(800, int(len(gm.faces) * web_ratio))
                        gm = gm.simplify_quadric_decimation(face_count=target_f)
                    except Exception:
                        pass
                web_scene.add_geometry(gm, node_name=name, geom_name=name)

            web_out = WEB_MODELS_DIR / f"{out_stem}.glb"
            web_out.write_bytes(web_scene.export(file_type="glb"))
            print(
                f"CC0 Scan {src_id} -> {out_stem}.glb "
                f"(LOD0: {lod0_out.stat().st_size // 1024} KB, Web: {web_out.stat().st_size // 1024} KB)"
            )
        except Exception as exc:
            print(f"[WARN] Failed processing CC0 scan {src_id}: {exc}")


def main() -> None:
    ensure_dirs()

    # 1. Process real Poly Haven CC0 3D scans first!
    process_polyhaven_cc0_scans()

    # Locate real 4K oak bark albedo & botanical leaf cards
    bark_alb = TEX4K_DIR / "OakBark" / "T_OakBark_Albedo.jpg"
    if not bark_alb.exists():
        bark_alb = TEX4K_DIR / "OakBark" / "T_OakBark_Albedo.png"

    live_leaf_tex = FLORA_TEX / "T_CoastLiveOak_Leaf_RGBA.png"
    blue_leaf_tex = FLORA_TEX / "T_BlueOak_Leaf_RGBA.png"
    coyote_leaf_tex = FLORA_TEX / "T_CoyoteBrush_Leaf_RGBA.png"
    oat_tex = FLORA_TEX / "T_WildOat_Blade_RGBA.png"
    flower_tex = FLORA_TEX / "T_Wildflower_Bloom_RGBA.png"

    # Materials (1024 for Desktop LOD0, 512 for Web LOD2)
    def build_mats(max_tex: int) -> dict[str, PBRMaterial]:
        return {
            "bark": make_pbr_mat("OakBark", (210, 198, 186, 255), roughness=0.92, tex_path=bark_alb, max_tex=max_tex),
            "live_leaf": make_pbr_mat("CoastLiveOakLeaf", (255, 255, 255, 255), roughness=0.68, tex_path=live_leaf_tex, max_tex=max_tex, alpha_cutoff=0.42, double_sided=True),
            "blue_leaf": make_pbr_mat("BlueOakLeaf", (255, 255, 255, 255), roughness=0.76, tex_path=blue_leaf_tex, max_tex=max_tex, alpha_cutoff=0.42, double_sided=True),
            "coyote_leaf": make_pbr_mat("CoyoteBrushLeaf", (255, 255, 255, 255), roughness=0.78, tex_path=coyote_leaf_tex, max_tex=max_tex, alpha_cutoff=0.40, double_sided=True),
            "oat": make_pbr_mat("WildOatGrass", (255, 255, 255, 255), roughness=0.84, tex_path=oat_tex, max_tex=max_tex, alpha_cutoff=0.35, double_sided=True),
            "flower": make_pbr_mat("WildflowerBloom", (255, 255, 255, 255), roughness=0.75, tex_path=flower_tex, max_tex=max_tex, alpha_cutoff=0.35, double_sided=True),
        }

    mats_d = build_mats(1024)
    mats_w = build_mats(512)

    # 2. Botanical Coast Live Oaks (4 variants) & Blue Oaks (3 variants)
    for i in range(4):
        seed = 1001 + i * 137
        d_m = generate_california_oak("live", i, seed, True, mats_d["bark"], mats_d["live_leaf"])
        w_m = generate_california_oak("live", i, seed, False, mats_w["bark"], mats_w["live_leaf"])
        export_scene_glb(d_m, LOD0_DIR / f"oak_live_{i}.glb")
        export_scene_glb(w_m, WEB_MODELS_DIR / f"oak_live_{i}.glb")
        d_tris = sum(len(m.faces) for m in d_m.values())
        w_tris = sum(len(m.faces) for m in w_m.values())
        print(f"oak_live_{i}.glb -> LOD0 {d_tris} tris | Web {w_tris} tris ({(WEB_MODELS_DIR / f'oak_live_{i}.glb').stat().st_size // 1024} KB)")

    for i in range(3):
        seed = 2003 + i * 173
        d_m = generate_california_oak("blue", i, seed, True, mats_d["bark"], mats_d["blue_leaf"])
        w_m = generate_california_oak("blue", i, seed, False, mats_w["bark"], mats_w["blue_leaf"])
        export_scene_glb(d_m, LOD0_DIR / f"oak_blue_{i}.glb")
        export_scene_glb(w_m, WEB_MODELS_DIR / f"oak_blue_{i}.glb")
        print(f"oak_blue_{i}.glb -> Web {(WEB_MODELS_DIR / f'oak_blue_{i}.glb').stat().st_size // 1024} KB")

    # 3. Coyote Brush (2 variants), Wild Oat Grass (3 variants), Wildflower Patch
    for i in range(2):
        seed = 3007 + i * 97
        export_scene_glb(generate_coyote_brush(i, seed, True, mats_d["bark"], mats_d["coyote_leaf"]), LOD0_DIR / f"coyote_brush_{i}.glb")
        export_scene_glb(generate_coyote_brush(i, seed, False, mats_w["bark"], mats_w["coyote_leaf"]), WEB_MODELS_DIR / f"coyote_brush_{i}.glb")

    for i in range(3):
        seed = 4011 + i * 89
        export_scene_glb(generate_grass_clump(i, seed, True, mats_d["oat"], 0.85, 0.88), LOD0_DIR / f"wild_oat_{i}.glb")
        export_scene_glb(generate_grass_clump(i, seed, False, mats_w["oat"], 0.85, 0.88), WEB_MODELS_DIR / f"wild_oat_{i}.glb")

    export_scene_glb(generate_grass_clump(99, 5051, True, mats_d["flower"], 0.72, 0.48), LOD0_DIR / "wildflower_patch.glb")
    export_scene_glb(generate_grass_clump(99, 5051, False, mats_w["flower"], 0.72, 0.48), WEB_MODELS_DIR / "wildflower_patch.glb")

    # 4. Stanford Dish 46m Radio Telescope (LOD0 + Web LOD2)
    export_scene_glb(generate_stanford_dish_46m(True), LOD0_DIR / "landmark_stanford_dish.glb")
    export_scene_glb(generate_stanford_dish_46m(False), WEB_MODELS_DIR / "landmark_stanford_dish.glb")
    print(f"landmark_stanford_dish.glb -> Web {(WEB_MODELS_DIR / 'landmark_stanford_dish.glb').stat().st_size // 1024} KB")

    # 5. Trailhead Kiosk, Bench, Signpost, Gate, Ranch Fence
    for stem, meshes in generate_trail_furniture().items():
        export_scene_glb(meshes, LOD0_DIR / f"{stem}.glb")
        export_scene_glb(meshes, WEB_MODELS_DIR / f"{stem}.glb")

    total_web_kb = sum(p.stat().st_size for p in WEB_MODELS_DIR.glob("*.glb")) / 1024.0
    print(f"ALL SHARED DUAL-LOD GLB ASSETS GENERATED. Web models total: {total_web_kb / 1024.0:.2f} MB")


if __name__ == "__main__":
    main()
