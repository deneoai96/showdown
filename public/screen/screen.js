import {readPublicRelease, releaseTracker} from '../lineup/release.js';
const $ = id => document.getElementById(id);
const zone = {timeZone:'Australia/Melbourne'};
const dates = new Intl.DateTimeFormat('en-AU', {...zone, weekday:'short', day:'numeric', month:'short'});
const times = new Intl.DateTimeFormat('en-AU', {...zone, hour:'numeric', minute:'2-digit', hour12:true});
const day = iso => dates.format(new Date(iso)).replaceAll(',', '');
const time = iso => times.format(new Date(iso)).replace(/[\u00a0\u202f]/g, ' ').toLowerCase();
let state, revision = 0, generation = 0, lastChecked = 0, timer, idle, rotation;
// Retain only the display position through a temporary interruption. A round
// number is stable when a new announcement changes the order of public pages.
let page = 0, selectedRound;
const track = releaseTracker();
let paused = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Before groups are announced, rotate A–Z pages. Once a group is announced,
// use its actual number and never infer a later group from the remaining DJs.
function pageCount() {
  return state ? state.release.releasedRounds.length || Math.ceil(state.release.artists.length / 5) : 0;
}

function scheduleRotation() {
  clearTimeout(rotation);
  if (!paused && !document.hidden && pageCount() > 1) {
    rotation = setTimeout(() => move(1), 14000);
  }
}

function controls() {
  for (const id of ['prev','next','cycle']) $(id).disabled = pageCount() < 2;
  $('cycle').textContent = paused ? 'Play' : 'Pause';
  scheduleRotation();
}

function clear(title, message) {
  state = null;
  lastChecked = 0;
  $('artists').replaceChildren();
  $('artists').hidden = $('notice').hidden = true;
  $('message').hidden = false;
  $('message').textContent = message;
  $('notice').textContent = $('updated').textContent = '';
  $('edition').textContent = 'SHOWDOWN Melbourne';
  $('headline').textContent = title;
  controls();
}

function stale() {
  clear('Awaiting update', 'We can’t verify the current lineup. Please check with the host.');
}

function showEdition() {
  const {listing, release} = state;
  const text = listing.city + ' · ' + day(listing.starts_at) + ' · ' +
    (release.stage === 'times' ? 'Scheduled sets · Melbourne time' : listing.venue);
  const edition = $('edition');
  if (edition.textContent !== text) edition.textContent = text;
}

function show() {
  if (!state) return;
  const {release} = state;
  const grouped = release.stage !== 'lineup', timed = release.stage === 'times';
  selectedRound = release.releasedRounds[page];
  const number = selectedRound ?? page + 1;
  const entries = grouped ? release.artists.filter(a => a.round === number)
    : release.artists.slice(page * 5, page * 5 + 5);
  const prefix = grouped ? 'Round ' : 'Artists A–Z  /  ';
  showEdition();
  $('headline').textContent = prefix + String(number).padStart(2, '0') + ' / 05';
  $('message').hidden = true;
  $('notice').hidden = !release.notice;
  $('notice').textContent = release.notice;
  $('updated').textContent = 'Release ' + release.revision + ' · Updated ' + day(release.publishedAt) + ' ' + time(release.publishedAt) + ' Melbourne';
  const rows = entries.map(dj => {
    const row = document.createElement('div');
    row.className = 'row' + (dj.name.length > 26 ? ' long' : dj.name.length > 16 ? ' medium' : '');
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = dj.name;
    row.append(name);
    const details = document.createElement('span');
    details.className = 'desc';
    if (timed) {
      const date = document.createElement('small');
      date.textContent = day(dj.start) + (day(dj.end) === day(dj.start) ? '' : ' → ' + day(dj.end));
      details.append(date, time(dj.start) + ' – ' + time(dj.end));
    } else if (dj.genres && dj.genres.length <= 36) details.textContent = dj.genres;
    if (details.textContent) row.append(details);
    return row;
  });
  $('artists').replaceChildren(...rows);
  $('artists').hidden = false;
  controls();
}

function move(amount) {
  const total = pageCount();
  if (total < 2) return;
  page = (page + amount + total) % total;
  show();
}

function pollLater() {
  if (!document.hidden) timer = setTimeout(refresh, 20000);
}

async function refresh() {
  if (document.hidden) return;
  clearTimeout(timer);
  const check = ++generation;
  $('refresh').disabled = true;
  try {
    const next = await readPublicRelease(track, () => check === generation);
    if (check !== generation) return;
    if (!next) {
      // A confirmed withdrawal ends the selection, unlike a failed read.
      selectedRound = undefined;
      page = 0;
      return clear('SHOWDOWN', 'The lineup is currently unavailable.');
    }
    if (next.release.revision < revision) return stale();
    if (next.release.revision !== revision || !state) {
      const rounds = next.release.releasedRounds;
      if (rounds.length) page = Math.max(0, rounds.indexOf(selectedRound));
      else if (selectedRound !== undefined) page = 0;
      revision = next.release.revision;
      state = next;
      show();
    } else {
      // The event snapshot is independently verified on each poll. A venue or
      // date correction need not create a new artist release. Apply the current
      // snapshot without rebuilding cards, changing groups or restarting the
      // operator's rotation timer.
      state = next;
      showEdition();
    }
    lastChecked = Date.now();
  } catch {
    if (check === generation) stale();
  } finally {
    if (check === generation) {
      $('refresh').disabled = false;
      pollLater();
    }
  }
}

// Pause stops the carousel only. A paused display still checks for corrections and withdrawals.
$('prev').onclick = () => {paused = true; move(-1);};
$('next').onclick = () => {paused = true; move(1);};
$('cycle').onclick = () => {paused = !paused; controls();};
$('refresh').onclick = refresh;
$('fullscreen').hidden = !document.fullscreenEnabled;
$('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { $('fullscreen').hidden = true; }
};
document.addEventListener('fullscreenchange', () => {
  $('fullscreen').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
});
function activity(e) {
  document.body.classList.remove('idle');
  clearTimeout(idle);
  if (e?.type === 'keydown') return;
  idle = setTimeout(() => {
    if (document.activeElement?.closest('nav')) document.activeElement.blur();
    document.body.classList.add('idle');
  }, 3500);
}
for (const event of ['keydown', 'pointermove', 'pointerup']) document.addEventListener(event, activity);
setInterval(() => {
  if (state && (Date.now() < lastChecked || Date.now() - lastChecked > 35000)) stale();
}, 1000);
function suspend() {
  ++generation;
  clearTimeout(timer);
  $('refresh').disabled = false;
  clear('Checking lineup', 'Waiting for the latest public release.');
}
window.addEventListener('offline', () => {
  suspend();
  stale();
  // An unattended screen can miss the reconnect event. A manual or online
  // refresh cancels this retry, and a hidden tab stays empty until resumed.
  pollLater();
});
window.addEventListener('online', refresh);
window.addEventListener('pagehide', suspend);
window.addEventListener('pageshow', e => {if (e.persisted) refresh();});
document.addEventListener('visibilitychange', () => document.hidden ? suspend() : refresh());
activity();
refresh();
