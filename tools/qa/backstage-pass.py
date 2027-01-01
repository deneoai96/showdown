"""Run from the root of a disposable SHOWDOWN checkout. No live checks or releases.

Needs Node >=22.13, Python 3.11 with Playwright, Chromium, Pillow and PyMuPDF.
QA_TOOLS and QA_POSTGRES must point to local Miniflare/Wrangler and PGlite
package directories respectively. See tools/qa/worker.mjs and postgres.mjs.
"""
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone

# Never glob executables in tools/qa. live-browser.py must stay a separate opt-in.
CHECKS = """
activity-filters activity admin-bundle artist-link-retry artist-portrait-integrity artist-reply-merge artist-reply-portrait artist-reply-receipt
artist-review-flow artist-unsent backup-recovery browser bulk-selection bulk
calendar checkout draft-recovery draft-save-recovery editor-inflight feed-revision fit-review
live-browser-test owner-request-recovery owner-startup-retry owner-verified-binding owner-verify-recovery
permissions portable portrait-batch portrait-preview-load portrait-read-retry portrait-replace portrait-upload-receipt
preflight-integrity print-schedule private-crew-sheet profile-import-browser publication-recovery release-links review-navigation review-queues round-review
schedule-controls screen-recovery search selected-profile-release selected-profile-restore
session-recovery spotlight withdrawal workspace-integrity
""".split()


def now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def git(*args):
    return subprocess.check_output(['git', *args], text=True).strip()


def plan():
    tests = sorted(str(f) for f in Path('scripts').glob('*.test.mjs'))
    if not tests:
        raise SystemExit('Missing unit tests. Run from the SHOWDOWN repository root.')
    yield 'runner', [sys.executable, '-X', 'utf8', 'tools/qa/backstage-pass-test.py'], []
    yield 'unit', ['node', '--test', *tests], []
    yield 'import-unit', ['node', '--test', 'tools/qa/profile-import.mjs'], []
    yield 'rehearsal', ['node', 'scripts/build.mjs', '--rehearsal'], []
    yield 'portable-build', ['node', 'tools/portable.mjs'], ['rehearsal']
    for name in CHECKS:
        needs = ['portable-build'] if name == 'portable' else ['rehearsal']
        if name == 'live-browser-test':
            needs = []
        yield name, [sys.executable, '-X', 'utf8', 'tools/qa/' + name + '.py'], needs
    yield 'postgres', ['node', 'tools/qa/postgres.mjs'], []
    for backend in ('d1', 'postgres'):
        yield 'worker-' + backend, ['node', 'tools/qa/worker.mjs', '--homepage'], ['rehearsal']
    yield 'release-fixture', ['node', 'tools/qa/release-fixture.mjs', '--deployed'], ['rehearsal']


def run(name, command, logfile, timeout=300):
    # Only pass local runtime settings through to fixtures. Do not inherit
    # provider credentials, production URLs or owner aliases from the shell.
    keys = {'PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'COMSPEC', 'WINDIR',
            'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TMP', 'TEMP',
            'TMPDIR', 'LANG', 'LC_ALL', 'PYTHONPATH', 'CHROMIUM_PATH',
            'PLAYWRIGHT_BROWSERS_PATH', 'QA_TOOLS', 'QA_POSTGRES'}
    env = {k: v for k, v in os.environ.items() if k.upper() in keys}
    env.update(PYTHON=sys.executable, PYTHONUTF8='1', WRANGLER_SEND_METRICS='false',
               NO_PROXY='localhost,127.0.0.1,::1')
    if name == 'worker-d1':
        env.pop('QA_POSTGRES', None)
    if name == 'worker-postgres':
        env.setdefault('QA_POSTGRES', str(Path('.wrangler/pg').resolve()))
    with logfile.open('wb') as log:
        try:
            proc = subprocess.Popen(command, env=env, stdout=log, stderr=subprocess.STDOUT,
                                    stdin=subprocess.DEVNULL, start_new_session=os.name != 'nt')
        except OSError as exc:
            log.write(str(exc).encode())
            return 'unavailable'
        try:
            code = proc.wait(timeout)
        except (subprocess.TimeoutExpired, KeyboardInterrupt) as exc:
            if os.name == 'nt':
                subprocess.run(['taskkill', '/PID', str(proc.pid), '/T', '/F'],
                               stdout=log, stderr=subprocess.STDOUT)
            else:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            proc.wait(10)
            if isinstance(exc, KeyboardInterrupt):
                raise
            return 'timeout'
        return 'passed' if code == 0 else 'failed'


def execute(jobs, out, report):
    checks = report['checks'] = {name: {'status': 'pending'} for name, _, _ in jobs}

    def save():
        temp = out / 'report.tmp'
        temp.write_text(json.dumps(report, indent=2) + '\n', encoding='utf8')
        temp.replace(out / 'report.json')

    save()
    for name, command, needs in jobs:
        row = checks[name]
        missing = [n for n in needs if checks[n]['status'] != 'passed']
        if missing:
            row.update(status='blocked', dependencies=missing)
        else:
            row.update(status='running', started=now(), log=name + '.log')
            save()
            started = time.monotonic()
            status = run(name, command, out / row['log'])
            row.update(status=status, seconds=round(time.monotonic() - started, 2))
        print(name, row['status'], flush=True)
        save()
    report['ended'] = now()
    report['passed'] = sum(row['status'] == 'passed' for row in checks.values())
    save()
    print(report['passed'], '/', len(checks), 'offline checks passed')
    return int(report['passed'] != len(checks))


def main():
    jobs = list(plan())
    root = Path('.wrangler/backstage-passes')
    root.mkdir(parents=True, exist_ok=True)
    lock = root / 'running'
    try:
        lock.mkdir()
    except FileExistsError:
        raise SystemExit('Checkout busy. Check for an interrupted pass before clearing ' + str(lock))
    try:
        out = Path(tempfile.mkdtemp(prefix=time.strftime('%Y%m%d-%H%M%S-'), dir=root))
        print(out / 'report.json', flush=True)
        return execute(jobs, out, dict(mode='offline', started=now(), head=git('rev-parse', 'HEAD'),
                                       dirty=bool(git('status', '--porcelain'))))
    finally:
        lock.rmdir()


if __name__ == '__main__':
    sys.exit(main())
