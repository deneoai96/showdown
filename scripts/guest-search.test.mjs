import test from 'node:test';
import assert from 'node:assert/strict';
import {seed, initialTime, initialRevision} from '../backstage/seed.js';
import {approvedArtistLink, release, sanitise} from '../public/admin/model.js';
import {createArtistSearch, decodeLineup} from '../public/lineup/release.js';
import {melbourne} from './event.mjs';

const publish = draft => release(sanitise(draft), 'lineup', initialRevision, initialTime);
const decode = feed => decodeLineup(feed, melbourne).artists;
const handle = url => url.split('/')[3];

test('all Melbourne profile handles find the approved ID without reordering the guide', () => {
  const draft = seed();
  const artists = decode(publish(draft));
  const search = createArtistSearch(artists);
  assert.equal(artists.length, 25);
  assert.deepEqual(search(''), artists);
  assert.deepEqual(search('@'), artists);
  for (const {id, instagram, name} of draft.artists) {
    const key = handle(instagram);
    assert.deepEqual(search('  @' + key.toUpperCase() + '  ').map(a => a.id), [id]);
    for (const query of [key.replace(/[._]/g, ''), name.replace(/[^a-z0-9]/gi, '')]) {
      assert.ok(search(query).some(a => a.id === id), query);
    }
  }
});

test('only the published Instagram field is searchable, never a draft or another link', () => {
  const draft = seed();
  const first = draft.artists[0];
  const query = '@' + handle(first.instagram);
  first.profileOK = false;
  const artists = decode(publish(draft));
  assert.deepEqual(createArtistSearch(artists)(query), []);
  assert.ok(artists.some(a => a.id === first.id));
  const feed = publish(draft);
  Object.assign(feed.artists.find(a => a.id === first.id), {
    website:first.instagram, bio:query, listen:query, notes:query
  });
  const search = createArtistSearch(decode(feed));
  assert.deepEqual(search(query), []);
  assert.deepEqual(search(query.slice(1)), []);
});

test('invalid or ambiguous destinations do not produce guest links or search hits', () => {
  const feed = publish(seed());
  const [first, second] = feed.artists;
  const original = first.instagram;
  for (const path of ['accounts/', 'reel/', 'p/example/', 'a..b/', 'test/?ref=x',
      'example/#x', 'a/../example/', 'a%2Eb/', '.test/', 'A/', 'a'.repeat(31) + '/']) {
    first.instagram = 'https://www.instagram.com/' + path;
    assert.equal(approvedArtistLink('instagram_url', first.instagram), false);
    const artists = decode(feed);
    assert.equal(artists.find(a => a.id === first.id).instagram, '', path);
    assert.equal(createArtistSearch(artists)('@').length, 24);
  }
  first.instagram = second.instagram = original;
  const artists = decode(feed);
  assert.equal(artists.length, 25);
  assert.equal(createArtistSearch(artists)('@').length, 23);
  assert.deepEqual(createArtistSearch(artists)('@' + handle(original)), []);
});

test('accent folding and compact names preserve city and genre terms and literal handle prefixes', () => {
  const feed = publish(seed());
  const a = feed.artists[0];
  Object.assign(a, {name:'Fíxture / A-01', genres:'Sample Genre', city:'Tést City',
                    instagram:'https://www.instagram.com/qa.one_01/'});
  const search = createArtistSearch(decode(feed));
  for (const q of ['fixturea01', 'test sample fixt', 'QaOne01', '@QA.ON', '@qa.one_', 'city genre']) {
    assert.deepEqual(search(q).map(x => x.id), [a.id], q);
  }
  for (const q of ['@qaone', '@one', '@fixture', '@qa.one.', '@@qa', 'sample absent']) {
    assert.deepEqual(search(q), [], q);
  }
});
