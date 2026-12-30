"""Two-owner artist reply reconciliation. Local, synthetic rehearsal only."""
import os
import socket
import subprocess

from playwright.sync_api import expect, sync_playwright


def verify(browser, site):
    errors = []

    def page():
        p = browser.new_context(viewport={"width": 390, "height": 860},
                                service_workers="block", reduced_motion="reduce").new_page()
        p.set_default_timeout(7000)
        p.route("**/*", lambda route: route.continue_() if route.request.url.startswith(site + "/") else route.abort())
        p.on("pageerror", lambda error: errors.append(str(error)))
        return p

    def act(p, key, value=None):
        selector = f'[data-act="{key}"]' + (f'[data-val="{value}"]' if value else "")
        p.locator(selector + ":visible").first.click()

    def login(p, owner):
        p.goto(site + "/admin/")
        p.fill("[name=email]", owner + "@example.invalid")
        p.click("#access [type=submit]")
        p.wait_for_selector("[name=code]")
        p.click("#access [type=submit]")
        p.wait_for_selector(".hero")

    def call(p, action, **data):
        response = p.request.post(site + "/api/backstage", headers={"Origin": site},
                                  data={"action": action, **data})
        assert response.status == 200, response.json()
        return response.json()

    def photo(p, shade):
        jpeg = p.evaluate("""shade => {
            const c=document.createElement('canvas');c.width=c.height=128;
            const x=c.getContext('2d');x.fillStyle=shade;x.fillRect(0,0,128,128);
            return c.toDataURL('image/jpeg').split(',')[1]
        }""", shade)
        return call(p, "upload", jpeg=jpeg)["id"]

    dene, joel, artist = page(), page(), page()
    login(dene, "dene")
    login(joel, "joel")
    feed = dene.request.get(site + "/api/lineup").json()
    desk = call(dene, "load")
    a = desk["draft"]["artists"][0]
    aid = a["id"]
    old_website = a["website"]
    old_photo, new_photo = photo(dene, "#777777"), photo(joel, "#222222")
    a.update(city="Original city", bio="Original bio", credit="Original credit", photo=old_photo,
             nameOK=True, profileOK=True, photoOK=True, notes="Private notes", owner="Joel",
             round=2, start=425, end=440, locked=True)
    seeded = call(dene, "save", version=desk["version"], draft=desk["draft"])
    invitation = call(dene, "invite", artist=aid, version=seeded["version"])
    artist.goto(site + "/admin/#review=" + invitation["secret"])
    expect(artist.locator("[name=city]")).to_have_value("Original city")
    assert "Private notes" not in artist.inner_text("body")
    invitation["draft"]["artists"][0].update(city="Saved city", bio="Saved bio", photo=new_photo,
                                               credit="New image credit")
    call(joel, "save", version=invitation["version"], draft=invitation["draft"])
    artist.fill("[name=city]", "Artist city")
    artist.fill("[name=listen]", "Artist listening note")
    artist.fill("[name=website]", "https://example.invalid/")
    artist.fill("[name=credit]", "Credit for original photo")
    artist.check("[name=approve]")
    act(artist, "submitArtist")
    artist.get_by_text("Details received").wait_for()

    def review():
        act(dene, "refresh")
        act(dene, "go", "artists")
        act(dene, "edit", aid)
        act(dene, "suggestion")
        dene.wait_for_selector("#resolveReply")

    def choices():
        dene.check('[name=reply-city][value=saved]')
        dene.check('[name=reply-portrait][value=saved]')
        dene.check('[name=reply-website][value=saved]')
        expect(dene.locator('[name=reply-listen][value=artist]')).to_be_checked()
        expect(dene.locator('#replyOutcome')).to_contain_text('Profile approval')

    review()
    assert dene.locator('#resolveReply fieldset').count() == 4
    expect(dene.locator('[data-reply-field=bio]')).to_contain_text('Organiser-only edit')
    expect(dene.locator('[data-reply-field=portrait]')).to_contain_text('New image credit')
    for key in ('city', 'portrait'):
        assert dene.locator(f'[name=reply-{key}]:checked').count() == 0
    for width in (320, 390, 768, 1440):
        dene.set_viewport_size({"width": width, "height": 860})
        assert dene.evaluate("document.querySelector('#pop').scrollWidth <= document.querySelector('#pop').clientWidth + 1")
    before = call(joel, "load")
    act(dene, "accept")
    expect(dene.locator('#resolveReply')).to_be_visible()
    assert call(joel, "load")["version"] == before["version"]
    choices()
    # A new organiser write between preview and acceptance must block the old choices.
    before["draft"]["artists"][0]["notes"] = "Later organiser notes"
    latest = call(joel, "save", version=before["version"], draft=before["draft"])
    act(dene, "accept")
    dene.get_by_text('Saved draft changed', exact=True).wait_for()
    assert call(joel, "load")["version"] == latest["version"]
    act(dene, "reload")
    dene.wait_for_selector('#pop', state='hidden')
    review()
    choices()
    act(dene, "accept")
    dene.wait_for_selector('#pop', state='hidden')
    expect(dene.locator('[name=listen]')).to_have_value('Artist listening note')
    result = call(joel, "load")
    a = result["draft"]["artists"][0]
    for key, value in dict(city="Saved city", bio="Saved bio", photo=new_photo, credit="New image credit",
                           listen="Artist listening note", website=old_website, notes="Later organiser notes",
                           owner="Joel", round=2, start=425, end=440, locked=True,
                           nameOK=True, profileOK=False, photoOK=True).items():
        assert a[key] == value, (key, a[key], value)
    assert not result["invites"]
    assert result["draft"]["artists"][1:] == latest["draft"]["artists"][1:]
    assert dene.request.get(site + "/api/lineup").json() == feed
    assert not errors, errors
    print('PASS original/saved/reply review, required choices, atomic portrait credit, stale-version protection, approvals, privacy and four viewport widths')


if __name__ == '__main__':
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = str(sock.getsockname()[1])
    site = 'http://127.0.0.1:' + port
    server = subprocess.Popen(['node', 'tools/rehearse.mjs'], stdout=subprocess.PIPE,
                              env={**os.environ, 'PORT': port})
    try:
        assert site + '/admin/' in server.stdout.readline().decode()
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
            try:
                verify(browser, site)
            finally:
                browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)
