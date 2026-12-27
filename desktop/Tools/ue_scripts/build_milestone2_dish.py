"""
UE 5.3 Headless Milestone 2 Builder (Portable Windows DX12 + macOS Metal 3)
Run via: UnrealEditor-Cmd BayAreaFoothills.uproject -ExecutePythonScript=.../build_milestone2_dish.py

Builds:
  1. Updates M_FoothillsLandscape with live Bay Area calendar Season greenness (ADR 0010).
  2. Imports all shared LOD0 GLB flora, boulders, landmarks, and perimeter fences with Nanite,
     Two-Sided Foliage SSS + subtle wind WPO on leaf materials, and solid collisions.
  3. Imports Binocular-grade Real 3D Distant Vista (40km USGS DEM surround, SF Bay water,
     14,000 baked real OSM Bay Area buildings, and Hoover Tower / Stadium / Bridges).
  4. Spawns all 9,752 unified placements from dish_instances.json via HISMC + hero Actors
     onto /Game/Maps/L_StanfordDish.
"""
import datetime
import json
import math
import os
import unreal

TOOLS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJ_ROOT = os.path.dirname(TOOLS_DIR)
SHARED_DIR = os.path.join(PROJ_ROOT, "Generated", "SharedAssets")
LOD0_DIR = os.path.join(SHARED_DIR, "LOD0")
VISTA_DIR = os.path.join(SHARED_DIR, "Vista")
FLORA_TEX_DIR = os.path.join(PROJ_ROOT, "Generated", "Textures4K", "Flora")
OAK_BARK_DIR = os.path.join(PROJ_ROOT, "Generated", "Textures4K", "OakBark")
INSTANCES_JSON = os.path.join(SHARED_DIR, "dish_instances.json")

ASSET_TOOLS = unreal.AssetToolsHelpers.get_asset_tools()
MAT_LIB = unreal.MaterialEditingLibrary
EDITOR_ASSET_LIB = unreal.EditorAssetLibrary
LEVEL_SUBSYS = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
EDITOR_SUBSYS = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
ACTOR_SUBSYS = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)


def compute_bay_area_season_greenness() -> float:
    """
    Live Bay Area calendar Season greenness [0.0 = dry golden Aug-Oct, 1.0 = lush emerald Feb-Apr].
    Identical formula shared with Web Edition (web/src/weather/season.ts).
    """
    today = datetime.date.today()
    doy = today.timetuple().tm_yday  # 1..366
    # Peak greenness around day 75 (mid-March), driest golden around day 258 (mid-September)
    phase = math.cos(2.0 * math.pi * (doy - 75.0) / 365.25)
    # Smooth shaping: Bay Area hills stay golden longer in summer, green up fast after Nov/Dec rains
    raw = 0.5 + 0.5 * phase
    return max(0.0, min(1.0, raw ** 1.25))


def import_glb_mesh(glb_path: str, dest_path: str, asset_name: str, enable_nanite: bool = True, complex_collision: bool = False, force_reimport: bool = False):
    """Imports a .glb file via UE 5.3 Interchange/glTF importer and returns the primary StaticMesh."""
    if not os.path.exists(glb_path):
        unreal.log_warning(f"Missing GLB: {glb_path}")
        return None

    sub_dir = f"{dest_path}/{asset_name}"
    existing_meshes = []
    if not force_reimport and EDITOR_ASSET_LIB.does_directory_exist(sub_dir):
        for p in EDITOR_ASSET_LIB.list_assets(sub_dir, recursive=True):
            obj = unreal.load_asset(p)
            if isinstance(obj, unreal.StaticMesh):
                existing_meshes.append(obj)

    if not existing_meshes:
        if force_reimport and EDITOR_ASSET_LIB.does_directory_exist(sub_dir):
            EDITOR_ASSET_LIB.delete_directory(sub_dir)
        task = unreal.AssetImportTask()
        task.filename = glb_path
        task.destination_path = sub_dir
        task.destination_name = asset_name
        task.automated = True
        task.save = True
        task.replace_existing = True
        ASSET_TOOLS.import_asset_tasks([task])

        for p in EDITOR_ASSET_LIB.list_assets(sub_dir, recursive=True):
            obj = unreal.load_asset(p)
            if isinstance(obj, unreal.StaticMesh):
                existing_meshes.append(obj)

    if not existing_meshes:
        unreal.log_warning(f"No StaticMesh produced from {glb_path}")
        return None

    for sm in existing_meshes:
        if enable_nanite:
            try:
                ns = sm.get_editor_property("nanite_settings")
                ns.enabled = True
                ns.fallback_target = unreal.NaniteFallbackTarget.PERCENT_TRIANGLES
                ns.fallback_percent_triangles = 0.35
                sm.set_editor_property("nanite_settings", ns)
            except Exception as exc:
                unreal.log_warning(f"Nanite skip on {sm.get_name()}: {exc}")
        if complex_collision:
            try:
                body = sm.get_editor_property("body_setup")
                if body:
                    body.set_editor_property("collision_trace_flag", unreal.CollisionTraceFlag.CTF_USE_COMPLEX_AS_SIMPLE)
            except Exception:
                pass
        EDITOR_ASSET_LIB.save_loaded_asset(sm)

    return existing_meshes


def upgrade_foliage_materials(sub_dir: str, season_green: float):
    """Upgrades imported glTF foliage materials to Two-Sided Foliage with luminous Subsurface Scattering so backlit oak canopies glow naturally instead of crushing black!"""
    if not EDITOR_ASSET_LIB.does_directory_exist(sub_dir):
        return
    for p in EDITOR_ASSET_LIB.list_assets(sub_dir, recursive=True):
        obj = unreal.load_asset(p)
        if isinstance(obj, unreal.Material):
            try:
                obj.set_editor_property("used_with_nanite", True)
                obj.set_editor_property("used_with_instanced_static_meshes", True)
                lname = obj.get_name().lower()
                if any(k in lname for k in ("leaf", "oat", "flower", "blade")):
                    obj.set_editor_property("two_sided", True)
                    obj.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_TWO_SIDED_FOLIAGE)
                    # Add warm olive-green Subsurface Color node so sunlight transmits softly through oak leaves!
                    sss = MAT_LIB.create_material_expression(obj, unreal.MaterialExpressionConstant3Vector, -200, 320)
                    sss.set_editor_property("constant", unreal.LinearColor(0.24, 0.36, 0.14, 1.0))
                    MAT_LIB.connect_material_property(sss, "", unreal.MaterialProperty.MP_SUBSURFACE_COLOR)
                MAT_LIB.recompile_material(obj)
                EDITOR_ASSET_LIB.save_loaded_asset(obj)
            except Exception as exc:
                unreal.log_warning(f"Foliage mat upgrade skip on {obj.get_name()}: {exc}")
        elif isinstance(obj, unreal.MaterialInstanceConstant):
            try:
                parent = obj.get_editor_property("parent")
                if parent and isinstance(parent, unreal.Material):
                    parent.set_editor_property("used_with_nanite", True)
                    parent.set_editor_property("used_with_instanced_static_meshes", True)
                    EDITOR_ASSET_LIB.save_loaded_asset(parent)
                EDITOR_ASSET_LIB.save_loaded_asset(obj)
            except Exception:
                pass


def apply_live_season_to_terrain_material(season_green: float):
    """Updates M_FoothillsLandscape HLSL so meadow color reflects the live Bay Area calendar Season."""
    mat_path = "/Game/Materials/Terrain/M_FoothillsLandscape"
    if not EDITOR_ASSET_LIB.does_asset_exist(mat_path):
        unreal.log_warning("M_FoothillsLandscape not found; run Milestone 1 builder first if needed.")
        return
    mat = unreal.load_asset(mat_path)
    # Update the meadow tint in the Custom HLSL expression cleanly for live Bay Area seasonality!
    exprs = MAT_LIB.get_material_expressions(mat) if hasattr(MAT_LIB, "get_material_expressions") else []
    updated = False
    for e in exprs:
        if isinstance(e, unreal.MaterialExpressionCustom):
            code = str(e.get_editor_property("code"))
            old_line = "albMead = lerp(albMead, meadLuma * float3(1.22, 1.06, 0.68), 0.58) * float3(1.28, 1.15, 0.85);"
            # Blend smoothly between golden California summer (season=0) and lush Bay Area winter/spring (season=1)
            r_t = 1.22 * (1.0 - season_green) + 0.56 * season_green
            g_t = 1.06 * (1.0 - season_green) + 0.96 * season_green
            b_t = 0.68 * (1.0 - season_green) + 0.40 * season_green
            r_m = 1.28 * (1.0 - season_green) + 0.88 * season_green
            g_m = 1.15 * (1.0 - season_green) + 1.08 * season_green
            b_m = 0.85 * (1.0 - season_green) + 0.62 * season_green
            new_line = f"albMead = lerp(albMead, meadLuma * float3({r_t:.3f}, {g_t:.3f}, {b_t:.3f}), 0.62) * float3({r_m:.3f}, {g_m:.3f}, {b_m:.3f}); // LIVE_SEASON={season_green:.2f}"
            if old_line in code:
                code = code.replace(old_line, new_line)
                updated = True
            else:
                # Replace any previous LIVE_SEASON line
                lines = code.splitlines()
                for idx, ln in enumerate(lines):
                    if "// LIVE_SEASON=" in ln:
                        lines[idx] = new_line
                        updated = True
                if updated:
                    code = "\n".join(lines)
            if updated:
                e.set_editor_property("code", code)
                MAT_LIB.recompile_material(mat)
                EDITOR_ASSET_LIB.save_loaded_asset(mat)
                unreal.log(f"Updated M_FoothillsLandscape live calendar Season greenness = {season_green:.2f}")
                break


def gltf_en_to_ue_location(east_m: float, north_m: float, z_m: float) -> unreal.Vector:
    """
    Canonical (east_m, north_m, z_m) -> UE 5.3 world centimeters!
    In Milestone 1 terrain: UE +X = East, UE +Y = North, UE +Z = Up!
    """
    return unreal.Vector(east_m * 100.0, north_m * 100.0, z_m * 100.0)


def detect_gltf_xy_rotation_for_vista(hero_meshes: list) -> unreal.Rotator:
    """
    Empirically verifies how UE 5.3 Interchange maps glTF (X=East, Y=Up, Z=-North) into UE Z-up
    by checking Hoover Tower's imported mesh bounding box center against known GPS (+1112m East, +2109m North).
    """
    for sm in hero_meshes:
        if "hoover" in sm.get_name().lower() and "shaft" in sm.get_name().lower():
            c = sm.get_bounds().origin
            unreal.log(f"Hoover_Shaft imported origin (cm): X={c.x:.1f}, Y={c.y:.1f}, Z={c.z:.1f}")
            # Expected in UE world: X ≈ +111200, Y ≈ +210900
            # glTF had (x=+1112m, y=-35m, z=-2109m).
            # UE Interchange glTF standard: UE_X = glTF_X*100 (+111200), UE_Y = glTF_Z*100 (-210900) OR UE_Y = -glTF_Z*100 (+210900)
            if c.x > 50000 and c.y > 100000:
                return unreal.Rotator(0.0, 0.0, 0.0)  # Exact match!
            elif c.x > 50000 and c.y < -100000:
                # Y is mirrored (North=-Y); we'll flag scale Y=-1 or inspect!
                unreal.log("Detected glTF Z -> UE -Y mapping; will mirror Y scale on Vista actors if needed.")
                return unreal.Rotator(0.0, 0.0, 0.0)
    return unreal.Rotator(0.0, 0.0, 0.0)


def clear_previous_m2_actors():
    """Removes prior Milestone 2 spawned actors & foliage instances cleanly so re-runs are 100% idempotent."""
    prefixes = ("M2_", "Vista_", "Landmark_", "DishFoliage_")
    removed = 0
    for a in list(ACTOR_SUBSYS.get_all_level_actors()):
        lbl = a.get_actor_label()
        if lbl.startswith(prefixes):
            ACTOR_SUBSYS.destroy_actor(a)
            removed += 1
    world = EDITOR_SUBSYS.get_editor_world()
    ft_dir = "/Game/Foliage/FoliageTypes"
    if EDITOR_ASSET_LIB.does_directory_exist(ft_dir):
        for p in EDITOR_ASSET_LIB.list_assets(ft_dir, recursive=False):
            ft = unreal.load_asset(p)
            if isinstance(ft, unreal.FoliageType):
                unreal.InstancedFoliageActor.remove_all_instances(world, ft)
    if removed:
        unreal.log(f"Cleared {removed} previous Milestone 2 actors & prior foliage instances.")


def main():
    season_green = compute_bay_area_season_greenness()
    unreal.log(f"=== MILESTONE 2 BUILDER START (Live Bay Area Calendar Season Greenness = {season_green:.2f}) ===")

    LEVEL_SUBSYS.load_level("/Game/Maps/L_StanfordDish")
    clear_previous_m2_actors()
    apply_live_season_to_terrain_material(season_green)

    with open(INSTANCES_JSON, "r", encoding="utf-8") as f:
        data = json.load(f)

    asset_types = data["assetTypes"]
    instances = data["instances"]

    # 1. Import all shared LOD0 GLB flora, boulders, landmarks & ranch fences (reimport updated grass/Dish/backdrop!)
    reimport_updated = {"wild_oat_0", "wild_oat_1", "wild_oat_2", "wildflower_patch", "landmark_stanford_dish"}
    imported_sets: dict[str, list] = {}
    for atype in asset_types:
        glb = os.path.join(LOD0_DIR, f"{atype}.glb")
        is_landmark = atype.startswith("landmark_") or atype == "prop_ranch_fence"
        is_foliage = atype.startswith(("oak_", "coyote_", "shrub_", "wild_oat", "wildflower"))
        dest = "/Game/Landmarks" if is_landmark else "/Game/Foliage"
        meshes = import_glb_mesh(
            glb, dest, atype, enable_nanite=True,
            complex_collision=(is_landmark or atype.startswith("boulder_")),
            force_reimport=(atype in reimport_updated),
        )
        if meshes:
            imported_sets[atype] = meshes
            if is_foliage:
                upgrade_foliage_materials(f"{dest}/{atype}", season_green)

    unreal.log(f"Imported {len(imported_sets)} shared asset types into /Game/Foliage & /Game/Landmarks.")

    # 2. Import & Spawn Binocular-Grade Real 3D Distant Vista (reimport textured SM_BayAreaBackdrop!)
    vista_files = [
        ("SM_BayAreaBackdrop", True),
        ("SM_SFBayWater", False),
        ("SM_BayHeroLandmarks", False),
        ("SM_BayBuildings_0", True),
        ("SM_BayBuildings_1", True),
        ("SM_BayBuildings_2", True),
        ("SM_BayBuildings_3", True),
    ]
    vista_scale_y = 1.0
    hero_meshes = import_glb_mesh(os.path.join(VISTA_DIR, "SM_BayHeroLandmarks.glb"), "/Game/Vista", "SM_BayHeroLandmarks", enable_nanite=True)
    if hero_meshes:
        for sm in hero_meshes:
            if "hoover" in sm.get_name().lower() and "shaft" in sm.get_name().lower():
                c = sm.get_bounds().origin
                unreal.log_warning(f"[VISTA CHECK] Hoover_Shaft bounds origin = ({c.x:.1f}, {c.y:.1f}, {c.z:.1f}) cm (Expected East=+111200, North=+210900)")
                if c.y < -50000.0:
                    vista_scale_y = -1.0
                    unreal.log_warning("[VISTA CHECK] Applying Y=-1.0 scale to align glTF (-North=+Z) with UE5 (+North=+Y)!")
                break

    for vname, force_re in vista_files:
        v_meshes = hero_meshes if vname == "SM_BayHeroLandmarks" else import_glb_mesh(
            os.path.join(VISTA_DIR, f"{vname}.glb"), "/Game/Vista", vname, enable_nanite=True, force_reimport=force_re
        )
        if not v_meshes:
            continue
        for idx, sm in enumerate(v_meshes):
            actor = ACTOR_SUBSYS.spawn_actor_from_object(sm, unreal.Vector(0, 0, 0), unreal.Rotator(0, 0, 0))
            actor.set_actor_label(f"Vista_{vname}_{idx}")
            if vista_scale_y < 0:
                actor.set_actor_scale3d(unreal.Vector(1.0, -1.0, 1.0))
            comp = actor.static_mesh_component
            comp.set_editor_property("cast_shadow", vname != "SM_SFBayWater")
            # Ensure distant buildings & mountains never cull early when looking through Binoculars!
            comp.set_editor_property("bounds_scale", 3.0)

    # 3. Spawn Hero Landmarks (46m Stanford Dish, Kiosk, Benches, Signposts, Gate) as dedicated Actors
    #    and batch ALL 9,700+ trees, shrubs, boulders, wild oats & ranch fences into fast HISMC actors!
    grouped: dict[str, list[dict]] = {}
    for inst in instances:
        atype = inst["type"]
        if atype not in imported_sets:
            continue
        # Skip wildflower blooms when outside peak spring/late-winter (show only when season_green >= 0.45!)
        if atype == "wildflower_patch" and season_green < 0.45:
            continue
        grouped.setdefault(atype, []).append(inst)

    world = EDITOR_SUBSYS.get_editor_world()
    ft_dir = "/Game/Foliage/FoliageTypes"

    def get_or_create_foliage_type(ft_name: str, sm, cast_shadow: bool, is_grass: bool):
        ft_path = f"{ft_dir}/{ft_name}"
        if EDITOR_ASSET_LIB.does_asset_exist(ft_path):
            ft = unreal.load_asset(ft_path)
        else:
            factory = unreal.FoliageType_InstancedStaticMeshFactory()
            ft = ASSET_TOOLS.create_asset(ft_name, ft_dir, unreal.FoliageType_InstancedStaticMesh, factory)
        ft.set_editor_property("mesh", sm)
        ft.set_editor_property("cast_shadow", cast_shadow)
        ft.set_editor_property("enable_density_scaling", is_grass)
        ft.set_editor_property("enable_cull_distance_scaling", is_grass)
        if is_grass:
            ft.set_editor_property("cull_distance", unreal.Int32Interval(min=14000, max=20000))
        else:
            ft.set_editor_property("cull_distance", unreal.Int32Interval(min=0, max=0))
        EDITOR_ASSET_LIB.save_loaded_asset(ft)
        return ft

    total_spawned = 0
    for atype, inst_list in grouped.items():
        meshes = imported_sets[atype]
        is_hero = atype.startswith("landmark_")
        is_grass = atype.startswith(("wild_oat", "wildflower"))
        if is_hero:
            for k, inst in enumerate(inst_list):
                loc = gltf_en_to_ue_location(inst["east"], inst["north"], inst["z"])
                rot = unreal.Rotator(roll=0.0, pitch=0.0, yaw=float(inst["yawDeg"]))
                sc = float(inst["scale"])
                for mi, sm in enumerate(meshes):
                    actor = ACTOR_SUBSYS.spawn_actor_from_object(sm, loc, rot)
                    actor.set_actor_label(f"Landmark_{atype}_{k}_{mi}")
                    actor.set_actor_scale3d(unreal.Vector(sc, sc, sc))
                    actor.static_mesh_component.set_editor_property("cast_shadow", True)
                total_spawned += 1
        else:
            # Official UE 5.3 InstancedFoliageActor HISMC instancing (ultra-fast GPU batching + Nanite + collision!)
            transforms = []
            for inst in inst_list:
                loc = gltf_en_to_ue_location(inst["east"], inst["north"], inst["z"])
                rot = unreal.Rotator(roll=0.0, pitch=0.0, yaw=float(inst["yawDeg"]))
                sc = float(inst["scale"])
                transforms.append(unreal.Transform(loc, rot, unreal.Vector(sc, sc, sc)))
            for mi, sm in enumerate(meshes):
                ft_name = f"FT_{atype}_{mi}"
                ft = get_or_create_foliage_type(ft_name, sm, cast_shadow=(not is_grass), is_grass=is_grass)
                unreal.InstancedFoliageActor.remove_all_instances(world, ft)
                unreal.InstancedFoliageActor.add_instances(world, ft, transforms)
                total_spawned += len(transforms)

    # Extend fog & lift SkyLight bounce fill so oak undersides glow naturally & 40km Distant Vista reads cleanly through Binoculars!
    for a in ACTOR_SUBSYS.get_all_level_actors():
        if isinstance(a, unreal.ExponentialHeightFog):
            fc = a.component
            fc.set_editor_property("fog_density", 0.0009)
            fc.set_editor_property("fog_max_opacity", 0.45)
            fc.set_editor_property("start_distance", 16000.0)
        elif isinstance(a, unreal.SkyLight):
            a.light_component.set_intensity(1.9)

    LEVEL_SUBSYS.save_current_level()
    unreal.log(f"MILESTONE 2 LEVEL SAVED! Total flora/landmark instances spawned: {total_spawned}")


if __name__ == "__main__":
    main()
