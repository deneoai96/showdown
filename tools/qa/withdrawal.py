"""Verify guest and venue recovery with local assets and synthetic releases only."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from schedule_fixture import schedule

ROOT = Path("dist").resolve()
EVENT = json.loads((ROOT / "event.json").read_text(encoding="utf-8"))
HOST = "showdown.test"
ARTISTS = [{"id": f"fixture-{i}", "name": f"Fixture {i:02d}"} for i in range(25)]


def release(revision, stage="lineup", **extra):
    return dict(schema=1, event=EVENT["slug"], revision=revision,
                publishedAt="2026-12-01T00:00:00.000Z", stage=stage, notice="",
                artists=[] if stage == "hidden" else ARTISTS, **extra)


def check(browser, section, width):
    page = browser.new_page(viewport={"width": width, "height": 860},
                            reduced_motion="reduce", service_workers="block")
    page.set_default_timeout(5000)
    # Fix the guest view before doors so this check is independent of wall time.
    page.clock.set_fixed_time("2027-01-01T00:00:00Z")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    snapshot = EVENT
    feed = release(4)

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != HOST or route.request.method != "GET":
            errors.append("Unexpected outbound request")
            return route.abort()
        if url.path in ("/event.json", "/api/lineup"):
            body = snapshot if url.path == "/event.json" else feed
            if body is None:
                return route.fulfill(status=503, json={})
            if body == "fallback":
                return route.fulfill(content_type="text/html", body=json.dumps(release(6)))
            return route.fulfill(json=body)
        path = (ROOT / url.path.lstrip("/")).resolve()
        if path.is_dir():
            path = path / "index.html"
        assert path.is_relative_to(ROOT)
        return route.fulfill(path=path)

    page.route("**/*", serve)
    page.goto(f"https://{HOST}/{section}/")
    page.wait_for_function("document.querySelector('#artists').textContent.includes('Fixture')")
    guide = section == "lineup"

    def update(body, visible=False, tickets=False, event=EVENT):
        nonlocal feed, snapshot
        feed, snapshot = body, event
        page.evaluate("window.dispatchEvent(new Event('online'))")
        page.wait_for_function("!document.querySelector('#refresh').disabled")
        artists = page.locator("#artists").text_content()
        assert ("Fixture" in artists) == visible, (section, body.get('revision') if isinstance(body, dict) else body, artists[:90])
        if not visible:
            assert not artists.strip()
        if guide:
            assert page.locator("#tickets").is_visible() == tickets
            assert page.locator("#venue").is_visible() == tickets
        else:
            assert page.locator("#artists .row").count() == (5 if visible else 0)

    update(release(5, "hidden"), event=None)
    update(release(4), tickets=True)
    update(release(5), tickets=True)
    update(release(6), visible=True, tickets=True)
    update(release(6, "hidden", eventWithdrawn=True))
    update(None)
    update("fallback")
    update(release(4))
    update(release(6), visible=True, tickets=True)
    update(None, event={"slug": EVENT["slug"], "published": False})
    update(None)
    update(release(6), visible=True, tickets=True)
    update(None, tickets=True)
    # A public revision cannot describe two different running orders.
    update(schedule(7), visible=True, tickets=True)
    update(schedule(7, 1), tickets=True)
    update(schedule(7), tickets=True)
    update(schedule(7, 1), tickets=True)
    update(schedule(8, 1), visible=True, tickets=True)
    assert not errors, errors
    page.close()
    print("PASS", section, width, "withdrawal, partial outage, stale feed and restoration")


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
    try:
        for section, width in [("lineup", 390), ("lineup", 1440), ("screen", 1440)]:
            check(browser, section, width)
    finally:
        browser.close()
