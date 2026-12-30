"""Synthetic owner-session changes in one browser, no real sign-in or writes."""
import base64
import os
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

site = "http://127.0.0.1:4279"
server = subprocess.Popen(["node", "tools/rehearse.mjs"],
                          env={**os.environ, "PORT": "4279"}, stdout=subprocess.PIPE)
errors = []


def click(p, action, value=None):
    selector = f'[data-act="{action}"]'
    if value is not None:
        selector += f'[data-val="{value}"]'
    p.locator(selector + ":visible").first.click()


def login(p, owner):
    p.goto(site + "/admin/")
    p.fill("[name=email]", owner + "@example.invalid")
    p.click("#access [type=submit]")
    p.wait_for_selector("[name=code]")
    p.click("#access [type=submit]")
    p.wait_for_selector(".hero")


def desk(p):
    res = p.request.post(site + "/api/backstage", headers={"Origin": site}, data={"action": "load"})
    assert res.status == 200
    return res.json()


def bulk(p, name, city):
    click(p, "go", "artists")
    click(p, "paste")
    p.fill("#paste", name + "\t" + city)
    click(p, "import")
    click(p, "applyBulk")
    p.wait_for_selector("#pop", state="hidden")


def save(p):
    click(p, "save")
    p.wait_for_selector("[data-act=refresh]")


def page(context):
    p = context.new_page()
    p.set_default_timeout(6000)
    p.on("pageerror", lambda error: errors.append(str(error)))
    p.route("**/*", lambda route: route.continue_() if urlsplit(route.request.url).netloc ==
            "127.0.0.1:4279" else route.abort())
    return p


try:
    assert site in server.stdout.readline().decode()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        try:
            shared = browser.new_context(viewport={"width": 390, "height": 860}, reduced_motion="reduce")
            original = page(shared)
            sign = page(shared)
            login(original, "dene")
            initial = desk(original)
            feed = original.request.get(site + "/api/lineup").json()
            a, b, c = initial["draft"]["artists"][:3]
            bulk(original, a["name"], "Synthetic unsaved edit")
            # This is the same browser, so switching owner changes the cookie
            # for the original tab without changing the saved version.
            sign.goto(site + "/admin/")
            sign.wait_for_selector(".hero")
            click(sign, "logout")
            login(sign, "joel")
            assert desk(sign)["actor"] == "Joel"
            click(original, "save")
            original.get_by_text("Your owner session changed", exact=True).wait_for()
            assert desk(sign)["version"] == initial["version"]
            assert desk(sign)["draft"] == initial["draft"]
            assert original.locator("[data-act=save]").is_visible()
            click(original, "resumeSession")
            original.get_by_text("Your owner session changed", exact=True).wait_for()
            assert desk(sign)["version"] == initial["version"]
            for width in (320, 390, 768, 1440):
                original.set_viewport_size({"width": width, "height": 860})
                assert original.evaluate("document.querySelector('#pop').scrollWidth <= document.querySelector('#pop').clientWidth + 1")
            click(sign, "logout")
            login(sign, "dene")
            click(original, "resumeSession")
            original.wait_for_selector("#pop", state="hidden")
            assert desk(sign)["version"] == initial["version"]
            save(original)
            current = desk(sign)
            assert current["history"][0]["actor"] == "Dene"
            assert current["draft"]["artists"][0]["city"] == "Synthetic unsaved edit"
            print("PASS same-browser owner switch blocked; same-owner resume and explicit save")

            # Expired session, while the user still has an open editor.
            click(original, "go", "artists")
            click(original, "edit", b["id"])
            original.fill("[name=city]", "Unsaved editor value")
            click(sign, "logout")
            click(original, "save")
            original.get_by_text("Check your session", exact=True).wait_for()
            assert original.locator("[name=city]").input_value() == "Unsaved editor value"
            click(original, "resumeSession")
            original.get_by_text("Check your session", exact=True).wait_for()
            # Another owner edits the draft in a different browser context.
            other = page(browser.new_context(viewport={"width": 1440, "height": 860}))
            login(other, "joel")
            bulk(other, c["name"], "Concurrent private edit")
            save(other)
            login(sign, "dene")
            click(original, "resumeSession")
            original.wait_for_selector("#pop", state="hidden")
            assert original.locator("[name=city]").input_value() == "Unsaved editor value"
            click(original, "save")
            original.wait_for_selector("[data-act=compareDraft]")
            click(original, "compareDraft")
            original.wait_for_selector("#resolveDraft")
            assert original.locator("fieldset.resolve").count() == 0
            click(original, "combine")
            original.wait_for_selector("#pop", state="hidden")
            save(original)
            saved = desk(sign)
            assert saved["draft"]["artists"][1]["city"] == "Unsaved editor value"
            assert saved["draft"]["artists"][2]["city"] == "Concurrent private edit"
            assert saved["history"][0]["actor"] == "Dene"
            assert original.request.get(site + "/api/lineup").json() == feed
            assert not errors, errors
            print("PASS expired session, editor retained, concurrent version reconciled, guest feed unchanged")

            # A local portrait is not part of a downloaded working draft until
            # it has been uploaded and applied. Resume must not upload it.
            click(original, "go", "artists")
            click(original, "edit", a["id"])
            png = original.evaluate("""() => {
                const c=document.createElement('canvas');c.width=c.height=64;
                const x=c.getContext('2d');x.fillStyle='#aaa';x.fillRect(0,0,64,64);
                return c.toDataURL('image/png').split(',')[1]
            }""")
            original.set_input_files("#file", {"name": "synthetic.png", "mimeType": "image/png",
                                                "buffer": base64.b64decode(png)})
            original.wait_for_selector("#portraitSample:visible")
            original.fill("[name=credit]", "Synthetic portrait credit")
            click(sign, "logout")
            click(original, "save")
            original.get_by_text("Check your session", exact=True).wait_for()
            assert "does not include unapplied changes" in original.inner_text("#pop")
            login(sign, "dene")
            click(original, "resumeSession")
            original.wait_for_selector("#pop", state="hidden")
            assert desk(sign)["version"] == saved["version"]
            assert not desk(sign)["draft"]["artists"][0]["photo"]
            assert original.input_value("[name=credit]") == "Synthetic portrait credit"
            save(original)
            portrait = desk(sign)
            assert portrait["draft"]["artists"][0]["photo"]
            assert portrait["draft"]["artists"][0]["credit"] == "Synthetic portrait credit"
            assert not portrait["draft"]["artists"][0]["photoOK"]
            assert original.request.get(site + "/api/lineup").json() == feed
            print("PASS unuploaded portrait preserved; resume does not upload or save")

            # Explicitly switching a clean tab is still possible; the guard
            # does not make an owner sign out of other authorised sessions.
            click(sign, "logout")
            login(sign, "joel")
            click(original, "refresh")
            original.get_by_text("Your owner session changed", exact=True).wait_for()
            click(original, "reload")
            original.wait_for_selector("#pop", state="hidden")
            assert "Joel" in original.inner_text("aside")
            assert desk(sign)["version"] == portrait["version"]
            assert original.request.get(site + "/api/lineup").json() == feed
            assert not errors, errors
            print("PASS explicit clean-tab owner switch and no public changes")
        finally:
            browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
