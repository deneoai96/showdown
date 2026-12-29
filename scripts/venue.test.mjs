import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {melbourne} from './event.mjs';
import {venueLinks} from './venue.mjs';

test('SHOWDOWN starts in Transit mode for both providers and sends no origin',()=>{
  const {apple,google,pinned,didi,uber}=venueLinks(melbourne);
  assert.equal(pinned,true);
  const destination='2 Peel St, Collingwood VIC 3066, Australia';
  assert.equal(new URL(apple).origin,'https://maps.apple.com');
  assert.deepEqual(Object.fromEntries(new URL(apple).searchParams),{daddr:destination,dirflg:'r'});
  assert.equal(new URL(google).origin,'https://www.google.com');
  assert.deepEqual(Object.fromEntries(new URL(google).searchParams),{
    api:'1',destination,travelmode:'transit',destination_place_id:'ChIJ0QYtt9xD1moRxYspVJFm9GY'
  });
  const ride=new URL(uber);
  assert.equal(ride.origin,'https://m.uber.com');
  assert.equal(ride.searchParams.get('pickup'),'my_location');
  assert.deepEqual(JSON.parse(ride.searchParams.get('drop[0]')),{
    latitude:-37.804854,longitude:144.983709,addressLine1:'QQQ ST. Park',addressLine2:destination
  });
  assert.equal(didi,'https://global-rides-passenger.onelink.me/xNlo/globalhomepage');
});

test('a venue change cannot inherit the old map, Google place or Uber pin',()=>{
  for (const changed of [{venue:'New venue'},{address:'1 New Road, A & B'}]){
    const event={...melbourne,...changed};
    const {apple,google,uber,pinned}=venueLinks(event);
    assert.equal(pinned,false);
    assert.equal(new URL(google).searchParams.has('destination_place_id'),false);
    assert.equal(new URL(uber).searchParams.has('drop[0]'),false);
    assert.equal(new URL(google).searchParams.get('destination'),event.address+', Australia');
    assert.equal(new URL(apple).searchParams.get('daddr'),event.address+', Australia');
  }
});

test('the local map has a matched centre and attribution, without scripts or external imagery',async()=>{
  const map=await readFile('data/qqq-st-park.svg','utf8');
  const point=JSON.parse(new URL(venueLinks(melbourne).uber).searchParams.get('drop[0]'));
  assert.ok(map.includes(point.latitude+', '+point.longitude));
  assert.ok(map.includes('OpenStreetMap contributors'));
  assert.doesNotMatch(map,/<(?:script|image|foreignObject)\b|\bhref=/i);
});
