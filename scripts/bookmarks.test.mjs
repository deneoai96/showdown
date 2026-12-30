import test from 'node:test';
import assert from 'node:assert/strict';
import {createBookmarks} from '../public/bookmarks.js';

function fixture() {
  const data=new Map();
  const host={localStorage:{
    getItem(key) { if (host.readBlocked) throw Error(); return data.get(key) ?? null; },
    setItem(key,value) { if (host.full) throw Error(); data.set(key,value); }
  }};
  return {host,data,open:(edition='one')=>createBookmarks(edition,host)};
}
const key='showdown.saved.one';

test('stale pages merge edits, preserving unseen IDs and independent editions',async()=>{
  const {data,open}=fixture();
  const a=open(), b=open(), other=open('two');
  await a.set('dj-a',true);
  await b.set('dj-b',true);
  await other.set('dj-c',true);
  assert.deepEqual(JSON.parse(data.get(key)),['dj-a','dj-b']);
  assert.equal(a.sync({key:'showdown.saved.two'}),false);
  await a.set('dj-a',false);
  assert.deepEqual(JSON.parse(data.get(key)),['dj-b']);
  assert.equal(other.has('dj-b'),false);
  assert.equal(other.has('dj-c'),true);
});

test('failed reads cannot overwrite existing picks and writes only retry on user edits',async()=>{
  const {host,data,open}=fixture();
  data.set(key,'["dj-a"]');
  host.readBlocked=true;
  const a=open();
  await a.set('dj-b',true);
  assert.equal(a.temporary,true);
  assert.equal(a.has('dj-b'),true);
  assert.equal(data.get(key),'["dj-a"]');
  host.readBlocked=false;
  host.full=true;
  await a.set('dj-a',false);
  host.full=false;
  data.set(key,'["dj-a","dj-c"]');
  a.sync();
  assert.equal(a.has('dj-a'),false);
  assert.equal(a.has('dj-c'),true);
  assert.equal(data.get(key),'["dj-a","dj-c"]');
  await a.set('dj-d',true);
  assert.equal(a.temporary,false);
  assert.deepEqual(JSON.parse(data.get(key)).sort(),['dj-b','dj-c','dj-d']);
});

test('explicit clearing in another tab also discards unsaved changes',async()=>{
  const {host,data,open}=fixture();
  const a=open();
  host.full=true;
  await a.set('dj-a',true);
  a.sync({key:null,newValue:null});
  host.full=false;
  await a.set('dj-b',true);
  assert.deepEqual(JSON.parse(data.get(key)),['dj-b']);
});

test('malformed storage stays untouched, individual non-ID fields are never copied',async()=>{
  const {data,open}=fixture();
  data.set(key,'{');
  const a=open();
  await a.set('dj-b',true);
  assert.equal(data.get(key),'{');
  data.set(key,'["dj-a","dj-a",null,{}, "invalid"]');
  await a.set('invalid',true);
  await a.set('dj-c',true);
  assert.deepEqual(JSON.parse(data.get(key)),['dj-a','dj-b','dj-c']);
});

test('writers re-read inside the lock and degrade safely if locks are blocked',async()=>{
  const {data,open,host}=fixture();
  const a=open();
  host.navigator={locks:{request:async(name,run)=>{
    assert.equal(name,key);
    data.set(key,'["dj-a"]');
    run();
  }}};
  await a.set('dj-b',true);
  assert.deepEqual(JSON.parse(data.get(key)),['dj-a','dj-b']);
  host.navigator.locks.request=async()=>{throw Error('blocked');};
  await a.set('dj-c',true);
  assert.deepEqual(JSON.parse(data.get(key)),['dj-a','dj-b','dj-c']);
});
