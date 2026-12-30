"""A missing edge asset must not start an incompatible or partially loaded desk."""
from playwright.sync_api import sync_playwright
import os, subprocess, re

server = subprocess.Popen(['node', 'tools/rehearse.mjs'],
    env={**os.environ, 'PORT': '4281'}, stdout=subprocess.PIPE)
site = 'http://127.0.0.1:4281'
try:
    print(server.stdout.readline().decode().strip())
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),
            args=['--no-proxy-server'])
        ctx = browser.new_context(viewport={'width': 390, 'height': 844})
        page = ctx.new_page()
        requests = []
        page.on('request', lambda request: requests.append(request.url))
        asset = re.compile(r'/admin/bundles/[a-f0-9]{64}/admin/recovery\.js$')
        page.route(asset, lambda route: route.fulfill(status=200,
            content_type='text/html', body='<!doctype html><title>Missing asset</title>'))
        page.goto(site+'/admin/')
        page.get_by_role('button', name='Try again').wait_for()
        assert 'could not finish loading' in page.locator('#boot-status').inner_text()
        assert not any('/api/backstage' in url for url in requests), requests
        assert not any(url.endswith('/admin/recovery.js') and '/bundles/' not in url for url in requests)
        page.unroute(asset)
        page.get_by_role('button', name='Try again').click()
        page.wait_for_selector('[name=email]')
        versioned = [u for u in requests if '/admin/bundles/' in u]
        assert len({re.search(r'/bundles/([a-f0-9]{64})/', u)[1] for u in versioned}) == 1
        assert not page.locator('#backstage-boot').count()
        # A missing loader cannot install the retry handler. The static shell
        # still explains how to refresh, and the private fragment is not lost.
        loader = re.compile(r'/admin/bundles/[a-f0-9]{64}/admin/start\.js$')
        page.route(loader, lambda route: route.fulfill(status=404, body='missing'))
        page.goto(site+'/admin/?fixture=1#review=synthetic-fixture')
        assert page.get_by_text('refresh with your browser', exact=False).is_visible()
        assert page.url.endswith('#review=synthetic-fixture')
        assert not page.locator('#boot-retry').is_visible()
        browser.close()
        print('PASS content-pinned Backstage loading, missing-module retry, missing-loader fallback and private-link preservation')
finally:
    server.terminate()
    server.wait(timeout=10)
