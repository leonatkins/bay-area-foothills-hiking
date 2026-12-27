"""
Automated RTX 5080 Visual Verification Capture Harness for Milestone 2.
Reads the EXACT 7 shared verification camera poses from web/public/shared/dish/dish_manifest.json
so Desktop (RTX 5080 UE 5.3) and Web (Browser Three.js) capture identical GPS viewpoints —
including Binocular 18-deg zoom onto Hoover Tower + 14,000 real Palo Alto buildings + SF Bay,
and 64-SPP denoised Path Tracer reference!
"""
import json
import math
import os
import unreal

TOOLS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJ_ROOT = os.path.dirname(TOOLS_DIR)
REPO_ROOT = os.path.dirname(PROJ_ROOT)
MANIFEST_PATH = os.path.join(REPO_ROOT, "web", "public", "shared", "dish", "dish_manifest.json")
SHOT_DIR = os.path.join(PROJ_ROOT, "Generated", "VerificationShots_M2")
os.makedirs(SHOT_DIR, exist_ok=True)

LEVEL_SUBSYS = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
EDITOR_SUBSYS = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
ACTOR_SUBSYS = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)


def find_sun():
    for a in ACTOR_SUBSYS.get_all_level_actors():
        if isinstance(a, unreal.DirectionalLight):
            return a
    return None


def look_at_rotator(cam_pos: unreal.Vector, target_pos: unreal.Vector) -> unreal.Rotator:
    dx = target_pos.x - cam_pos.x
    dy = target_pos.y - cam_pos.y
    dz = target_pos.z - cam_pos.z
    horiz = max(1e-3, math.hypot(dx, dy))
    yaw = math.degrees(math.atan2(dy, dx))
    pitch = math.degrees(math.atan2(dz, horiz))
    return unreal.Rotator(roll=0.0, pitch=pitch, yaw=yaw)


def main():
    LEVEL_SUBSYS.load_level("/Game/Maps/L_StanfordDish")
    with open(MANIFEST_PATH, "r", encoding="utf-8") as f:
        manifest = json.load(f)

    shots = manifest["verificationShots"]
    sun = find_sun()

    # Spawn one dedicated CineCamera/CameraActor so exact FOV (e.g. 18-deg Binoculars zoom!) is respected in HighResScreenshot!
    cam_actor = ACTOR_SUBSYS.spawn_actor_from_class(unreal.CameraActor, unreal.Vector(0, 0, 5000), unreal.Rotator(0, 0, 0))
    cam_actor.set_actor_label("M2_VerificationCamera")
    cam_comp = cam_actor.camera_component
    cam_comp.set_editor_property("aspect_ratio", 16.0 / 9.0)
    cam_comp.set_editor_property("constrain_aspect_ratio", True)

    def setup_shot(s: dict):
        loc = unreal.Vector(s["east"] * 100.0, s["north"] * 100.0, s["z"] * 100.0)
        tgt = unreal.Vector(s["lookEast"] * 100.0, s["lookNorth"] * 100.0, s["lookZ"] * 100.0)
        rot = look_at_rotator(loc, tgt)

        if sun:
            sun.set_actor_rotation(unreal.Rotator(roll=0.0, pitch=float(s["sunPitchDeg"]), yaw=float(s["sunYawDeg"])), False)

        cam_actor.set_actor_location_and_rotation(loc, rot, False, True)
        cam_comp.set_editor_property("field_of_view", float(s.get("fovDeg", 60.0)))
        EDITOR_SUBSYS.set_level_viewport_camera_info(loc, rot)

        world = EDITOR_SUBSYS.get_editor_world()
        unreal.SystemLibrary.execute_console_command(world, "showflag.billboardsprites 0")
        unreal.SystemLibrary.execute_console_command(world, "showflag.grid 0")
        unreal.SystemLibrary.execute_console_command(world, "showflag.selectionoutline 0")
        unreal.SystemLibrary.execute_console_command(world, f"fov {float(s.get('fovDeg', 60.0)):.1f}")
        if s.get("pathTraced", False):
            unreal.SystemLibrary.execute_console_command(world, "ShowFlag.PathTracing 1")
            unreal.SystemLibrary.execute_console_command(world, "r.PathTracing.SamplesPerPixel 64")
            unreal.SystemLibrary.execute_console_command(world, "r.PathTracing.Denoiser 1")
            unreal.SystemLibrary.execute_console_command(world, "r.PathTracing.ProgressDisplay 0")
        else:
            unreal.SystemLibrary.execute_console_command(world, "ShowFlag.PathTracing 0")
            unreal.SystemLibrary.execute_console_command(world, "viewmode Lit")

    def snap_shot(s: dict):
        out_path = os.path.join(SHOT_DIR, f"{s['id']}.png")
        world = EDITOR_SUBSYS.get_editor_world()
        pt = bool(s.get("pathTraced", False))
        if pt:
            unreal.SystemLibrary.execute_console_command(world, "r.HighResScreenshotDelay 64")
            unreal.AutomationLibrary.take_high_res_screenshot(
                1920, 1080, out_path, camera=cam_actor, mask_enabled=False, capture_hdr=False, delay=3.0
            )
        else:
            unreal.SystemLibrary.execute_console_command(world, "r.HighResScreenshotDelay 4")
            unreal.AutomationLibrary.take_high_res_screenshot(
                1920, 1080, out_path, camera=cam_actor, mask_enabled=False, capture_hdr=False
            )
        unreal.log(f"Captured M2 shot -> {out_path} (FOV={s.get('fovDeg')})")

    state = {"idx": 0, "phase": "setup", "wait": 95, "busy": False}

    def on_tick(dt):
        if state["busy"]:
            return
        state["busy"] = True
        try:
            if state["wait"] > 0:
                state["wait"] -= 1
                return
            if state["idx"] >= len(shots):
                ACTOR_SUBSYS.destroy_actor(cam_actor)
                unreal.unregister_slate_post_tick_callback(handle)
                unreal.log("ALL MILESTONE 2 VERIFICATION SHOTS CAPTURED.")
                unreal.SystemLibrary.quit_editor()
                return
            s = shots[state["idx"]]
            if state["phase"] == "setup":
                setup_shot(s)
                state["phase"] = "snap"
                state["wait"] = 120 if s.get("pathTraced") else 55
            elif state["phase"] == "snap":
                state["idx"] += 1
                state["phase"] = "setup"
                state["wait"] = 200 if s.get("pathTraced") else 25
                snap_shot(s)
        except Exception as exc:
            unreal.log_error(f"M2 Capture exception: {exc}")
            unreal.unregister_slate_post_tick_callback(handle)
            unreal.SystemLibrary.quit_editor()
        finally:
            state["busy"] = False

    handle = unreal.register_slate_post_tick_callback(on_tick)


if __name__ == "__main__":
    main()
