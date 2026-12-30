import test from 'node:test';
import assert from 'node:assert/strict';
import {getEvent,validate,calendar,melbourne,dateText} from './event.mjs';
const env={SUPABASE_URL:'https://tnagrhznsoieoqozeycw.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_testonly'};
test('bundled event is available without network',async()=>{
  assert.deepEqual((await getEvent({},()=>{throw Error()})).event,melbourne);
});
test('reader only requests published fields of this event',async()=>{
  const {event}=await getEvent(env,async(url,opts)=>{
    assert.equal(url.origin,env.SUPABASE_URL);
    assert.equal(url.pathname,'/rest/v1/showdown_events');
    assert.equal(url.searchParams.get('slug'),'eq.melbourne-2027');
    assert.equal(url.searchParams.get('published'),'eq.true');
    assert.equal(opts.headers.apikey,env.SUPABASE_PUBLISHABLE_KEY);
    return Response.json([{...melbourne,extra:'not included'}]);
  });
  assert.deepEqual(melbourne,event);
});
test('only an authoritative empty published query produces an unavailable listing',async()=>{
  const {event}=await getEvent(env,async()=>Response.json([]));
  assert.equal(event,null);
  for (const rows of [[{...melbourne,published:false}],null,{},[melbourne,melbourne]])
    await assert.rejects(getEvent(env,async()=>Response.json(rows)));
  await assert.rejects(getEvent(env,async()=>new Response('',{status:403})),/403/);
  await assert.rejects(getEvent(env,async()=>Response.json([],{status:206})),/206/);
  await assert.rejects(getEvent(env,async()=>{throw new Error('offline')}),/offline/);
  await assert.rejects(getEvent({CF_PAGES:'1',CF_PAGES_BRANCH:'main'}),/Production requires/);
});

test('Melbourne checkout cannot drift to a different Resident Advisor listing',()=>{
  for (const url of ['https://ra.co/events/123','https://ra.co/events/2581346?x=1','https://ra.co/events/2581346#extra'])
    assert.throws(()=>validate({...melbourne,ticket_url:url}));
  assert.equal(validate(melbourne).ticket_url,'https://ra.co/events/2581346');
});

test('published UTC and offset timestamps must be real dates and include a valid time zone',()=>{
  for (const starts_at of ['2026-02-30T12:00:00Z','2026-02-29T12:00:00Z','2026-01-01T24:00:00Z',
    '2027-01-23T06:00:00','2027-01-23T06:00:00+11:77','Jan 23 2027 06:00:00Z'])
    assert.throws(()=>validate({...melbourne,starts_at}));
  for (const starts_at of ['2027-01-23T06:00:00Z','2027-01-23T06:00:00.000000+00:00',melbourne.starts_at])
    assert.equal(Date.parse(validate({...melbourne,starts_at}).starts_at),Date.parse(melbourne.starts_at));
});
test('rejects secrets and unrelated projects before issuing a request',async()=>{
  for (const overrides of [{SUPABASE_URL:'https://another.supabase.co'},{SUPABASE_PUBLISHABLE_KEY:'sb_secret_testonly'},{SUPABASE_URL:''},{SUPABASE_PUBLISHABLE_KEY:''}])
    await assert.rejects(getEvent({...env,...overrides},()=>{throw Error('attempted network')}),/Expected/);
});
test('overnight event is converted to UTC with Melbourne daylight saving',()=>{
  const body=calendar(melbourne);
  assert.match(body,/DTSTAMP:\d{8}T\d{6}Z\r\n/);
  assert.match(body,/DTSTART:20270123T060000Z\r\nDTEND:20270123T150000Z/);
  assert.equal(dateText(melbourne.ends_at,{day:'numeric'}),'24');
  assert.ok(body.includes('Collingwood VIC 3066'));
});
test('ticket origin, valid dates, round counts and calendar safety are enforced',()=>{
 for (const data of [{ticket_url:'https://ra.co.other.test/events/2581346'},{starts_at:'invalid'},{ends_at:melbourne.starts_at},{round_count:0},{round_count:6},{venue:'test\nX:'},{city:'Melbourne\u2014Victoria'}])
   assert.throws(()=>validate({...melbourne,...data}));
});

test('calendar folds long locations on UTF-8 boundaries and preserves one escaped event',()=>{
  const venue='Fixture, '+ '\u{1f3b5}'.repeat(30);
  const address='A; B\\C, '+ '\u00e9'.repeat(90);
  const body=calendar(validate({...melbourne,venue,address}));
  const lines=body.split('\r\n');
  assert.ok(lines.some(line=>line.startsWith(' ')));
  for(const line of lines) {
    assert.ok(Buffer.byteLength(line)<=75);
    assert.equal(Buffer.from(line).toString(),line);
  }
  const unfolded=body.replaceAll('\r\n ','');
  assert.ok(unfolded.includes('LOCATION:Fixture\\, '+ '\u{1f3b5}'.repeat(30)+'\\, A\\; B\\\\C\\, '+ '\u00e9'.repeat(90)+'\r\n'));
  assert.ok(unfolded.includes('UID:melbourne-2027@showdownaus.com\r\n'));
  assert.ok(unfolded.includes('URL:https://ra.co/events/2581346\r\n'));
  assert.equal(unfolded.match(/BEGIN:VEVENT/g).length,1);
});
