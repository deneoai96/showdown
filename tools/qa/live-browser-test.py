"""Offline checks for the live browser verifier's network boundary."""
import base64
import hashlib
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('live_browser', Path(__file__).with_name('live-browser.py'))
live = importlib.util.module_from_spec(spec)
spec.loader.exec_module(live)


class LiveBrowserSafety(unittest.TestCase):
    def test_exact_host_method_and_public_routes_only(self):
        host = live.HOSTS[0]
        with patch.object(live, 'IDS', ['fixture-id']):
            for path in ('/', '/event.json', '/lineup.json', '/api/lineup',
                         '/lineup/?artist=fixture-id', '/screen/',
                         '/site.js?v=' + 'a' * 16, '/assets/crest.png',
                         '/api/portrait?id=' + 'a' * 64,
                         '/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js'):
                self.assertTrue(live.permitted(host, host + path, 'GET'), path)
                for method in ('POST', 'PUT', 'DELETE', 'HEAD'):
                    self.assertFalse(live.permitted(host, host + path, method))
            for url in (host + '/admin/', host + '/api/backstage', host + '/api/interest',
                        host + '/tickets', host + '/directions', host + '/api/portrait?id=fixture',
                        host + '/lineup/?artist=fixture-id&contact=fixture',
                        host + '/cdn-cgi/challenge-platform/fixture.js',
                        host + '.fixture.test/api/lineup', 'https://fixture.test/',
                        live.HOSTS[1] + '/event.json', host.replace('https:', 'http:') + '/'):
                self.assertFalse(live.permitted(host, url, 'GET'), url)
            self.assertFalse(live.permitted('https://fixture.test', 'https://fixture.test/', 'GET'))

    def test_portrait_identity_matches_upload_text(self):
        # Independent synthetic vectors for sha(b.jpeg) in backstage/server.js.
        # Exercise every padding case. Chrome checks actual decoding separately.
        for middle, encoded in [(b'', b'/9j//9k='), (b'x', b'/9j/eP/Z'), (b'xx', b'/9j/eHj/2Q==')]:
            with self.subTest(encoded=encoded):
                body = b'\xff\xd8\xff' + middle + b'\xff\xd9'
                prefix = live.HOSTS[0] + '/api/portrait?id='
                url = prefix + hashlib.sha256(encoded).hexdigest()
                self.assertTrue(live.portrait_matches(url, 'image/jpeg', body))
                self.assertTrue(live.portrait_matches(url, 'IMAGE/JPEG; charset=binary', body))
                self.assertFalse(live.portrait_matches(url, 'image/jpeg', body[:-2] + b'y\xff\xd9'))
                self.assertFalse(live.portrait_matches(url, 'text/html', body))
                raw_url = prefix + hashlib.sha256(body).hexdigest()
                self.assertFalse(live.portrait_matches(raw_url, 'image/jpeg', body))

    def test_portrait_rejects_invalid_body_even_with_matching_id(self):
        for body in (b'', b'not a JPEG', b'\xff\xd8\xffbad', b'bad\xff\xd9',
                     b'\xff\xd8\xff' + b'x' * 219996 + b'\xff\xd9'):
            digest = hashlib.sha256(base64.b64encode(body)).hexdigest()
            url = live.HOSTS[0] + '/api/portrait?id=' + digest
            self.assertFalse(live.portrait_matches(url, 'image/jpeg', body))


if __name__ == '__main__':
    unittest.main()
