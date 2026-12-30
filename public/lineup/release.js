// Only expose the fields the guest UI understands. Never infer an artist link or set time.
export const edition = 'melbourne-2027';
export const site = 'https://showdownaus.com';
export const tickets = 'https://ra.co/events/2581346';
export const profileLink = id => site + '/lineup/?artist=' + encodeURIComponent(id);

function check(condition) {
  if (!condition) throw new TypeError('Invalid SHOWDOWN release');
}

function text(value, limit = 4096) {
  return typeof value === 'string' && value.length <= limit &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value);
}

function line(value, limit = 179) {
  return text(value, limit) && value.trim() && !/[\r\n\t\u2028\u2029]/.test(value);
}

function instant(value) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value) ||
      !Number.isFinite(Date.parse(value))) return false;
  const day = value.slice(0, 10);
  const midnight = new Date(day + 'T00:00:00Z');
  return Number.isFinite(+midnight) && midnight.toISOString().startsWith(day);
}

function utc(value) {
  return instant(value) && new Date(value).toISOString() === value;
}

export function decodeEvent(raw) {
  check(raw?.slug === edition);
  if (raw.published === false) return null;
  const {slug, city, venue, address, starts_at, ends_at, ticket_url, contestant_count, round_count, published} = raw;
  check(published === true && ticket_url === tickets && contestant_count === 25 && round_count === 5);
  check([city, venue, address].every(s => line(s) && !s.includes('—')));
  check(instant(starts_at) && instant(ends_at) && Date.parse(starts_at) < Date.parse(ends_at));
  return {slug, city, venue, address, starts_at, ends_at, ticket_url, contestant_count, round_count, published};
}

const allowed = {
  soundcloud: ['soundcloud.com', 'www.soundcloud.com'],
  spotify: ['open.spotify.com'],
  website: null
};

// Match the homepage's direct profiles only. Check the published string before
// URL parsing can collapse paths such as /a/../b/ into an apparent handle.
const instagramProfile = /^https:\/\/www\.instagram\.com\/(?!.*\.\.)([a-z0-9_](?:[a-z0-9_.]{0,28}[a-z0-9_])?)\/$/;
const reserved = new Set(['accounts','direct','explore','p','reel','reels','stories','tv',
  'discover','search','stream','you','upload','settings','charts','messages','pages']);

function instagramHandle(url) {
  const handle = typeof url === 'string' && instagramProfile.exec(url)?.[1];
  return handle && !reserved.has(handle) ? handle : '';
}

export const normalise = s => s.normalize('NFKD').replace(/\p{Mark}/gu, '').toLocaleLowerCase('en-AU').trim();
const compact = s => s.replace(/[^\p{L}\p{N}]/gu, '');

// Build once per decoded release. Never index notes, bios or unrelated URLs.
export function createArtistSearch(artists) {
  const rows = artists.map(dj => {
    const handle = instagramHandle(dj.instagram);
    return {
      dj, handle, alias: compact(handle), name: compact(normalise(dj.name)),
      text: normalise([dj.name, dj.genres, dj.city].join(' '))
    };
  });
  return input => {
    const raw = input.trim().toLowerCase();
    if (raw.startsWith('@')) {
      const prefix = raw.slice(1);
      return rows.filter(row => row.handle && row.handle.startsWith(prefix)).map(row => row.dj);
    }
    const query = normalise(input);
    const key = compact(query);
    const terms = query.split(/\s+/);
    return rows.filter(row => row.name.includes(key) || row.alias.includes(key) ||
      terms.every(term => row.text.includes(term))).map(row => row.dj);
  };
}

// Optional links can disappear without affecting the artist's place in the lineup.
function link(kind, value) {
  if (!text(value, 400) || !value.startsWith('https://') || /[\s\\]/.test(value)) return '';
  try {
    const url = new URL(value);
    if (url.username || url.password || url.port || !url.hostname.includes('.') ||
        /^([0-9.]+|.*\.local)$/.test(url.hostname) || url.protocol !== 'https:' || (allowed[kind] && !allowed[kind].includes(url.hostname))) return '';
    return url.href;
  } catch {
    return '';
  }
}

function artist(raw, stage, listing, releasedRounds) {
  check(typeof raw?.id === 'string' && /^[a-z0-9-]{1,64}$/.test(raw.id) && line(raw.name, 70));
  const dj = {id: raw.id, name: raw.name.trim()};
  for (const [key, limit] of Object.entries({genres: 120, city: 80, bio: 900, listen: 240, credit: 120})) {
    if (raw[key] !== undefined) check(text(raw[key], limit));
    dj[key] = raw[key]?.trim() || '';
  }
  dj.instagram = instagramHandle(raw.instagram) ? raw.instagram : '';
  for (const key of Object.keys(allowed)) dj[key] = link(key, raw[key]);
  // Do not let a photo URL jump origins or request an arbitrary same-origin path.
  dj.photo = text(raw.photo) && /^https:\/\/showdownaus\.com\/api\/portrait\?id=[0-9a-f]{64}$/.test(raw.photo)
    ? raw.photo : '';

  if (Object.hasOwn(raw, 'round')) {
    check(releasedRounds.includes(raw.round));
    dj.round = raw.round;
  } else check(stage !== 'times');
  if (stage === 'times') {
    check(utc(raw.start) && utc(raw.end) && raw.start < raw.end);
    check(Date.parse(raw.start) >= Date.parse(listing.starts_at) && Date.parse(raw.end) <= Date.parse(listing.ends_at));
    dj.start = raw.start;
    dj.end = raw.end;
  } else check(!Object.hasOwn(raw, 'start') && !Object.hasOwn(raw, 'end'));
  return dj;
}

export function decodeLineup(raw, listing) {
  check(raw?.schema === 1 && raw.event === edition);
  const {schema, event, revision, publishedAt, stage, notice} = raw;
  check(Number.isSafeInteger(revision) && revision >= 0 && Array.isArray(raw.artists) && text(notice, 280));
  check(utc(publishedAt));
  if (Object.hasOwn(raw, 'eventWithdrawn')) check(stage === 'hidden' && typeof raw.eventWithdrawn === 'boolean');
  // Older complete releases omit releasedRounds. An explicit subset is valid
  // only for round announcements, and each listed round still needs five acts.
  let releasedRounds = stage === 'rounds' || stage === 'times' ? [1, 2, 3, 4, 5] : [];
  if (Object.hasOwn(raw, 'releasedRounds')) {
    const value = raw.releasedRounds;
    check(stage === 'rounds' && Array.isArray(value) && value.length > 0 && value.length <= 5);
    check(new Set(value).size === value.length && value.every(n => Number.isInteger(n) && n >= 1 && n <= 5));
    releasedRounds = [...value].sort((a, b) => a - b);
  }
  const result = {schema, event, revision, publishedAt, stage, notice, releasedRounds, artists: []};
  if (stage === 'hidden') {
    check(raw.artists.length === 0 && notice === '');
    return result;
  }
  check(['lineup', 'rounds', 'times'].includes(stage) && revision > 0 && raw.artists.length === 25);
  const artists = raw.artists.map(a => artist(a, stage, listing, releasedRounds));
  check(new Set(artists.map(a => a.id)).size === artists.length);
  // A shared destination cannot identify either artist. Keep both cards.
  const counts = new Map();
  for (const {instagram} of artists) if (instagram) counts.set(instagram, (counts.get(instagram) || 0) + 1);
  for (const dj of artists) if (counts.get(dj.instagram) > 1) dj.instagram = '';
  for (const n of releasedRounds) check(artists.filter(a => a.round === n).length === 5);
  if (stage === 'times') {
    artists.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    for (let i = 1; i < artists.length; i++) {
      check(artists[i].start >= artists[i - 1].end && artists[i].round >= artists[i - 1].round);
    }
  } else {
    const alpha = new Intl.Collator('en-AU', {numeric: true, sensitivity: 'base'});
    artists.sort((a, b) => alpha.compare(a.name, b.name) || a.id.localeCompare(b.id));
  }
  result.artists = artists;
  return result;
}

function escapeField(value) {
  return value.replace(/[\\,;]/g, char => '\\' + char).replace(/\r\n?|\n/g, '\\n');
}

// Fold calendar lines at 75 octets without splitting a Unicode code point.
const encoder = new TextEncoder();
function fold(line) {
  let result = '', width = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (width + bytes > 75) {
      result += '\r\n ';
      width = 1;
    }
    result += char;
    width += bytes;
  }
  return result;
}

function stamp(iso) {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export const alarmLeadMs = 10 * 60 * 1000;

// Stable UID per appearance so a correction never takes over another DJ's alarm.
export function calendar(artists, listing, revision, now = Date.now()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SHOWDOWN Australia//My Night//EN', 'CALSCALE:GREGORIAN'];
  check(artists.length && Number.isSafeInteger(revision) && revision > 0);
  check(Number.isFinite(now) && new Set(artists.map(a => a.id)).size === artists.length);
  for (const dj of artists) {
    check(Date.parse(dj.start) > now && Date.parse(dj.start) >= Date.parse(listing.starts_at) &&
      Date.parse(dj.end) <= Date.parse(listing.ends_at));
    check(utc(dj.start) && utc(dj.end) && dj.start < dj.end && /^[a-z0-9-]{1,64}$/.test(dj.id));
    lines.push('BEGIN:VEVENT', 'UID:' + edition + '-' + dj.id + '@showdownaus.com', 'SEQUENCE:' + revision,
      'DTSTAMP:' + stamp(now), 'DTSTART:' + stamp(dj.start), 'DTEND:' + stamp(dj.end),
      'SUMMARY:' + escapeField(dj.name + ' at SHOWDOWN'),
      'LOCATION:' + escapeField(listing.venue + ', ' + listing.address + ', Australia'),
      'URL:' + profileLink(dj.id));
    if (Date.parse(dj.start) - now > alarmLeadMs) {
      lines.push('BEGIN:VALARM', 'TRIGGER:-PT10M', 'ACTION:DISPLAY',
        'DESCRIPTION:' + escapeField(dj.name + ' starts in 10 minutes'), 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n');
}

// The server assigns a new revision to every publication. Compare exact,
// validated display projections, not raw JSON, which may vary in key order
// or carry ignored fields. Keep one comparison key in this tab only; it is
// never persisted or rendered. An outage must not erase a known conflict.
// Passing no projection advances the watermark for a verified hidden release
// or whole-event mask without treating the mask as artist content.
export function publicRevisionIdentity() {
  let revision = -1, identity, disputed = false;
  return (next, projection) => {
    if (next < revision) return false;
    if (next > revision) {
      revision = next;
      identity = undefined;
      disputed = false;
    }
    if (projection !== undefined) {
      const key = JSON.stringify(projection);
      if (identity === undefined) identity = key;
      else if (key !== identity) disputed = true;
    }
    return !disputed;
  };
}

// Track only validated revisions in memory. Hiding the lineup is a release
// of its own. Withdrawing the event can temporarily mask an unchanged release.
// Missing values are failed reads. A null value represents an explicit removal.
export function releaseTracker() {
  const identity = publicRevisionIdentity();
  let latest = -1, hidden = -1, eventBlocked = false;
  return (listing, feed) => {
    let next = null;
    if (feed && (listing || feed.stage === 'hidden')) {
      try { next = decodeLineup(feed, listing); }
      catch { /* An invalid feed cannot confirm a withdrawal or restoration. */ }
    }
    const current = next && next.revision >= latest;
    if (current) {
      latest = next.revision;
      identity(latest);
      if (next.stage === 'hidden' && !feed.eventWithdrawn) hidden = latest;
    }
    const removed = listing === null || (next && feed.eventWithdrawn === true);
    const visible = current && next.stage !== 'hidden' && next.revision > hidden;
    if (removed) eventBlocked = true;
    else if (listing && current && (visible || next.stage === 'hidden')) eventBlocked = false;
    if (eventBlocked || !listing) {
      return {listing:null, release:null, status:removed ? 'withdrawn' : 'unavailable'};
    }
    if (visible) {
      // Names, links, portraits, round assignments and times all belong to
      // the same publication. A conflicting equal revision is unavailable
      // until a newer one is verified, even after the UI has been cleared.
      if (!identity(next.revision, next)) return {listing, release:null, status:'unavailable'};
      return {listing, release:next, status:'visible'};
    }
    const withheld = feed === null || (current && next.stage === 'hidden');
    return {listing, release:null, status:withheld ? 'hidden' : 'unavailable'};
  };
}

async function readJSON(path, signal) {
  const response = await fetch(path, {signal, redirect:'error', credentials:'omit', cache:'no-store'});
  if (response.status === 410) return null;
  check(response.status === 200 && response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json');
  const source = await response.text();
  check(source.length <= 512000);
  const parsed = JSON.parse(source);
  check(parsed);
  return parsed;
}

// A hidden revision is authoritative even when the event snapshot fails.
export async function readGuestState(signal, track, active) {
  const [event, feed] = await Promise.allSettled([
    readJSON('/event.json', signal).then(raw => raw === null ? null : decodeEvent(raw)),
    readJSON('/api/lineup', signal)
  ]);
  if (!active()) return null;
  return track(event.value, feed.value);
}

// Screens and artwork use a fresh public release, never a draft from the editor.
export async function readPublicRelease(track = releaseTracker(), active = () => true) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    const state = await readGuestState(controller.signal, track, active);
    if (!state) return null;
    check(state.status !== 'unavailable');
    return state.release ? state : null;
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}
