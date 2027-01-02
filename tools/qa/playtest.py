"""Smoke-test the browser game from its standalone file served on loopback."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from shutil import which
from threading import Thread

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
PORTABLE = ROOT / "web/playtest/Bay-Area-Foothills.html"


def check(url):
    with sync_playwright() as play:
        browser = play.chromium.launch(
            executable_path=which("chromium") or which("google-chrome"),
            args=["--enable-unsafe-swiftshader", "--disable-dev-shm-usage"],
        )
        page = browser.new_page(viewport={"width": 800, "height": 450})
        page.set_default_timeout(180_000)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
        page.on("response", lambda res: errors.append(res.url[:120]) if res.status >= 400 else None)
        # Use a known sky and advance frames manually. Software GL can be slow.
        # This exercises the production shaders but cannot measure live FPS.
        page.route("https://api.open-meteo.com/**", lambda route: route.fulfill(
            json={"current": {"temperature_2m": 68, "weather_code": 1,
                              "wind_speed_10m": 8, "cloud_cover": 44}}))
        page.route("**/api/sky**", lambda route: route.fulfill(
            status=200, content_type="application/json", body="{}"))
        page.route("**/api/aircraft**", lambda route: route.fulfill(
            status=200, content_type="application/json", body='{"aircraft":[]}'))
        page.add_init_script("""
            const pending = [];
            window.requestAnimationFrame = cb => pending.push(cb);
            window.advance = () => pending.splice(0).forEach(cb => cb(performance.now()));
            const key = 'bay_area_hiking_v2_journal';
            if (!localStorage.getItem(key)) {
                localStorage.setItem(key, JSON.stringify({ preferences: { quality: 'battery' } }));
            }
        """)

        def wait_for_trail():
            page.wait_for_function("window.__HIKING_QA__?.isReady()", polling=100)
            assert page.evaluate("window.__HIKING_QA__.getManifest()?.trailId") == "dish-trail"

        page.goto(url, wait_until="domcontentloaded")
        wait_for_trail()
        page.evaluate("window.__HIKING_QA__.setDaytimeHours(12)")
        page.evaluate("advance()")
        assert "Record Stanford" in page.locator("#action-prompt").text_content()
        page.keyboard.press("e")
        page.keyboard.down("w")
        page.wait_for_timeout(80)
        page.evaluate("advance()")
        page.keyboard.up("w")
        page.keyboard.press("c")
        with page.expect_download() as photograph:
            page.keyboard.press("e")
        shot = photograph.value
        assert shot.suggested_filename.startswith("bay-area-hike-dish-trail-")
        assert shot.path().read_bytes().startswith(b"\x89PNG\r\n\x1a\n")
        print("PASS • Stanford Dish, starting landmark and PNG camera download", flush=True)
        page.reload(wait_until="domcontentloaded")
        wait_for_trail()
        saved = page.evaluate("JSON.parse(localStorage.getItem('bay_area_hiking_v2_journal'))")
        assert saved["totalMilesHiked"] > 0
        assert saved["entries"]["dish-gate"]["tier"] == "visited"
        assert not errors, errors
        print("PASS • Journal entry and short walk persisted across reload")
        browser.close()


if __name__ == "__main__":
    if not PORTABLE.is_file():
        raise SystemExit("Run npm run playtest in web/ first.")
    handler = partial(SimpleHTTPRequestHandler, directory=str(PORTABLE.parent))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            check(f"http://127.0.0.1:{server.server_port}/{PORTABLE.name}")
        finally:
            server.shutdown()
