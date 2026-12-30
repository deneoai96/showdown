import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeLineup, decodeEvent, calendar, profileLink, releaseTracker} from '../public/lineup/release.js';
import {melbourne} from './event.mjs';
import {arrange, release, sanitise} from '../public/admin/model.js';

const listing = decodeEvent(melbourne);
const fixture = () => sanitise({
  welcome:10, change:3, length:15, reset:10, awards:20,
  notice:'Doors at 5 pm',
  artists: Array.from({length:25}, (_,i) => ({
    id:'test-' + i, name:'Fixture ' + (25 - i), round:1 + Math.floor(i / 5),
    nameOK:true, notes:'Staff only', bio:'Unapproved'
  }))
});
function sample(stage = 'times') {
  const desk = fixture();
  desk.artists = arrange(desk).artists;
  return release(desk, stage, 2);
}
const decode = row => decodeLineup(row, listing);

test('guest event decoder rejects alternate checkout and invalid overnight event data', () => {
  assert.equal(decodeEvent({slug:listing.slug,published:false}), null);
  for (const patch of [
    {published:'true'}, {ticket_url:listing.ticket_url + '?ref=1'}, {slug:'other'},
    {starts_at:'2027-02-29T17:00:00+11:00'}, {ends_at:'2027-01-23T24:00:00+11:00'},
    {ends_at:listing.starts_at}, {contestant_count:26}, {round_count:6}
  ]) assert.throws(() => decodeEvent({...listing, ...patch}));
});

test('guest decoder and organiser release agree across all four stages', () => {
  for (const stage of ['lineup', 'rounds', 'times', 'hidden']) {
    const current = decode(sample(stage));
    assert.equal(current.stage,stage);
    assert.equal(current.artists.length, stage === 'hidden' ? 0 : 25);
    for (const dj of current.artists) {
      assert.equal('round' in dj, stage !== 'lineup');
      assert.equal('start' in dj, stage === 'times');
      assert.equal('end' in dj, stage === 'times');
      assert.equal(dj.bio, '');
      assert.equal('notes' in dj, false);
    }
  }
  assert.equal(decode(sample('lineup')).artists[0].name, 'Fixture 1');
  assert.equal(decode(sample()).artists[0].name, 'Fixture 25');
});

test('guest decoder fails closed for inconsistent stages, duplicate IDs or impossible schedules', () => {
  for (const mutate of [
    x=>x.artists.pop(), x=>x.artists[0].id=x.artists[1].id, x=>x.artists[3].name='',
    x=>x.stage='rounds', x=>x.artists[0].round=2, x=>x.artists[0].end=x.artists[1].end,
    x=>x.artists[0].end=x.artists[0].start, x=>x.artists[24].end='2027-01-23T15:01:00.000Z',
    x=>x.artists[24].start='2027-01-23T13:23:00', x=>x.schema=2, x=>x.revision=-1,
    x=>x.event='different-edition', x=>x.publishedAt='2027-02-30T12:00:00.000Z'
  ]) {
    const row = sample();
    mutate(row);
    assert.throws(() => decode(row));
  }
  assert.throws(() => decode({...sample('hidden'),notice:'Stale'}));
  assert.throws(() => decode({...sample('rounds'),stage:'lineup'}));
});

test('untrusted media and URLs disappear without hiding a DJ', () => {
  const row = sample();
  Object.assign(row.artists[0], {
    instagram:'https://www.instagram.com.example.org/test', soundcloud:'https://user@soundcloud.com/test',
    spotify:'https://open.spotify.com/artist/example', website:'javascript:alert(1)',
    photo:'https://invalid.example/api/portrait?id=' + 'a'.repeat(64), notes:'Private'
  });
  const dj = decode(row).artists[0];
  assert.equal(dj.spotify, row.artists[0].spotify);
  for (const k of ['instagram','soundcloud','website','photo']) assert.equal(dj[k],'');
  assert.equal('notes' in dj, false);
  row.artists[0].photo = 'https://showdownaus.com/api/portrait?id=' + 'b'.repeat(64);
  assert.equal(decode(row).artists[0].photo, row.artists[0].photo);
});

test('calendar spans Sunday in Melbourne, preserves UTC, updates stable UIDs and folds UTF-8 lines', () => {
  const before = decode(sample());
  const dj = before.artists[21];
  const now = Date.parse('2027-01-01T00:00:00Z');
  const a = calendar([dj], listing, before.revision, now);
  assert.match(a,/DTSTART:20270123T125600Z\r\nDTEND:20270123T131100Z/);
  assert.ok(a.includes('URL:' + profileLink(dj.id)));
  assert.match(a,/TRIGGER:-PT10M/);
  const moved = {...dj, name:'A,B;C' + 'é'.repeat(56), start:before.artists[22].start, end:before.artists[22].end};
  const b = calendar([moved], listing, before.revision + 1, now);
  assert.equal(a.match(/UID:.+/)[0], b.match(/UID:.+/)[0]);
  assert.ok(b.includes('SEQUENCE:3'));
  assert.ok(b.includes('SUMMARY:A\\,B\\;C'));
  assert.ok(b.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  assert.throws(() => calendar([decode(sample('rounds')).artists[0]], listing, 3, now));
});

function partial(rounds = [1, 3]) {
  const draft = fixture();
  draft.artists = arrange(draft).artists;
  return release(draft, 'rounds', 2, Date.now(), rounds);
}

test('partial rounds keep all 25 profiles and reveal only five artists per announced group', () => {
  for (const selected of [[3], [3, 1], [2, 3, 4, 5], [1, 2, 3, 4, 5]]) {
    const data = decode(partial(selected));
    assert.deepEqual(data.releasedRounds, [...selected].sort());
    assert.equal(data.artists.length, 25);
    for (const n of selected) assert.equal(data.artists.filter(dj => dj.round === n).length, 5);
    assert.equal(data.artists.filter(dj => !Object.hasOwn(dj, 'round')).length, 25 - selected.length * 5);
    assert.ok(data.artists.every(dj => !('start' in dj || 'end' in dj)));
  }
  const legacy = sample('rounds');
  delete legacy.releasedRounds;
  assert.deepEqual(decode(legacy).releasedRounds, [1, 2, 3, 4, 5]);
  assert.deepEqual(decode(sample('times')).releasedRounds, [1, 2, 3, 4, 5]);
});

test('partial round decoder rejects inconsistent counts, hidden assignments and leaked set times', () => {
  for (const releasedRounds of [null, 1, '1', [], [1,1], [0], [6], [false], [2.5], ['3'], [1,2,3,4,5,6]]) {
    assert.throws(() => decode({...partial(), releasedRounds}));
  }
  for (const mutate of [
    x => delete x.releasedRounds,
    x => delete x.artists.find(a => a.round === 1).round,
    x => x.artists.find(a => !a.round).round = 1,
    x => x.artists.find(a => !a.round).round = 2,
    x => x.artists.find(a => !a.round).round = null,
    x => x.artists[0].start = '2027-01-23T10:00:00.000Z',
    x => x.artists[1].end = '2027-01-23T10:30:00.000Z'
  ]) {
    const data = partial();
    mutate(data);
    assert.throws(() => decode(data));
  }
  for (const stage of ['times','lineup','hidden']) {
    assert.throws(() => decode({...sample(stage),releasedRounds:[1,3]}));
  }
});

test('withdrawal survives partial failures and older responses on the guest guide and venue screen',()=>{
  const read=releaseTracker();
  const visible=sample('lineup'), hidden={...sample('hidden'),revision:3};
  assert.equal(read(listing,visible).release.artists.length,25);
  assert.equal(read(undefined,hidden).release,null);
  assert.equal(read(listing,visible).release,null);
  assert.equal(read(listing,{...visible,revision:3}).release,null);
  const next={...visible,revision:4};
  assert.equal(read(listing,next).release.revision,4);
  assert.equal(read(listing,{...hidden,revision:5,eventWithdrawn:true}).listing,null);
  for(const bad of [undefined,{},next,{...next,revision:5,eventWithdrawn:true}]){
    const result=read(listing,bad);
    assert.equal(result.listing,null);
    assert.equal(result.release,null);
  }
  const restored=read(listing,{...visible,revision:5});
  assert.equal(restored.listing,listing);
  assert.equal(restored.release.revision,5);
  assert.equal(read(null,undefined).listing,null);
  assert.equal(read(listing,undefined).listing,null);
  assert.equal(read(listing,{...visible,revision:5}).listing,listing);
  assert.equal(read(listing,undefined).listing,listing);
  assert.throws(()=>decode({...visible,eventWithdrawn:true}));
  assert.throws(()=>decode({...hidden,eventWithdrawn:'true'}));
});

test('calendar never schedules an alarm at or before import time and excludes started sets', () => {
  const {artists,revision} = decode(sample());
  const [first,second] = artists.slice(21);
  const start = Date.parse(first.start);
  assert.match(calendar([first],listing,revision,start-600001), /TRIGGER:-PT10M/);
  for (const now of [start-600000,start-1000]) {
    const contents = calendar([first,second],listing,revision,now);
    const events = contents.split('BEGIN:VEVENT').slice(1);
    assert.equal(events.length,2);
    assert.doesNotMatch(events[0],/VALARM|TRIGGER/);
    assert.match(events[1],/TRIGGER:-PT10M/);
  }
  for (const now of [start,start+1,Date.parse(first.end)]) {
    assert.throws(()=>calendar([first],listing,revision,now));
  }
});

test('calendar rejects duplicate appearances and sets outside the published event', () => {
  const {artists,revision} = decode(sample());
  const now = Date.parse('2027-01-01T00:00:00Z');
  const first = artists[0];
  assert.throws(()=>calendar([first,first],listing,revision,now));
  assert.throws(()=>calendar([{...first,start:'2027-01-23T05:59:00.000Z'}],listing,revision,now));
  assert.throws(()=>calendar([{...first,end:'2027-01-23T15:00:01.000Z'}],listing,revision,now));
});

test('a contradictory schedule stays unavailable until a newer release even after another poll', () => {
  let displayed = null;
  const track = releaseTracker(() => displayed);
  const first = sample();
  const conflict = structuredClone(first);
  conflict.artists[0].end = new Date(Date.parse(first.artists[0].end) - 60000).toISOString();
  displayed = track(listing, first).release;
  assert.deepEqual(track(listing, first).release, displayed);
  assert.equal(track(listing, conflict).status, 'unavailable');
  displayed = null;
  for (const response of [first, conflict, undefined, first]) {
    assert.deepEqual(track(listing, response), {listing, release:null, status:'unavailable'});
  }
  assert.equal(track(null, undefined).status, 'withdrawn');
  assert.equal(track(listing, conflict).release, null);
  const revised = {...conflict, revision:first.revision + 1};
  assert.deepEqual(track(listing, revised).release, decode(revised));
});

test('conflicting profile and round announcements are never accepted at an already observed revision', () => {
  for (const stage of ['lineup', 'rounds', 'times']) {
    for (const change of [
      row => row.artists[0].bio = 'Different public artist bio',
      row => row.artists[0].instagram = 'https://www.instagram.com/fixture_changed/',
      row => row.artists[0].photo = 'https://showdownaus.com/api/portrait?id=' + 'b'.repeat(64),
      row => row.notice = 'Different public notice',
      row => row.artists[0].name = 'Different fixture name'
    ]) {
      const first = sample(stage), alternate = structuredClone(first), track = releaseTracker();
      change(alternate);
      assert.ok(track(listing, first).release);
      // Even clearing the displayed cards after a network failure or event
      // withdrawal cannot forget which content belonged to this revision.
      assert.equal(track(listing, undefined).release, null);
      assert.equal(track(null, undefined).status, 'withdrawn');
      assert.deepEqual(track(listing, alternate), {listing, release:null, status:'unavailable'});
      assert.equal(track(listing, first).release, null);
      assert.equal(track(listing, alternate).release, null);
      assert.ok(track(listing, {...alternate, revision:first.revision+1}).release);
    }
  }
  const first = sample('rounds'), changed = structuredClone(first), track = releaseTracker();
  [changed.artists[0].round, changed.artists[5].round] = [changed.artists[5].round, changed.artists[0].round];
  assert.ok(track(listing, first).release);
  assert.equal(track(listing, changed).release, null);
  const stageTrack = releaseTracker(), lineup = sample('lineup');
  const rounds = {...sample('rounds'),revision:lineup.revision,publishedAt:lineup.publishedAt};
  assert.ok(stageTrack(listing,lineup).release);
  assert.equal(stageTrack(listing,rounds).release,null);
  assert.equal(stageTrack(listing,lineup).release,null);
  assert.equal(stageTrack(listing,{...rounds,revision:lineup.revision+1}).release.stage,'rounds');
});

test('equivalent decoded feeds recover after failure or a whole-event mask at the same revision', () => {
  const track = releaseTracker(), first = sample('lineup');
  const equivalent = {...first, artists:[...first.artists].reverse().map(a=>({...a, unused:'ignored'}))};
  assert.deepEqual(track(listing, first).release, decode(first));
  assert.equal(track(listing, undefined).status, 'unavailable');
  assert.deepEqual(track(listing, equivalent).release, decode(first));
  const mask = {...sample('hidden'),revision:first.revision,publishedAt:first.publishedAt,eventWithdrawn:true};
  assert.equal(track(listing, mask).status, 'withdrawn');
  assert.deepEqual(track(listing, equivalent).release, decode(first));
});
