import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequest} from '../functions/showdown.ics.js';
import {melbourne} from './event.mjs';

const env={SUPABASE_URL:'https://tnagrhznsoieoqozeycw.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_testonly'};
const request=(method='GET')=>new Request('https://showdownaus.com/showdown.ics',{method});
const source=(rows,status=200,type='application/json')=>async(url,opts)=>{
  assert.equal(url.pathname,'/rest/v1/showdown_events');
  assert.equal(url.searchParams.get('published'),'eq.true');
  assert.equal(opts.headers.apikey,env.SUPABASE_PUBLISHABLE_KEY);
  return new Response(status===200?JSON.stringify(rows):'',{status,headers:{'content-type':type}});
};

test('raw calendar GET is generated from the current published event',async()=>{
  const response=await onRequest({request:request(),env,fetch:source([melbourne])});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('content-type'),'text/calendar; charset=utf-8');
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal(response.headers.get('content-disposition'),'attachment; filename="SHOWDOWN-Melbourne.ics"');
  const body=await response.text();
  assert.match(body,/DTSTART:20270123T060000Z\r\nDTEND:20270123T150000Z/);
  assert.match(body,/UID:melbourne-2027@showdownaus.com\r\n/);
});

test('HEAD has the same verified calendar metadata without a body',async()=>{
  const response=await onRequest({request:request('HEAD'),env,fetch:source([melbourne])});
  assert.equal(response.status,200);
  const length=response.headers.get('content-length');
  const get=await onRequest({request:request(),env,fetch:source([melbourne])});
  assert.equal(length,String(new TextEncoder().encode(await get.text()).byteLength));
  assert.equal(await response.text(),'');
});

test('whole-event withdrawal fails closed while a roster-only hidden release keeps the calendar',async()=>{
  const withdrawn=await onRequest({request:request(),env,fetch:source([])});
  assert.equal(withdrawn.status,404);
  assert.equal(await withdrawn.text(),'');
  const rosterOnly=await onRequest({request:request(),env,fetch:source([melbourne])});
  assert.equal(rosterOnly.status,200);
});

test('malformed, partial and unavailable event responses never serve the build-time file',async()=>{
  for (const fetch of [
    source([{...melbourne,published:false}]),
    source([melbourne],206),
    source([],200,'text/html'),
    async()=>{throw Error('offline')}
  ]) {
    const response=await onRequest({request:request(),env,fetch});
    assert.equal(response.status,503);
    assert.equal(await response.text(),'');
  }
});

test('only GET and HEAD are allowed',async()=>{
  const response=await onRequest({request:request('POST'),env,fetch:source([melbourne])});
  assert.equal(response.status,405);
  assert.equal(response.headers.get('allow'),'GET, HEAD');
});
