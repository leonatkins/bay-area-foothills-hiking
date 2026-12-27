"""
Automated RTX 5080 Visual Verification Capture Harness for UE 5.3 Milestone 1.
Captures systematic 1920x1080 comparison shots of /Game/Maps/L_StanfordDish:
  1. Close-up trail asphalt & dirt shoulder (POM + 4K photogrammetry + zero tiling)
  2. Eroded bedrock cutbank & cliff (triplanar rock stratification)
  3. Eroded watershed drainage gully (hydraulic rills & sediment)
  4. Midday Stanford Dish ridge vista (100k lux sun + Rayleigh/Mie sky + volumetric clouds)
  5. Golden Hour grazing sun angle (contact-hardening VSM shadows, zero shadow acne)
  6. Path Tracer Ground-Truth Reference shot on RTX 5080
"""
import os
import struct
import json
import unreal

PROJ_ROOT = r"C:\Users\leon\dev\bay-area-foothills-ue5"
SHOT_DIR = os.path.join(PROJ_ROOT, "Generated", "VerificationShots")
os.makedirs(SHOT_DIR, exist_ok=True)

LEVEL_SUBSYS = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
EDITOR_SUBSYS = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
ACTOR_SUBSYS = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)


def load_terrain_sampler():
    import zlib
    with open(os.path.join(PROJ_ROOT, "Generated", "Terrain", "dish_terrain_info.json")) as f:
        info = json.load(f)
    png_path = os.path.join(PROJ_ROOT, "Generated", "Terrain", "dish_height_16bit.png")
    with open(png_path, "rb") as f:
        data = f.read()
    pos = 8
    idat = bytearray()
    while pos + 8 <= len(data):
        length = struct.unpack(">I", data[pos:pos + 4])[0]
        ctype = data[pos + 4:pos + 8]
        if ctype == b"IDAT":
            idat.extend(data[pos + 8:pos + 8 + length])
        pos += 12 + length
    raw = zlib.decompress(bytes(idat))
    span_m = float(info["spanM"])
    N = int(info["size"])
    half_cm = (N - 1) * 50.0

    def sample_z_cm(wx_cm: float, wy_cm: float) -> float:
        gx = max(0, min(N - 1, int(round((wx_cm + half_cm) / 100.0))))
        gy = max(0, min(N - 1, int(round((-wy_cm + half_cm) / 100.0))))
        row = gy * (1 + N * 2) + 1
        h16 = (raw[row + gx * 2] << 8) | raw[row + gx * 2 + 1]
        norm = h16 / 65535.0
        return (norm - 0.5) * span_m * 100.0

    return sample_z_cm


def find_sun():
    for a in ACTOR_SUBSYS.get_all_level_actors():
        if isinstance(a, unreal.DirectionalLight):
            return a
    return None


def setup_shot(loc: unreal.Vector, rot: unreal.Rotator, sun_rot=None, path_traced=False):
    sun = find_sun()
    if sun and sun_rot is not None:
        sun.set_actor_rotation(sun_rot, False)

    EDITOR_SUBSYS.set_level_viewport_camera_info(loc, rot)
    world = EDITOR_SUBSYS.get_editor_world()
    # Hide editor gizmos/icons (PlayerStart billboard, etc.) for pure photorealistic output!
    unreal.SystemLibrary.execute_console_command(world, "showflag.billboardsprites 0")
    unreal.SystemLibrary.execute_console_command(world, "showflag.grid 0")
    unreal.SystemLibrary.execute_console_command(world, "showflag.selectionoutline 0")
    if path_traced:
        unreal.SystemLibrary.execute_console_command(world, "ShowFlag.PathTracing 1")
        unreal.SystemLibrary.execute_console_command(world, "r.PathTracing.SamplesPerPixel 64")
        unreal.SystemLibrary.execute_console_command(world, "r.PathTracing.Denoiser 1")
        unreal.SystemLibrary.execute_console_command(world, "r.PathTracing.ProgressDisplay 0")
    else:
        unreal.SystemLibrary.execute_console_command(world, "ShowFlag.PathTracing 0")
        unreal.SystemLibrary.execute_console_command(world, "viewmode Lit")


def snap_shot(filename: str, path_traced: bool = False):
    out_path = os.path.join(SHOT_DIR, filename)
    world = EDITOR_SUBSYS.get_editor_world()
    if path_traced:
        # Accumulate 64 Path Tracing SPP + OpenImageDenoise before writing HighRes PNG!
        unreal.SystemLibrary.execute_console_command(world, "r.HighResScreenshotDelay 64")
        unreal.AutomationLibrary.take_high_res_screenshot(
            1920, 1080, out_path, camera=None, mask_enabled=False, capture_hdr=False, delay=3.0
        )
    else:
        unreal.SystemLibrary.execute_console_command(world, "r.HighResScreenshotDelay 4")
        unreal.AutomationLibrary.take_high_res_screenshot(1920, 1080, out_path, camera=None, mask_enabled=False, capture_hdr=False)
    unreal.log(f"Captured verification shot -> {out_path}")


def copy_latest_viewport_shot(dest_filename: str):
    import glob, shutil
    ss_dir = os.path.join(PROJ_ROOT, "Saved", "Screenshots", "WindowsEditor")
    pngs = glob.glob(os.path.join(ss_dir, "*.png"))
    if pngs:
        latest = max(pngs, key=os.path.getmtime)
        dest = os.path.join(SHOT_DIR, dest_filename)
        shutil.copy2(latest, dest)
        unreal.log(f"Copied converged Path Tracer render {latest} -> {dest}")


def find_steep_bedrock_spot(sample_z):
    """Scan dish_mask_bedrock.png to locate the steepest eroded bedrock outcrop & face it cleanly."""
    import zlib
    png_path = os.path.join(PROJ_ROOT, "Generated", "Terrain", "dish_mask_bedrock.png")
    with open(png_path, "rb") as f:
        data = f.read()
    pos = 8
    idat = bytearray()
    while pos + 8 <= len(data):
        length = struct.unpack(">I", data[pos:pos + 4])[0]
        ctype = data[pos + 4:pos + 8]
        if ctype == b"IDAT":
            idat.extend(data[pos + 8:pos + 8 + length])
        pos += 12 + length
    raw = zlib.decompress(bytes(idat))
    N = 2017
    half_cm = (N - 1) * 50.0
    best_score = -1.0
    best_gx, best_gy = 800, 1150
    for gy in range(250, N - 250, 8):
        row = gy * (1 + N) + 1
        for gx in range(250, N - 250, 8):
            val = raw[row + gx]
            if val > best_score:
                best_score = val
                best_gx, best_gy = gx, gy
    wx = best_gx * 100.0 - half_cm
    wy = half_cm - best_gy * 100.0
    # Compute downhill direction so camera stands 35m downhill looking UP/ACROSS at the eroded cliff face!
    z0 = sample_z(wx, wy)
    dzdx = sample_z(wx + 400.0, wy) - sample_z(wx - 400.0, wy)
    dzdy = sample_z(wx, wy + 400.0) - sample_z(wx, wy - 400.0)
    import math
    mag = max(1.0, math.hypot(dzdx, dzdy))
    # Downhill unit vector = (-dzdx, -dzdy) / mag
    dx, dy = -dzdx / mag, -dzdy / mag
    cam_x = wx + dx * 3800.0
    cam_y = wy + dy * 3800.0
    cam_z = sample_z(cam_x, cam_y) + 550.0
    yaw = math.degrees(math.atan2(wy - cam_y, wx - cam_x))
    pitch = math.degrees(math.atan2((z0 + 100.0) - cam_z, 3800.0))
    unreal.log(f"Auto-located steepest bedrock cliff at ({wx:.0f},{wy:.0f},Z={z0:.0f}) mask={best_score}, cam=({cam_x:.0f},{cam_y:.0f},Z={cam_z:.0f}) yaw={yaw:.1f} pitch={pitch:.1f}")
    return unreal.Vector(cam_x, cam_y, cam_z), unreal.Rotator(roll=0.0, pitch=pitch, yaw=yaw)


def main():
    LEVEL_SUBSYS.load_level("/Game/Maps/L_StanfordDish")
    sample_z = load_terrain_sampler()

    # Point on the real Stanford Dish paved loop road (UE Y = -worldY -> +5600cm)
    tx, ty = 4380.0, 5600.0
    tz = sample_z(tx, ty)

    # Verify real collision raycast straight down onto our Z-up Nanite terrain mesh!
    world = EDITOR_SUBSYS.get_editor_world()
    hit = unreal.SystemLibrary.line_trace_single(
        world,
        unreal.Vector(tx, ty, tz + 5000.0),
        unreal.Vector(tx, ty, tz - 5000.0),
        unreal.TraceTypeQuery.TRACE_TYPE_QUERY1,
        True,
        [],
        unreal.DrawDebugTrace.NONE,
        True,
    )
    if hit:
        t = hit.to_tuple()
        imp_pt = t[5]
        imp_nrm = t[7]
        unreal.log(f"Terrain raycast HIT at Z={imp_pt.z:.1f} (expected {tz:.1f}), normal=({imp_nrm.x:.3f}, {imp_nrm.y:.3f}, {imp_nrm.z:.3f})")
        tz = imp_pt.z
    else:
        unreal.log_warning(f"Terrain raycast MISSED at ({tx}, {ty})! Check mesh winding or collision!")

    cliff_loc, cliff_rot = find_steep_bedrock_spot(sample_z)

    # Elevated ridge vista point overlooking the Stanford Dish loop road & foothills
    vx, vy = 11000.0, 12500.0
    vz = sample_z(vx, vy)

    shots = [
        # 1. Extreme close-up of paved Dish asphalt + dirt shoulder POM (0.85m height, looking down 38 deg)
        ("01_closeup_trail_pom.png", unreal.Vector(tx + 240, ty, tz + 85), unreal.Rotator(roll=0.0, pitch=-40.0, yaw=-165.0), unreal.Rotator(roll=0.0, pitch=-42.0, yaw=-135.0), False),
        # 2. Trail edge transition: asphalt -> compacted dirt shoulder -> golden meadow (hiker eye height along road)
        ("02_trail_edge_geology.png", unreal.Vector(tx + 260, ty - 140, tz + 172), unreal.Rotator(roll=0.0, pitch=-15.0, yaw=-125.0), unreal.Rotator(roll=0.0, pitch=-36.0, yaw=-135.0), False),
        # 3. Steep eroded cutbank & triplanar Franciscan bedrock slope (auto-located max bedrock face!)
        ("03_eroded_cliff_triplanar.png", cliff_loc, cliff_rot, unreal.Rotator(roll=0.0, pitch=-32.0, yaw=-135.0), False),
        # 4. Midday sweeping Stanford Dish ridge vista (100k lux sun, Rayleigh/Mie sky, volumetric clouds)
        ("04_midday_ridge_vista.png", unreal.Vector(vx, vy, vz + 450), unreal.Rotator(roll=0.0, pitch=-8.0, yaw=-140.0), unreal.Rotator(roll=0.0, pitch=-48.0, yaw=-145.0), False),
        # 5. Golden Hour low-sun grazing angle (VSM contact-hardening shadows, zero shadow acne, warm Rayleigh sky)
        ("05_golden_hour_ridge.png", unreal.Vector(vx, vy, vz + 450), unreal.Rotator(roll=0.0, pitch=-7.0, yaw=-140.0), unreal.Rotator(roll=0.0, pitch=-11.0, yaw=-105.0), False),
        # 6. Path Tracer Reference Mode (64 SPP + OpenImageDenoise) at Golden Hour
        ("06_pathtracer_reference.png", unreal.Vector(vx, vy, vz + 450), unreal.Rotator(roll=0.0, pitch=-7.0, yaw=-140.0), unreal.Rotator(roll=0.0, pitch=-11.0, yaw=-105.0), True),
    ]

    # Two-phase Slate tick state machine with re-entrancy lock (take_high_res_screenshot pumps Slate re-entrantly!)
    state = {"idx": 0, "phase": "setup", "wait": 90, "busy": False}

    def on_tick(dt):
        if state["busy"]:
            return
        state["busy"] = True
        try:
            if state["wait"] > 0:
                state["wait"] -= 1
                return

            if state["idx"] >= len(shots):
                unreal.unregister_slate_post_tick_callback(handle)
                unreal.log("ALL VERIFICATION SHOTS CAPTURED.")
                unreal.SystemLibrary.quit_editor()
                return

            fname, loc, rot, srot, pt = shots[state["idx"]]
            if state["phase"] == "setup":
                setup_shot(loc, rot, srot, pt)
                state["phase"] = "snap"
                state["wait"] = 120 if pt else 50
            elif state["phase"] == "snap":
                state["idx"] += 1
                state["phase"] = "setup"
                state["wait"] = 200 if pt else 25
                snap_shot(fname, pt)
        except Exception as exc:
            unreal.log_error(f"Capture tick exception: {exc}")
            unreal.unregister_slate_post_tick_callback(handle)
            unreal.SystemLibrary.quit_editor()
        finally:
            state["busy"] = False

    handle = unreal.register_slate_post_tick_callback(on_tick)


if __name__ == "__main__":
    main()
