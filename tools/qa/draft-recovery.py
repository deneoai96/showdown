"""Run after a rehearsal build. Two isolated owner cookies and a disposable local DB."""
import json
import os
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

site = "http://127.0.0.1:4238"
server = subprocess.Popen(["node", "tools/rehearse.mjs"],
                          env={**os.environ, "PORT": "4238"}, stdout=subprocess.PIPE)
errors = []


def click(p, action, value=None):
    selector = f'[data-act="{action}"]'
    if value is not None:
        selector += f'[data-val="{value}"]'
    p.locator(selector + ":visible").first.click()


def login(browser, owner, width):
    p = browser.new_page(viewport={"width": width, "height": 860}, reduced_motion="reduce")
    p.set_default_timeout(6000)
    p.on("pageerror", lambda error: errors.append(str(error)))
    p.route("**/*", lambda route: route.continue_() if urlsplit(route.request.url).netloc ==
            "127.0.0.1:4238" else route.abort())
    p.goto(site + "/admin/")
    p.fill("[name=email]", owner + "@example.invalid")
    p.click("#access [type=submit]")
    p.wait_for_selector("[name=code]")
    p.click("#access [type=submit]")
    p.wait_for_selector(".hero")
    click(p, "go", "artists")
    return p


def desk(p):
    res = p.request.post(site + "/api/backstage", headers={"Origin": site}, data={"action": "load"})
    assert res.status == 200
    return res.json()


def bulk(p, rows):
    click(p, "paste")
    p.fill("#paste", "\n".join("\t".join(row) for row in rows))
    click(p, "import")
    click(p, "applyBulk")
    p.wait_for_selector("#pop", state="hidden")


def save(p):
    click(p, "save")
    p.wait_for_selector("[data-act=refresh]")


def compare(p):
    click(p, "save")
    p.wait_for_selector("[data-act=compareDraft]")
    click(p, "compareDraft")
    p.wait_for_selector("#resolveDraft")
    assert p.evaluate("document.activeElement.id") == "dlgtitle"


def combine(p):
    click(p, "combine")
    p.wait_for_selector("#pop", state="hidden")


try:
    assert site in server.stdout.readline().decode()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        try:
            dene = login(browser, "dene", 390)
            joel = login(browser, "joel", 1440)
            before = dene.request.get(site + "/api/lineup").json()
            roster = desk(dene)["draft"]["artists"]
            a, b, c, d = [r["name"] for r in roster[:4]]
            bulk(dene, [[a, "Local city"], [b, "Second city"], [c, "", "Local genre"]])
            bulk(joel, [[a, "Saved city"], [c, "Shared city"]])
            save(joel)
            compare(dene)
            assert dene.locator("fieldset.resolve").count() == 1
            for width in [320, 390, 768, 1440]:
                dene.set_viewport_size({"width": width, "height": 860})
                assert dene.evaluate("document.querySelector('#pop').scrollWidth <= document.querySelector('#pop').clientWidth + 1")
            dene.set_viewport_size({"width": 390, "height": 860})
            click(dene, "combine")
            assert dene.locator("#resolveDraft").is_visible()
            assert desk(dene)["version"] == 1
            dene.keyboard.press("Escape")
            if dene.locator("#pop").is_visible():
                click(dene, "close")
            compare(dene)
            dene.check('input[value="mine"]')
            combine(dene)
            assert desk(dene)["version"] == 1
            # Another owner saves again while the recovered draft is still local.
            bulk(joel, [[d, "Newer city"]])
            save(joel)
            compare(dene)
            assert dene.locator("fieldset.resolve").count() == 0
            combine(dene)
            save(dene)
            saved = desk(dene)
            assert saved["version"] == 3
            rows = saved["draft"]["artists"]
            assert [r["city"] for r in rows[:4]] == ["Local city", "Second city", "Shared city", "Newer city"]
            assert rows[2]["genres"] == "Local genre" and not rows[2]["profileOK"]
            print("PASS two owners, 4 widths, required choices, cancel, second conflict and explicit save")

            click(dene, "edit", roster[0]["id"])
            click(dene, "invite")
            link = dene.input_value("#privateLink")
            assert link.startswith(site + "/admin/#review=")
            click(dene, "close")
            click(dene, "back")
            bulk(dene, [[b, "Unsaved after invitation"]])
            artist = browser.new_page()
            artist.goto(link)
            artist.fill("[name=city]", "Review separately")
            artist.check("[name=approve]")
            click(artist, "submitArtist")
            artist.get_by_text("Details received").wait_for()
            compare(dene)
            assert "Artist replies waiting" in dene.inner_text("#pop")
            combine(dene)
            save(dene)
            saved = desk(dene)
            assert saved["draft"]["artists"][0]["city"] == "Local city"
            assert saved["draft"]["artists"][1]["city"] == "Unsaved after invitation"
            assert saved["invites"][0]["suggestion"]["city"] == "Review separately"
            assert dene.request.get(site + "/api/lineup").json() == before
            assert "Local city" not in json.dumps(dene.request.get(site + "/lineup.json").json())
            assert not errors, errors
            print("PASS incoming artist reply remains pending and guest feeds unchanged")

            # Competing timing changes are never stitched together. The local
            # editor must explicitly accept the saved schedule to keep other edits.
            click(joel, "refresh")
            joel.locator('#roster').get_by_text("Unsaved after invitation", exact=False).first.wait_for()
            bulk(joel, [[d, "Private city", "", "1"]])
            bulk(dene, [[a, "", "", "2"]])
            click(dene, "go", "times")
            slot = dene.locator("[data-set]").first
            slot.locator("[data-time=start]").fill("00:05")
            slot.locator("[data-time=end]").fill("00:20")
            slot.locator("input[type=checkbox]").check()
            save(dene)
            compare(joel)
            assert joel.locator("fieldset.resolve").count() == 1
            joel.locator(".compare-grid summary").last.click()
            assert "12:05 am Sun" in joel.inner_text("#resolveDraft")
            assert "Locked" in joel.inner_text("#resolveDraft")
            click(joel, "combine")
            assert joel.locator("#resolveDraft").is_visible()
            joel.check("#resolveDraft input[type=checkbox]")
            combine(joel)
            save(joel)
            after = desk(joel)["draft"]["artists"]
            assert after[0]["round"] == 2 and after[0]["locked"] is True
            assert after[0]["start"] == 425 and after[0]["end"] == 440
            assert "round" not in after[3] and after[3]["city"] == "Private city"
            assert joel.request.get(site + "/api/lineup").json() == before
            assert not errors, errors
            print("PASS explicit saved schedule choice, locked Sunday slot and unrelated private edit")
        finally:
            browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
