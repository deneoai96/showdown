"""Read-only Chrome verification of the original Melbourne launch.

Run from the deployed checkout with python tools/qa/launch-browser.py.
Use this for the initial lineup only. Approved changes after launch may differ.
Requires Playwright and Chromium (CHROMIUM_PATH may select Chrome).
"""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ORIGIN = "https://showdownaus.com"
SOURCE = Path(__file__).resolve().parents[2] / "data" / "melbourne-2027.json"
ARTISTS = json.loads(SOURCE.read_text(encoding="utf-8"))["artists"]
NAMES = {a["display_name"] for a in ARTISTS}
assert len(ARTISTS) == len(NAMES) == 25
assert {"MOSHLA BOYS", "NUKED"} <= NAMES


def limit_requests(route):
    request = route.request
    url = urlsplit(request.url)
    if (url.scheme, url.netloc) != ("https", "showdownaus.com"):
        return route.abort()
    if request.method in ("GET", "HEAD"):
        return route.continue_()
    # The sign-in shell checks the current session on opening. Only allow
    # that exact anonymous read, never login, verification or edits.
    if (request.method == "POST" and request.url == ORIGIN + "/api/backstage"
            and request.post_data == '{"action":"load"}'
            and not request.header_value("cookie")):
        return route.continue_()
    return route.abort()


def links_for(row, selector, artist):
    expected = {artist[k] for k in ("instagram_url", "soundcloud_url") if artist.get(k)}
    links = row.locator(selector)
    expect(links).to_have_count(len(expected))
    assert {link.get_attribute("href") for link in links.all()} == expected
    for link in links.all():
        expect(link).to_be_visible()
    return len(expected)


def verify(browser, width):
    context = browser.new_context(viewport={"width": width, "height": 900},
                                  service_workers="block", timezone_id="Australia/Brisbane")
    context.route("**/*", limit_requests)
    page = context.new_page()
    page.set_default_timeout(12000)
    errors = []
    page.on("pageerror", lambda error: errors.append(type(error).__name__))

    def visit(path):
        response = page.goto(ORIGIN + path, wait_until="domcontentloaded")
        assert response.status == 200 and page.url == ORIGIN + path, path

    def fits():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), page.url

    try:
        visit("/")
        expect(page.locator("#dj-list .dj-name")).to_have_count(25, timeout=15000)
        count = 0
        for artist in ARTISTS:
            row = page.locator("#dj-" + artist["id"])
            expect(row.locator(".dj-name")).to_have_text(artist["display_name"])
            expect(row.locator(".dj-name")).to_have_attribute("href", "/lineup/?artist=" + artist["id"])
            count += links_for(row, ".dj-profile", artist)
        fits()
        print(width, "home matched all 25 names, profile IDs and", count, "social links", flush=True)

        visit("/lineup/")
        expect(page.locator("[data-artist]")).to_have_count(25, timeout=15000)
        fits()
        for artist in ARTISTS:
            link = page.locator('[data-artist="' + artist["id"] + '"]')
            expect(link.locator(".name")).to_have_text(artist["display_name"])
            link.click()
            dialog = page.locator("dialog[open]")
            expect(dialog.locator("#artistName")).to_have_text(artist["display_name"])
            links_for(dialog, ".links a", artist)
            fits()
            page.keyboard.press("Escape")
            expect(dialog).to_have_count(0)
            expect(link).to_be_focused()
        print(width, "25 profiles, destinations and keyboard return passed", flush=True)

        visit("/screen/")
        rows = page.locator("#artists .row .name")
        expect(rows).to_have_count(5, timeout=15000)
        page.locator("#cycle").click()
        seen = []
        for index in range(5):
            expect(page.locator("#headline")).to_contain_text(f"{index + 1:02d} / 05")
            seen.extend(rows.all_text_contents())
            fits()
            if index < 4:
                page.locator("#next").click()
        assert len(seen) == 25 and set(seen) == NAMES
        print(width, "all five screen pages matched the approved roster", flush=True)

        with page.expect_response(ORIGIN + "/api/backstage") as result:
            visit("/admin/")
        assert result.value.status == 401
        expect(page.locator('input[type="email"]')).to_be_visible()
        fits()
        assert not errors, errors
        print(width, "anonymous sign-in gate returned 401, no browser exceptions", flush=True)
    finally:
        context.close()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        chrome = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        try:
            for size in (320, 390, 768, 1440):
                verify(chrome, size)
        finally:
            chrome.close()
