import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {melbourne} from './event.mjs';
import {validateLineup} from './lineup.mjs';

const source = JSON.parse(await readFile(new URL('../data/melbourne-2027.json',import.meta.url),'utf8'));
const poster = [
  'BASSBREWER','BASSKAT','BINDI','BUDSON','BUFFY','CALL ME JOSH','CAPSLACH','CYPREX',
  'DOS','DREER','MEEKS','JJRODEO','JWALKER','KARDIA','KTRAPS','MOSHLA BOYS','NUKED',
  'OPERATOR','DJ QUALITY TIME','REAL FAYK','REGNANS','TAAPE','VISALA','WHICH HAZEL?','YASUMI'
];

test('Melbourne lists the approved artist names in poster order',()=>{
  const names = source.artists.map(artist=>artist.display_name);
  assert.deepEqual(names, poster,
    'Check the artist count, spelling and order against the approved Melbourne poster.');
});

test('the public feed matches the event and preserves the supplied artist IDs',()=>{
  const feed = validateLineup(structuredClone(source),melbourne);
  assert.deepEqual(feed,source);
  assert.equal(feed.slug,melbourne.slug);
  assert.equal(feed.artists.length,melbourne.contestant_count);
  const ids = feed.artists.map(artist=>artist.id);
  for(const id of ids) assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(new Set(ids).size,ids.length);
  const changed = structuredClone(source);
  changed.revision++;
  changed.artists.reverse();
  const updated = validateLineup(changed,melbourne);
  assert.equal(updated.revision,source.revision+1);
  assert.deepEqual(updated.artists,[...source.artists].reverse());
});

test('wrong events, withdrawals, bad versions and mismatched counts fail validation',()=>{
  for(const patch of [
    {slug:'sydney-2027'}, {published:false}, {published:'true'}, {schema_version:0},
    {revision:0}, {revision:1.5}, {artists:source.artists.slice(1)}
  ]) assert.throws(()=>validateLineup({...structuredClone(source),...patch},melbourne));
  for(const patch of [{contestant_count:20},{published:false},{slug:'sydney-2027'}])
    assert.throws(()=>validateLineup(structuredClone(source),{...melbourne,...patch}));
});

test('private fields, Stage links and competition assignments cannot enter the public feed',()=>{
  for(const patch of [{email:'test@example.com'},{stage_url:'https://example.com'},{round:2},{slot:1}]){
    const raw = structuredClone(source);
    Object.assign(raw.artists[0],patch);
    assert.throws(()=>validateLineup(raw,melbourne));
  }
  assert.throws(()=>validateLineup({...structuredClone(source),assignments:[]},melbourne));
});

test('artist profiles are optional, independent and preserve the artist ID',()=>{
  const instagram_url='https://www.instagram.com/dj_example.01/';
  const soundcloud_url='https://soundcloud.com/example_01-az';
  for (const links of [{},{instagram_url},{soundcloud_url},{instagram_url,soundcloud_url}]) {
    const raw=structuredClone(source);
    const {id,display_name}=raw.artists[0];
    raw.artists[0]={id,display_name,...links};
    assert.deepEqual(validateLineup(raw,melbourne).artists[0],raw.artists[0]);
  }
});

test('profiles reject unsafe hosts, aliases, duplicate destinations, mixes and tracking links',()=>{
  for (const [field,invalid] of Object.entries({
    instagram_url:[
      'http://www.instagram.com/example/','https://www.instagram.com.example.org/dj/',
      'https://www.instagram.com@other.example/dj/','https://www.instagram.com/dj/?share=1',
      'https://www.instagram.com/accounts/','https://www.instagram.com/p/123/',
      'https://www.instagram.com/../','https://www.instagram.com/a..b/'
    ],
    soundcloud_url:[
      'https://on.soundcloud.com/short','https://soundcloud.com/name/mix',
      'https://soundcloud.com/name#part','https://soundcloud.com/name?tracking=1',
      'https://soundcloud.com/name%2Fsecond','https://soundcloud.com/discover',
      'https://soundcloud.com/name" onclick="bad','//soundcloud.com/name'
    ]
  })) {
    for (const value of [...invalid,null,[],false,'','javascript:alert(1)']) {
      const raw=structuredClone(source);
      raw.artists[0][field]=value;
      assert.throws(()=>validateLineup(raw,melbourne));
    }
    const raw=structuredClone(source);
    const duplicate=field==='instagram_url'?'https://www.instagram.com/test_dj/':'https://soundcloud.com/test_dj';
    raw.artists[0][field]=raw.artists[1][field]=duplicate;
    assert.throws(()=>validateLineup(raw,melbourne));
  }
});

test('malformed IDs, empty names and duplicate identities fail validation',()=>{
  for(const patch of [
    {id:'artist-01'}, {id:'00000000-0000-1000-8000-000000000001'}, {id:source.artists[1].id},
    {display_name:''}, {display_name:'   '}, {display_name:'<script>'}, {display_name:'X'.repeat(81)},
    {display_name:source.artists[1].display_name}, {display_name:source.artists[1].display_name.toLowerCase()}
  ]){
    const raw = structuredClone(source);
    Object.assign(raw.artists[0],patch);
    assert.throws(()=>validateLineup(raw,melbourne));
  }
});

test('the five additional public Instagram links and two linked artist profiles stay paired',()=>{
  const lineup=validateLineup(source,melbourne);
  for(const [name,instagram,soundcloud] of [
    ['BASSBREWER','jessjes_','basssbrewer'],['DOS','ca1dz','ca1dz'],
    ['MEEKS','j.meeks__'],['REAL FAYK','just_keep_wingin_it'],['TAAPE','taape.wav']
  ]){
    const artist=lineup.artists.find(a=>a.display_name===name);
    assert.equal(artist.instagram_url,'https://www.instagram.com/'+instagram+'/');
    if(soundcloud) assert.equal(artist.soundcloud_url,'https://soundcloud.com/'+soundcloud);
  }
});
