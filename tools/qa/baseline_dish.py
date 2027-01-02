"""Phase 3.1 reproducible Stanford Dish baseline capture & telemetry script."""

import argparse
import json
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from shutil import which
from threading import Thread

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "web/dist"
DEFAULT_OUT = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "9907ec82-17fb-4a56-9289-7cbb75ede505/scratch/baseline_dish"
)


def run(args):
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    handler = partial(SimpleHTTPRequestHandler, directory=str(DIST))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}/"
        try:
            capture(url, out_dir, args)
        finally:
            server.shutdown()


def capture(url: str, out_dir: Path, args):
    exe = which("chromium") or which("google-chrome")
    with sync_playwright() as play:
        browser = play.chromium.launch(
            executable_path=exe,
            args=["--enable-unsafe-swiftshader", "--disable-dev-shm-usage"],
        )
        page = browser.new_page(viewport={"width": args.width, "height": args.height})
        page.set_default_timeout(180_000)

        errors = []
        warnings = []
        page.on("pageerror", lambda err: errors.append(f"pageerror: {err}"))
        page.on(
            "console",
            lambda msg: errors.append(f"console.error: {msg.text}")
            if msg.type == "error"
            else warnings.append(msg.text)
            if msg.type == "warning" and "shader" in msg.text.lower()
            else None,
        )
        page.on(
            "response",
            lambda res: errors.append(f"http {res.status}: {res.url[:120]}")
            if res.status >= 400
            else None,
        )

        # Stub live weather/sky/fonts for deterministic offline-safe baseline runs.
        page.route(
            "https://api.open-meteo.com/**",
            lambda route: route.fulfill(
                json={
                    "current": {
                        "temperature_2m": 68,
                        "weather_code": 1,
                        "wind_speed_10m": 8,
                        "cloud_cover": args.clouds,
                    }
                }
            ),
        )
        page.route(
            "**/api/sky**",
            lambda route: route.fulfill(status=200, content_type="application/json", body="{}"),
        )
        page.route(
            "**/api/aircraft**",
            lambda route: route.fulfill(
                status=200, content_type="application/json", body='{"aircraft":[]}'
            ),
        )
        page.route("https://fonts.googleapis.com/**", lambda route: route.fulfill(status=200, body=""))
        page.route("https://fonts.gstatic.com/**", lambda route: route.fulfill(status=200, body=""))

        page.add_init_script(
            """
            const pending = [];
            window.requestAnimationFrame = cb => pending.push(cb);
            window.advance = (n = 1) => {
              for (let i = 0; i < n; i++) {
                pending.splice(0).forEach(cb => cb(performance.now()));
              }
            };
            """
        )

        page.goto(url, wait_until="domcontentloaded")
        page.wait_for_function("window.__HIKING_QA__?.isReady()", polling=100)
        page.evaluate("advance(2)")

        probe = page.evaluate("window.__HIKING_QA__.getHardwareProbe?.() ?? null")
        manifest = page.evaluate("window.__HIKING_QA__.getManifest()")
        shots = manifest.get("verificationShots", []) if manifest else []
        assert manifest and manifest.get("trailId") == "dish-trail", "Dish manifest failed to load"

        page.evaluate("(q) => window.__HIKING_QA__.setQuality(q)", args.quality)
        page.evaluate("advance(1)")

        shot_metrics = []
        for s in shots:
            sid = s["id"]
            ok = page.evaluate("(id) => window.__HIKING_QA__.snapToShot(id)", sid)
            assert ok, f"snapToShot failed for {sid}"
            t0 = time.perf_counter()
            page.evaluate("advance(1)")
            render_ms = round((time.perf_counter() - t0) * 1000, 1)
            info = page.evaluate("window.__HIKING_QA__.getRenderInfo?.() ?? null")
            page.screenshot(path=str(out_dir / f"{sid}.png"))
            shot_metrics.append({"id": sid, "renderMs1Frame": render_ms, "renderInfo": info})
            print(f"CAPTURED {sid} ({render_ms} ms) info={info}", flush=True)

        # Walking route smoke test (10 steps forward from Trailhead gate on battery for fast software GL)
        page.evaluate("window.__HIKING_QA__.setQuality('battery')")
        page.evaluate("window.__HIKING_QA__.setMode('hiking')")
        page.evaluate("window.__HIKING_QA__.setDaytimeHours(12)")
        page.keyboard.down("w")
        for _ in range(10):
            page.wait_for_timeout(40)
            page.evaluate("advance(1)")
        page.keyboard.up("w")
        walk_journal = page.evaluate(
            "JSON.parse(localStorage.getItem('bay_area_hiking_v2_journal') || '{}')"
        )
        print(f"WALKED miles={walk_journal.get('totalMilesHiked', 0)}", flush=True)

        # Cycle presets F1-F6 to verify every key switches state cleanly
        preset_check = {}
        for key in ["F1", "F2", "F3", "F4", "F5", "F6"]:
            page.keyboard.press(key)
            preset_check[key] = page.evaluate("window.__HIKING_QA__.getQuality?.() ?? null")
        print(f"PRESETS {preset_check}", flush=True)

        # Open Journal to spread 9 (inside back cover preferences: F1-F6 green/red)
        page.evaluate("window.__HIKING_QA__.setQuality('battery')")
        page.keyboard.press("j")
        for _ in range(8):
            page.keyboard.press("d")
        for _ in range(8):
            page.wait_for_timeout(30)
            page.evaluate("advance(1)")
        page.screenshot(path=str(out_dir / "08_journal_prefs.png"))
        print("CAPTURED 08_journal_prefs", flush=True)

        heap = page.evaluate(
            "performance.memory ? {usedMB: +(performance.memory.usedJSHeapSize/1048576).toFixed(1), "
            "totalMB: +(performance.memory.totalJSHeapSize/1048576).toFixed(1)} : null"
        )

        report = {
            "quality": args.quality,
            "viewport": f"{args.width}x{args.height}",
            "cloudsPct": args.clouds,
            "hardwareProbe": probe,
            "shots": shot_metrics,
            "presetCheck": preset_check,
            "walkMiles": walk_journal.get("totalMilesHiked", 0),
            "jsHeap": heap,
            "shaderWarnings": warnings,
            "errors": errors,
        }
        (out_dir / "baseline_report.json").write_text(json.dumps(report, indent=2))
        print(json.dumps(report, indent=2), flush=True)
        browser.close()
        assert not errors, f"Runtime/asset errors detected: {errors}"


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--width", type=int, default=800)
    p.add_argument("--height", type=int, default=450)
    p.add_argument("--quality", default="photorealistic")
    p.add_argument("--clouds", type=int, default=20)
    p.add_argument("--out", default=str(DEFAULT_OUT))
    run(p.parse_args())
