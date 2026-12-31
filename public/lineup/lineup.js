import {createBookmarks} from '../bookmarks.js';
import {createArtistSearch, normalise, calendar, alarmLeadMs, readGuestState, releaseTracker, edition, profileLink, tickets} from './release.js';

const $ = id => document.getElementById(id);
const dialog = $('profile');
const picks = createBookmarks(edition);
const timeZone = 'Australia/Melbourne';
const dayFormat = new Intl.DateTimeFormat('en-AU', {timeZone, weekday:'short', day:'numeric', month:'short'});
const clockFormat = new Intl.DateTimeFormat('en-AU', {timeZone, hour:'numeric', minute:'2-digit', hour12:true});
const day = iso => dayFormat.format(new Date(iso)).replaceAll(',', '');
const clock = iso => clockFormat.format(new Date(iso)).replace(/[\u00a0\u202f]/g, ' ').toLowerCase();
const digits = number => String(number).padStart(2, '0');
const artistId = () => new URL(location.href).searchParams.get('artist');
const roundName = number => 'Round ' + digits(number);
const assignment = dj => dj.round ? roundName(dj.round) : release.stage === 'rounds' ? 'Round TBA' : '';
const tags = dj => dj.genres.split(/[,·]/).map(t => t.trim()).filter(Boolean);
const ticketButtons = () => document.querySelectorAll('#tickets, [data-tickets]');
const initialView = new URL(location.href).searchParams.get('view');
let view = ['times', 'saved'].includes(initialView) ? initialView : 'artists';
const initialRound = new URL(location.href).searchParams.get('round');
let round = /^[1-5]$/.test(initialRound) ? Number(initialRound) : 0;
let listing = null, release = null, searchArtists = null;
const track = releaseTracker(() => release);
let checkedAt = 0, timer, pending, checkout, ticketTimer;
let focusArtist = '', activeShare;

async function toggleSaved(id) {
  if (!release?.artists.some(a => a.id === id)) return;
  const remove = picks.has('dj-' + id);
  await picks.set('dj-' + id, !remove);
  if (!release?.artists.some(a => a.id === id)) return;
  if (view === 'saved') renderList();
  updateSaved();
  const where = dialog.open ? 'feedback' : 'status';
  const message = remove ? 'Removed from My night.' : 'Saved to My night.';
  $(where).textContent = picks.temporary ? 'This change only applies while this page is open.' : message;
}

function node(tag, className, content) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (content !== undefined) item.textContent = content;
  return item;
}

function button(className, title, action) {
  const item = node('button', className, title);
  item.type = 'button';
  item.addEventListener('click', action);
  return item;
}

function icon(path, size = 20) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const line = document.createElementNS(ns, 'path');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  line.setAttribute('d', path);
  svg.append(line);
  return svg;
}

function currentPicks() {
  return release.artists.filter(dj => picks.has('dj-' + dj.id));
}

function upcomingPicks(now = Date.now()) {
  return currentPicks().filter(dj => Date.parse(dj.start) > now);
}

// Keep open profiles and My night accurate between network checks. Only wake at
// the next alarm cutoff or start, without rebuilding a focused dialog.
let calendarTimer, calendarRequest;
function cancelCalendar() {
  calendarRequest?.control.removeAttribute('aria-busy');
  calendarRequest = null;
}

function syncCalendar() {
  clearTimeout(calendarTimer);
  const now = Date.now();
  const timed = release?.stage === 'times';
  const saved = timed && view === 'saved' ? upcomingPicks(now) : [];
  const profile = $('setCalendar');
  const dj = profile && timed ? release.artists.find(a => a.id === artistId()) : null;
  if (!saved.length && document.activeElement === $('export')) {
    $('modes').querySelector('[data-view="saved"]').focus();
  }
  $('reminders').hidden = !saved.length;
  if (profile) {
    const left = dj ? Date.parse(dj.start) - now : 0;
    if (left <= 0 && document.activeElement === profile) $('close').focus();
    profile.hidden = $('setCalendarNote').hidden = left <= 0;
    profile.textContent = left > alarmLeadMs ? 'Get set reminder' : 'Add set to calendar';
    $('setCalendarNote').textContent = left > alarmLeadMs
      ? 'Import the calendar file for a 10-minute reminder. Check here for changes.'
      : 'This set starts within 10 minutes. The calendar file has no alert.';
  }
  if (document.hidden) return;
  const deadlines = saved.map(a => Date.parse(a.start));
  if (dj) deadlines.push(Date.parse(dj.start), Date.parse(dj.start) - alarmLeadMs);
  const next = Math.min(...deadlines.filter(at => at > now));
  if (Number.isFinite(next)) calendarTimer = setTimeout(syncCalendar, Math.min(next - now, 2147483647));
}

function updateSaved() {
  $('total').textContent = currentPicks().length;
  for (const item of document.querySelectorAll('[data-save]')) {
    const dj = release.artists.find(a => a.id === item.dataset.save);
    if (!dj) continue;
    const saved = picks.has('dj-' + dj.id);
    const label = saved ? 'Remove from My night' : 'Save to My night';
    item.setAttribute('aria-pressed', String(saved));
    if (item.classList.contains('saveIcon')) {
      item.title = label;
      item.setAttribute('aria-label', (saved ? 'Remove ' : 'Save ') + dj.name + (saved ? ' from' : ' to') + ' My night');
    } else item.textContent = label;
  }
}

function savedButton(dj, small = true) {
  const save = button(small ? 'saveIcon' : 'primary', '', () => toggleSaved(dj.id));
  save.dataset.save = dj.id;
  if (small) save.append(icon('M5 3h14v18l-7-4-7 4z'));
  return save;
}

function cover(dj, large = false) {
  // Type sleeves are generated locally. A missing portrait never removes the artist.
  let seed = 0;
  for (const char of dj.id) seed = (seed * 31 + char.charCodeAt(0)) >>> 0;
  const frame = node('span', 'cover sleeve' + (seed % 6) + (large ? ' profileArt' : ''));
  frame.setAttribute('aria-hidden', 'true');
  const words = dj.name.split(/\s+/);
  // A shared prefix such as BASS should still yield two distinct sleeves.
  const chars = [...dj.name.toUpperCase()];
  let offset = 1;
  const peers = release.artists.filter(a => a.id !== dj.id && !/\s/.test(a.name));
  while (offset < chars.length - 1 &&
      peers.some(a => a.name.toUpperCase().startsWith(chars.slice(0, offset + 1).join('')))) offset++;
  const letters = words.length > 1 ? [...words[0]][0] + [...words.at(-1)][0] : chars[0] + (chars[offset] || '');
  frame.append(node('span', 'grooves'), node('span', 'monogram', letters.toUpperCase()));
  if (dj.photo) {
    const photo = node('img');
    photo.loading = large ? 'eager' : 'lazy';
    photo.alt = '';
    photo.addEventListener('error', () => {
      photo.remove();
      frame.parentNode?.querySelector('.credit')?.remove();
    });
    photo.src = new URL(dj.photo).pathname + new URL(dj.photo).search;
    frame.append(photo);
  }
  return frame;
}

function slot(dj) {
  const span = node('span', 'slot');
  const range = node('span', '', clock(dj.start));
  range.append(node('span', 'end', ' – ' + clock(dj.end)));
  span.append(node('small', '', day(dj.start)), range);
  if (day(dj.start) !== day(dj.end)) span.append(node('em', '', 'Ends ' + day(dj.end)));
  return span;
}

function artistRow(dj, timetable) {
  const row = node('li', timetable ? 'timeRow' : 'card');
  const link = node('a', 'open');
  link.href = '/lineup/?artist=' + dj.id;
  link.dataset.artist = dj.id;
  link.setAttribute('aria-haspopup', 'dialog');
  link.addEventListener('click', e => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    history.pushState({fromLineup: true}, '', link.href);
    showProfile();
  });
  if (timetable) link.append(slot(dj));
  link.append(cover(dj));
  const copy = node('span');
  if (!timetable && assignment(dj)) copy.append(node('span', 'eyebrow', assignment(dj)));
  copy.append(node('span', 'name', dj.name));
  if (dj.genres || dj.city) copy.append(node('span', 'meta', dj.genres || dj.city));
  if (dj.start && !timetable) copy.append(node('span', 'when', day(dj.start) + ' · ' + clock(dj.start)));
  link.append(copy);
  row.append(link, savedButton(dj));
  return row;
}

function resetFilters() {
  round = 0;
  $('search').value = '';
  $('genre').value = '';
}

function renderGenres() {
  const before = $('genre').value;
  const genres = new Map();
  for (const dj of release.artists) for (const tag of tags(dj)) genres.set(normalise(tag), tag);
  $('genre').replaceChildren(new Option('All genres', ''));
  for (const key of [...genres.keys()].sort()) $('genre').add(new Option(genres.get(key), key));
  if (genres.has(before)) $('genre').value = before;
  $('genreBox').hidden = !genres.size;
}

function changeView(next) {
  if (next !== view) cancelCalendar();
  view = next;
  if (view === 'saved') resetFilters();
  renderList();
}

function renderList() {
  // A rebuilt result list can change the scope even under the same revision.
  cancelPrint();
  if (!release) return;
  const mine = view === 'saved';
  const timed = release.stage === 'times';
  const timetable = timed && view !== 'artists';
  const genre = $('genre').value;
  const djs = mine ? currentPicks() : searchArtists($('search').value).filter(dj =>
    (!round || round === dj.round) && (!genre || tags(dj).some(t => normalise(t) === genre)));
  $('filters').hidden = mine;
  $('myNight').hidden = !mine;
  $('storage').textContent = (picks.temporary ? 'Changes only apply while this page is open.' : 'Your picks stay on this device.') +
    (timed ? ' Check back for changes to set times.' : ' They’ll appear in running order once set times are released.');
  syncCalendar();
  const printable = timetable && djs.length > 0;
  if (!printable && document.activeElement === $('print')) {
    $('modes').querySelector('[data-view="' + view + '"]').focus();
  }
  $('print').hidden = !printable;
  syncPrintNote();
  $('rounds').hidden = release.stage === 'lineup';
  $('setTimes').hidden = !timed;
  for (const b of $('modes').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  for (const b of $('rounds').querySelectorAll('button')) {
    const number = Number(b.dataset.round);
    b.hidden = b.disabled = number !== 0 && !release.releasedRounds.includes(number);
    b.setAttribute('aria-pressed', String(number === round));
    if (!number) b.textContent = release.releasedRounds.length < 5 ? 'All artists' : 'All rounds';
  }

  const count = djs.length + (djs.length === 1 ? ' DJ' : ' DJs');
  const order = timed ? 'Melbourne time' : 'A–Z · Set times coming soon';
  $('results').textContent = (round ? roundName(round) + ' · ' : '') + count + ' · ' + order;
  const fragment = document.createDocumentFragment();
  if (!djs.length) {
    const empty = node('div', 'empty');
    empty.append(node('h2', '', mine ? 'Who will you catch?' : 'No matches'),
      node('p', '', mine ? 'Use the bookmark on an artist to add them to My night.' : 'Try another DJ or @handle, or clear the filters.'),
      button('primary', mine ? 'Explore artists' : 'Clear filters', () => {
        resetFilters();
        changeView(mine ? 'artists' : view);
        $('search').focus();
      }));
    fragment.append(empty);
  } else if (timetable) {
    for (let group = 1; group <= 5; group++) {
      const entries = djs.filter(a => a.round === group);
      if (!entries.length) continue;
      const list = node('ul', 'schedule');
      for (const dj of entries) list.append(artistRow(dj, true));
      fragment.append(node('h2', 'groupTitle', roundName(group)), list);
    }
  } else {
    const grid = node('ul', 'grid');
    for (const dj of djs) grid.append(artistRow(dj, false));
    fragment.append(grid);
  }
  // A background refresh or bookmark change replaces the result controls.
  // Follow the same artist by ID, never a different artist's remove button.
  const list = $('artists');
  const focused = list.contains(document.activeElement) ? document.activeElement : null;
  list.replaceChildren(fragment);
  updateSaved();
  if (focused) {
    const {artist, save} = focused.dataset;
    const same = artist ? list.querySelector('[data-artist="' + artist + '"]') :
      save ? list.querySelector('[data-save="' + save + '"]') : list.querySelector('.empty button');
    const fallback = mine ? list.querySelector('[data-artist], .empty button') : $('search');
    (same || fallback)?.focus();
  }
}

function closeProfile() {
  cancelCalendar();
  activeShare = null;
  if (dialog.open) dialog.close();
  $('feedback').replaceChildren();
  $('details').replaceChildren();
  document.title = 'The lineup | SHOWDOWN Melbourne';
  if (focusArtist) {
    const target = document.querySelector('[data-artist="' + focusArtist + '"]') ||
      $('modes').querySelector('[aria-pressed="true"]');
    target?.focus();
    focusArtist = '';
  }
}

// Preserve only public navigation from a direct profile link. Search text,
// saved IDs and other query parameters never go into the return URL.
function returnToGuide() {
  const params = new URLSearchParams();
  if (view !== 'artists') params.set('view', view);
  if (round && view !== 'saved') params.set('round', round);
  const query = params.toString();
  history.replaceState(null, '', '/lineup/' + (query ? '?' + query : ''));
}

function leaveProfile() {
  cancelCheckout();
  cancelCalendar();
  activeShare = null;
  if (history.state?.fromLineup) history.back();
  else {
    history.replaceState(null, '', '/lineup/');
    closeProfile();
  }
}

function viewMyNight() {
  changeView('saved');
  leaveProfile();
  $('modes').scrollIntoView({block:'start'});
}

async function shareArtist(dj, button) {
  cancelCalendar();
  // Reopening the same ID is a different profile session.
  const attempt = activeShare = {button};
  const current = () => activeShare === attempt && button.isConnected && dialog.open &&
    artistId() === dj.id && !document.hidden;
  const url = profileLink(dj.id);
  const title = dj.name + ' at SHOWDOWN Melbourne';
  $('feedback').replaceChildren();
  if (navigator.share) {
    try { await navigator.share({title, url}); return; }
    catch (error) { if (error.name === 'AbortError') return; }
  }
  if (!current()) return;
  try {
    await navigator.clipboard.writeText(url);
    if (current()) $('feedback').textContent = 'Artist link copied.';
  } catch {
    if (!current()) return;
    const field = node('input');
    field.value = url;
    field.readOnly = true;
    field.setAttribute('aria-label', 'Artist link');
    $('feedback').replaceChildren('Copy this artist link', field);
    field.focus();
    field.select();
  }
}

dialog.addEventListener('focusin', event => {
  if (activeShare && !activeShare.button.contains(event.target)) activeShare = null;
});

function showProfile() {
  cancelPrint();
  cancelCalendar();
  const restoreFocus = dialog.open && dialog.contains(document.activeElement);
  activeShare = null;
  const id = artistId();
  if (!release || !id) return closeProfile();
  const dj = release.artists.find(a => a.id === id);
  if (!dj) {
    closeProfile();
    $('status').textContent = 'That artist profile is unavailable. Explore the current lineup below.';
    history.replaceState(null, '', '/lineup/');
    return;
  }
  focusArtist = dj.id;
  document.title = dj.name + ' | SHOWDOWN Melbourne';
  const body = node('div', 'profileBody');
  if (dj.credit && dj.photo) body.append(node('p', 'credit', 'Photo by ' + dj.credit));
  const name = node('h2', '', dj.name);
  name.id = 'artistName';
  body.append(name);
  if (dj.genres || dj.city) body.append(node('p', 'subtitle', [dj.genres, dj.city].filter(Boolean).join(' · ')));
  if (dj.bio) body.append(node('p', 'about', dj.bio));
  if (dj.listen) {
    const quote = node('blockquote', 'quote');
    quote.append(node('span', 'label', 'What to listen for'), dj.listen);
    body.append(quote);
  }
  const links = node('div', 'links');
  for (const [key, title] of Object.entries({soundcloud:'SoundCloud', spotify:'Spotify', instagram:'Instagram', website:'Website'})) {
    if (!dj[key]) continue;
    const link = node('a', '', title);
    link.href = dj[key];
    link.rel = 'noopener noreferrer';
    link.target = '_blank';
    link.append(icon('M6 18 18 6M6 6h12v12', 17));
    links.append(link);
  }
  if (links.childElementCount) body.append(links);

  const set = node('div', 'profileSet');
  const date = day(dj.start || listing.starts_at);
  set.append(node('p', 'label', [assignment(dj), date, 'Melbourne time'].filter(Boolean).join(' · ')));
  let when = 'Set times coming soon';
  if (dj.start) {
    const nextDay = date !== day(dj.end) ? ' on ' + day(dj.end) : '';
    when = clock(dj.start) + ' to ' + clock(dj.end) + nextDay;
  }
  set.append(node('p', 'when', when), node('p', '', listing.venue + ' · ' + listing.city));
  if (dj.start) {
    const add = button('secondary', 'Add set to calendar', () => download(add, dj));
    add.id = 'setCalendar';
    const note = node('p', 'calendarNote');
    note.id = 'setCalendarNote';
    add.setAttribute('aria-describedby', note.id);
    set.append(add, note);
  }
  const actions = node('div', 'profileActions');
  const share = button('secondary', 'Share', () => shareArtist(dj, share));
  share.prepend(icon('M12 16V2m-5 5 5-5 5 5M6 10H3v11h18V10h-3', 18));
  actions.append(savedButton(dj, false), button('secondary', 'My night', viewMyNight), share);
  body.append(set, actions);
  if (Date.now() < Date.parse(listing.ends_at)) {
    const ticket = button('secondary', 'Get tickets on Resident Advisor', buyTickets);
    ticket.dataset.tickets = '';
    const row = node('div', 'profileActions');
    row.append(ticket);
    body.append(row);
  }
  $('feedback').replaceChildren();
  $('details').replaceChildren(cover(dj, true), body);
  updateSaved();
  syncCalendar();
  if (!dialog.open) {
    dialog.showModal();
    dialog.scrollTop = 0;
  } else if (restoreFocus) $('close').focus();
}

// Browser menu printing cannot await a network request. Always date the
// snapshot and distinguish a selection without exposing the search string.
function syncPrintNote() {
  const filtered = round || $('genre').value || $('search').value.trim();
  const scope = view === 'saved' ? 'My night' : filtered ? 'Filtered schedule' : 'Full schedule';
  $('printNote').textContent = $('print').hidden ? '' :
    'SHOWDOWN Melbourne 2027 · ' + scope + ' · Revision ' + release.revision +
    ' · Checked ' + day(checkedAt) + ' at ' + clock(checkedAt) +
    ' Melbourne time. Visit showdownaus.com/lineup/ for changes.';
}

// A poll already in flight may predate a tap. Honour its withdrawal or
// correction first, then check both public sources for this request.
async function refreshSchedule(current) {
  if (pending) await pending.promise;
  if (current()) await refresh();
}

const printCheck = 'Checking the latest schedule before printing...';
let printRequest;
function cancelPrint() {
  if (!printRequest) return;
  printRequest = null;
  $('print').removeAttribute('aria-busy');
  $('print').removeAttribute('aria-disabled');
  if ($('status').textContent === printCheck) $('status').textContent = '';
}

async function printSchedule() {
  const control = $('print');
  if (printRequest || control.hidden || document.hidden || dialog.open || release?.stage !== 'times') return;
  const request = {release};
  printRequest = request;
  const current = () => printRequest === request && release === request.release &&
    !document.hidden && !dialog.open && !control.hidden;
  control.setAttribute('aria-busy', 'true');
  control.setAttribute('aria-disabled', 'true');
  showMessage(printCheck);
  try {
    await refreshSchedule(current);
    if (!current()) return;
    window.print();
  } catch {
    if (current()) showMessage('Could not print the schedule. Please try again.');
  } finally {
    if (printRequest === request) cancelPrint();
  }
}

async function download(control, dj = null) {
  if (control.hasAttribute('aria-busy') || release?.stage !== 'times') return;
  const before = release;
  const selected = dj ? [dj] : upcomingPicks();
  if (!selected.length || selected.some(a => Date.parse(a.start) <= Date.now())) {
    syncCalendar();
    return showMessage('That set has already started. Check the latest times.');
  }
  cancelCalendar();
  const request = calendarRequest = {control};
  const current = () => calendarRequest === request && !document.hidden && control.isConnected && release === before &&
    (dj ? dialog.open && artistId() === dj.id : !dialog.open && view === 'saved');
  control.setAttribute('aria-busy', 'true');
  try {
    await refreshSchedule(current);
    if (!current()) return;
    const now = Date.now();
    const artists = dj ? [dj] : upcomingPicks(now);
    if (artists.length !== selected.length || artists.some((a, i) =>
        a !== selected[i] || Date.parse(a.start) <= now)) {
      syncCalendar();
      return showMessage('Your upcoming sets changed. Review them before adding to your calendar.');
    }
    const data = calendar(artists, listing, release.revision, now);
    const url = URL.createObjectURL(new Blob([data], {type: 'text/calendar;charset=utf-8'}));
    const link = node('a');
    link.href = url;
    link.download = 'SHOWDOWN-' + (artists.length > 1 ? 'My-night' : artists[0].id) + '.ics';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    showMessage(artists.some(a => Date.parse(a.start) - now <= alarmLeadMs)
      ? 'Sets starting within 10 minutes are included without alerts.'
      : 'Import the file in your calendar. Check here for schedule changes.');
  } catch {
    if (current()) showMessage('Could not prepare the calendar file. Please try again.');
  } finally {
    if (calendarRequest === request) cancelCalendar();
  }
}

function showMessage(message) {
  $(dialog.open ? 'feedback' : 'status').textContent = message;
}

function hideRelease(title, description, retry) {
  cancelPrint();
  $('printNote').textContent = '';
  const moveFocus = dialog.open || $('explore').contains(document.activeElement) ||
    $('modes').contains(document.activeElement);
  clearTimeout(calendarTimer);
  release = null;
  searchArtists = null;
  focusArtist = '';
  checkedAt = 0;
  closeProfile();
  $('artists').replaceChildren();
  $('genre').replaceChildren();
  $('total').textContent = '0';
  $('results').textContent = '';
  $('status').textContent = '';
  $('noticeText').textContent = '';
  $('notice').hidden = $('explore').hidden = $('modes').hidden = true;
  $('timestamp').textContent = retry ? 'Couldn’t check the lineup' : 'Lineup unavailable';
  $('emptyTitle').textContent = title;
  $('emptyBody').textContent = description;
  $('retry').hidden = !retry;
  $('more').hidden = retry || !listing;
  $('placeholder').hidden = false;
  if (moveFocus && !document.hidden) {
    $('emptyTitle').tabIndex = -1;
    $('emptyTitle').focus();
  }
}

function showListing(event) {
  listing = event;
  $('venue').hidden = !event;
  $('city').textContent = event?.city || '';
  $('date').textContent = event ? day(event.starts_at) + ' · ' + event.venue : '';
  syncTickets();
}

function showRelease(next, changedEvent) {
  checkedAt = Date.now();
  if (!changedEvent && release && release.revision === next.revision) {
    syncCalendar();
    syncPrintNote();
    return;
  }
  const updated = release !== null;
  release = next;
  searchArtists = createArtistSearch(release.artists);
  if (view === 'times' && release.stage !== 'times') view = 'artists';
  if (!release.releasedRounds.includes(round)) round = 0;
  $('placeholder').hidden = true;
  $('noticeText').textContent = release.notice;
  $('notice').hidden = !release.notice;
  $('explore').hidden = $('modes').hidden = false;
  $('status').textContent = '';
  $('timestamp').textContent = 'Updated ' + day(release.publishedAt) + ' · ' + clock(release.publishedAt) + ' Melbourne';
  renderGenres();
  renderList();
  showProfile();
  if (updated) showMessage('The organisers updated the lineup. Check your saved sets and any calendar reminders.');
}

// Public artist data stays in memory only. A stale answer, failed check or withdrawal
// removes profiles, portraits, outbound links and schedules. Only favourite IDs persist.
function unavailable() {
  const message = listing
    ? 'The lineup could not be verified. Event details are still available.'
    : 'We could not verify the event. Try again before getting tickets.';
  hideRelease('Lineup unavailable', navigator.onLine
    ? message
    : 'You’re offline. Reconnect to check the latest lineup and see your saved artists.', true);
}

async function checkRelease(controller) {
  const next = await readGuestState(controller.signal, track, () => pending?.controller === controller);
  if (!next) return;
  const changedEvent = JSON.stringify(listing) !== JSON.stringify(next.listing);
  showListing(next.listing);
  if (next.status === 'withdrawn') {
    hideRelease('Event unavailable', 'The event listing has been withdrawn.', false);
    return;
  }
  if (next.status === 'hidden') {
    hideRelease('Stay tuned', 'The lineup isn’t public right now. Check back here to meet the DJs and plan your night.', false);
    return;
  }
  if (!next.release) return unavailable();
  showRelease(next.release, changedEvent);
}

function refresh() {
  if (pending) return pending.promise;
  clearTimeout(timer);
  $('refresh').disabled = true;
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 9500);
  const promise = checkRelease(controller).catch(() => {
    showListing(null);
    unavailable();
  }).finally(() => {
    clearTimeout(deadline);
    if (pending?.controller !== controller) return;
    pending = null;
    $('refresh').disabled = false;
    const nearEvent = listing && Date.now() >= Date.parse(listing.starts_at) - 3600000 && Date.now() < Date.parse(listing.ends_at);
    if (!document.hidden) timer = setTimeout(refresh, nearEvent ? 30000 : 90000);
  });
  pending = {controller, promise};
  return promise;
}

// A ticket tap belongs to one view and one button. Stop the handoff without
// cancelling a shared feed check that may still report a withdrawal.
const ticketCheck = 'Checking event details before opening Resident Advisor...';
function cancelCheckout() {
  if (!checkout) return;
  const {control, status} = checkout;
  checkout = null;
  control.removeAttribute('aria-busy');
  control.removeAttribute('aria-disabled');
  if (status.textContent === ticketCheck) status.textContent = '';
}

function syncTickets() {
  clearTimeout(ticketTimer);
  const left = listing ? Date.parse(listing.ends_at) - Date.now() : 0;
  for (const button of ticketButtons()) {
    if (left <= 0 && document.activeElement === button) {
      (dialog.open ? $('close') : document.querySelector('.brand')).focus();
    }
    button.hidden = left <= 0;
  }
  if (left > 0 && !document.hidden) {
    ticketTimer = setTimeout(syncTickets, Math.min(left, 2147483647));
  }
}

async function buyTickets(event) {
  const control = event.currentTarget;
  if (checkout || !listing || document.hidden || control.hidden) return;
  // A delayed shared profile must not open over a newer ticket request.
  // Drop that navigation before even a queued lineup read can complete.
  if (control === $('tickets') && !dialog.open && artistId()) returnToGuide();
  const before = JSON.stringify(listing);
  const status = dialog.open ? $('feedback') : $('status');
  const request = {control, status};
  checkout = request;
  function ready() {
    if (checkout !== request || document.hidden || !listing) return false;
    if (JSON.stringify(listing) !== before) {
      showMessage('Event details changed. Review them before continuing.');
      return false;
    }
    if (Date.now() >= Date.parse(listing.ends_at)) {
      syncTickets();
      showMessage('The event has ended.');
      return false;
    }
    return control.isConnected && !control.hidden && dialog.open === dialog.contains(control);
  }
  cancelCalendar();
  activeShare = null;
  control.setAttribute('aria-busy', 'true');
  control.setAttribute('aria-disabled', 'true');
  status.textContent = ticketCheck;
  try {
    if (!ready()) return;
    // Let an earlier poll apply any withdrawal, then require a read that
    // started after this tap. A lineup-only outage still permits a valid event.
    if (pending) await pending.promise;
    if (!ready()) return;
    await refresh();
    if (!ready()) return;
    location.assign(tickets);
  } catch {
    if (checkout === request) showMessage('Could not open Resident Advisor. Please try again.');
  } finally {
    if (checkout === request) cancelCheckout();
  }
}

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' || event.key === 'Tab') {
    cancelCheckout();
    cancelPrint();
  }
});
document.addEventListener('click', event => {
  if (checkout && !checkout.control.contains(event.target)) cancelCheckout();
  if (printRequest && !$('print').contains(event.target)) cancelPrint();
}, true);
$('tickets').addEventListener('click', buyTickets);
$('search').addEventListener('input', renderList);
$('genre').addEventListener('change', renderList);
$('refresh').addEventListener('click', async () => {
  const before = release;
  await refresh();
  if (release && release === before) showMessage('The lineup is up to date.');
});
$('retry').addEventListener('click', refresh);
$('export').addEventListener('click', () => download($('export')));
$('print').addEventListener('click', printSchedule);
$('close').addEventListener('click', leaveProfile);
dialog.addEventListener('cancel', event => {event.preventDefault(); leaveProfile();});
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const box = dialog.getBoundingClientRect();
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) leaveProfile();
});
$('rounds').addEventListener('click', event => {
  const b = event.target.closest('[data-round]');
  if (b && !b.disabled) { round = Number(b.dataset.round); renderList(); }
});
$('modes').addEventListener('click', event => {
  const b = event.target.closest('[data-view]');
  if (b) changeView(b.dataset.view);
});
window.addEventListener('popstate', () => { cancelCheckout(); showProfile(); });
window.addEventListener('storage', event => {
  if (picks.sync(event) && release) renderList();
});
function cancelPending() {
  cancelCheckout();
  pending?.controller.abort();
  pending = null;
  clearTimeout(timer);
  $('refresh').disabled = false;
  showListing(null);
}
window.addEventListener('offline', () => {
  cancelPending();
  unavailable();
});
window.addEventListener('pagehide', () => {
  cancelPending();
  hideRelease('Checking the lineup…', '', false);
});
window.addEventListener('online', refresh);
window.addEventListener('pageshow', event => {if (event.persisted) { picks.sync(); refresh(); }});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancelCheckout();
    cancelPrint();
    clearTimeout(ticketTimer);
    cancelCalendar();
    clearTimeout(timer);
    clearTimeout(calendarTimer);
  } else {
    syncTickets();
    syncCalendar();
    if (Date.now() < checkedAt || Date.now() - checkedAt > 120000) {
      showListing(null);
      hideRelease('Checking the lineup…', '', false);
    }
    refresh();
  }
});
refresh();
