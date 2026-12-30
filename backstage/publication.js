import {decodeLineup} from '../public/lineup/release.js';
import {melbourne} from '../scripts/event.mjs';
import {ids, initialRevision} from './seed.js';

const roster = new Set(ids);
const top = new Set(['schema','event','revision','publishedAt','stage','notice','artists','releasedRounds']);
const card = new Set(['id','name','genres','city','bio','listen','photo','credit','instagram',
  'soundcloud','spotify','website','round','start','end']);

// Apply the same contract to the deploy check, public feeds and portrait access.
// The decoder ignores unknown fields for forward compatibility, but the server
// must never return unexpected stored data (for example, a private draft).
export function parsePublication(source) {
  const raw = JSON.parse(source);
  const decoded = decodeLineup(raw, melbourne);
  if (decoded.revision < initialRevision || Object.keys(raw).some(k => !top.has(k))) {
    throw Error('Invalid public release');
  }
  const validated = new Map(decoded.artists.map(a => [a.id, a]));
  for (const artist of raw.artists) {
    if (!roster.has(artist.id) || Object.keys(artist).some(k => !card.has(k))) {
      throw Error('Invalid public artist');
    }
    const clean = validated.get(artist.id);
    for (const field of ['photo','instagram','soundcloud','spotify','website']) {
      if (Object.hasOwn(artist, field) && (!clean[field] || typeof artist[field] !== 'string')) {
        throw Error('Invalid public link');
      }
    }
  }
  return raw;
}
