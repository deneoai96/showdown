"""Exercise the offline runner with tiny synthetic child processes."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('runner', Path(__file__).with_name('backstage-pass.py'))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class RunnerTest(unittest.TestCase):
    def test_offline_scope(self):
        jobs = list(runner.plan())
        names = [name for name, _, _ in jobs]
        self.assertEqual(len(set(names)), len(names))
        for i, (_, cmd, deps) in enumerate(jobs):
            self.assertTrue(set(deps) <= set(names[:i]))
            self.assertFalse(any(x.endswith(('/live-browser.py', '/check-live.mjs')) for x in cmd))
            if cmd[0] == sys.executable:
                self.assertTrue(Path(cmd[-1]).is_file(), cmd[-1])

    def test_failure_blocks_only_dependants(self):
        with tempfile.TemporaryDirectory() as d, contextlib.redirect_stdout(io.StringIO()):
            out = Path(d)
            jobs = [('build', [sys.executable, '-c', 'raise SystemExit(2)'], []),
                    ('dependent', [sys.executable, '-c', 'pass'], ['build']),
                    ('independent', [sys.executable, '-c', 'print("ok")'], [])]
            self.assertEqual(runner.execute(jobs, out, {}), 1)
            data = json.loads((out / 'report.json').read_text())
            self.assertEqual(data['passed'], 1)
            self.assertEqual([row['status'] for row in data['checks'].values()],
                             ['failed', 'blocked', 'passed'])
            self.assertFalse((out / 'dependent.log').exists())
            self.assertEqual((out / 'independent.log').read_text().strip(), 'ok')

    def test_unavailable_and_timeout(self):
        with tempfile.TemporaryDirectory() as d:
            log = Path(d) / 'out.log'
            self.assertEqual(runner.run('test', [str(Path(d) / 'missing')], log), 'unavailable')
            pause = [sys.executable, '-c', 'import time; time.sleep(10)']
            self.assertEqual(runner.run('test', pause, log, timeout=0.3), 'timeout')

    def test_environment_and_backend_isolation(self):
        with tempfile.TemporaryDirectory() as d, patch.dict(os.environ, {
                'TEST_ALIASES': 'ignore', 'SUPABASE_URL': 'ignore',
                'QA_POSTGRES': 'fixture', 'CLOUDFLARE_API_TOKEN': 'ignore'}):
            log = Path(d) / 'out.log'
            for name, expected in [('worker-d1', None), ('worker-postgres', 'fixture')]:
                cmd = [sys.executable, '-c',
                       'import os; assert not set(os.environ).intersection('
                       '["TEST_ALIASES","SUPABASE_URL","CLOUDFLARE_API_TOKEN"]); '
                       f'assert os.getenv("QA_POSTGRES") == {expected!r}']
                self.assertEqual(runner.run(name, cmd, log), 'passed')


if __name__ == '__main__':
    unittest.main()
