"""Synthetic Chrome checks for private activity filters."""
import os
import subprocess
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

site = 'http://127.0.0.1:4275'
server = subprocess.Popen(['node', 'tools/rehearse.mjs'],
                          env={**os.environ, 'PORT': '4275'}, stdout=subprocess.PIPE)
try:
    assert site in server.stdout.readline().decode()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        page = browser.new_page(viewport={'width': 390, 'height': 820},
                                reduced_motion='reduce')
        page.route('**/*', lambda route: route.continue_() if
                   urlsplit(route.request.url).netloc == '127.0.0.1:4275' else route.abort())
        page.set_default_timeout(6000)
        page.goto(site + '/admin/')
        page.wait_for_selector('[name=email]')
        page.click('#access [type=submit]')
        page.wait_for_selector('[name=code]')
        page.click('#access [type=submit]')
        page.wait_for_selector('.hero')
        expect(page.locator('.dashboard-hero')).to_contain_text('Organiser command centre')
        expect(page.locator('.dashboard-hero')).to_contain_text('Make the next move.')
        expect(page.locator('.dash-metric')).to_have_count(4)
        expect(page.locator('.readiness-row')).to_have_count(5)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        page.locator('nav [data-act=go][data-val=history]').click()
        page.wait_for_selector('#activitySearch')
        expect(page.locator('#activityCount')).to_contain_text('of')
        page.fill('#activitySearch', 'imported')
        expect(page.locator('#activityRows')).to_contain_text('No activity matches')
        page.select_option('#activityKind', 'releases')
        expect(page.locator('#activityKind')).to_have_value('releases')
        page.click('[data-act=clearActivity]')
        expect(page.locator('#activitySearch')).to_have_value('')
        expect(page.locator('#activityKind')).to_have_value('')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        print('PASS activity search, type filter, clear action and mobile fit')
        page.set_viewport_size({'width': 1280, 'height': 900})
        page.locator('nav [data-act=go][data-val=home]').click()
        page.wait_for_selector('.dashboard-hero')
        expect(page.locator('.dashboard-hero')).to_contain_text('Public release')
        expect(page.locator('.dashboard-foot')).to_contain_text('Recent activity')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        print('PASS command centre metrics, readiness queue and desktop fit')
        browser.close()
finally:
    server.terminate()
    server.wait()
