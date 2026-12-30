"""Shared synthetic guest timetable. Never use as a public release."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import json

ROOT = Path('dist').resolve()
HOME = 'https://showdown.test/lineup/'
EVENT = json.loads((ROOT / 'event.json').read_text(encoding='utf-8'))
UTC = timezone.utc
# Synthetic slot 21 spans 23:55 Saturday to 00:10 Sunday in Melbourne.
CROSSING = datetime(2027, 1, 23, 12, 55, tzinfo=UTC)


def iso(value):
    return value.isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def schedule(revision, shift=0):
    acts = []
    for n in range(25):
        start = CROSSING + timedelta(minutes=(n - 21) * 19 + shift)
        acts.append(dict(id=f'fixture-{n}', name=f'Fixture {n}', round=1 + n // 5,
                         start=iso(start), end=iso(start + timedelta(minutes=15))))
    return dict(schema=1, event=EVENT['slug'], revision=revision, stage='times',
                notice='', publishedAt='2026-12-01T00:00:00.000Z', artists=acts)
