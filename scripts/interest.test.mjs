import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {onRequest} from '../functions/api/interest.js';

const env={
  SUPABASE_URL:'https://tnagrhznsoieoqozeycw.supabase.co',
  SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
  SHOWDOWN_INTEREST_KEY:'1'.repeat(64),
  RESEND_API_KEY:'re_fixture'
};
const body={artist_name:' Demo DJ ',city:' Melbourne ',email:'Dj@Example.COM',consent:true,website:''};
const created={status:'created',id:'9ecae655-ffaa-4816-b900-76572698ef30',email:'dj@example.com'};
const primary='https://showdownaus.com';
const other='https://showdownaus.pages.dev';
function post(data=body,{host=primary,origin=host,method='POST',type='application/json',ip='192.0.2.1'}={}){
  return new Request(host+'/api/interest',{method,headers:{Origin:origin,'Content-Type':type,'CF-Connecting-IP':ip},
    body:method==='GET'?undefined:typeof data==='string'?data:JSON.stringify(data)});
}
function simulate(t,responses=[]){
  const calls=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls.push({url,...options,payload:JSON.parse(options.body)});
    const value=responses.shift();
    if(value instanceof Error)throw value;
    return value instanceof Response?value:Response.json(value);
  });
  async function submit(request,settings=env){
    const tasks=[];
    const r=await onRequest({request,env:settings,waitUntil:task=>tasks.push(task)});
    await Promise.all(tasks);
    assert.match(r.headers.get('cache-control'),/no-store/);
    assert.deepEqual(await r.json(),{ok:r.status===200});
    return r.status;
  }
  return {calls,submit};
}

test('a page visitor must opt in and supply valid, bounded data',async t=>{
  const {calls,submit}=simulate(t);
  for (const change of [{city:'  '},{artist_name:'a'.repeat(81)},{email:'joe\r\n@site.com'},
    {email:'a..b@example.com'},{email:'@example.org'},{email:'a@localhost'},{city:'\u2014'},
    {email:'a@domain.co,b@domain.co'},{consent:false},{consent:'true'},{website:'spam'}]) {
    assert.ok([400,422].includes(await submit(post({...body,...change}))));
  }
  assert.equal(await submit(post('{')),400);
  assert.equal(await submit(post('x'.repeat(4097))),400);
  assert.equal(await submit(post(body,{method:'GET'})),405);
  assert.equal(await submit(post(body,{type:'text/plain'})),415);
  assert.equal(await submit(post(body,{origin:'https://other.invalid'})),403);
  assert.equal(await submit(post(body,{host:'https://other.invalid'})),403);
  assert.equal(await submit(post(body,{ip:''})),503);
  assert.equal(await submit(post(),{...env,SUPABASE_URL:'https://other.invalid'}),503);
  assert.equal(await submit(post(),{...env,SHOWDOWN_INTEREST_KEY:''}),503);
  assert.equal(calls.length,0);
});

test('only a valid commit triggers a private, idempotent email and acknowledgement',async t=>{
  const {calls,submit}=simulate(t,[created,{id:'receipt'},true]);
  assert.equal(await submit(post()),200);
  assert.equal(calls.length,3);
  const [commit,email,mark]=calls;
  assert.equal(commit.url,env.SUPABASE_URL+'/rest/v1/rpc/submit_showdown_interest');
  assert.match(commit.payload.p_bucket,/^[a-f0-9]{64}$/);
  assert.equal(commit.payload.p_artist_name,'Demo DJ');
  assert.equal(commit.payload.p_city,'Melbourne');
  assert.equal(commit.headers['x-showdown-interest'],env.SHOWDOWN_INTEREST_KEY);
  assert.equal(commit.payload.p_consent,true);
  assert.ok(!JSON.stringify(calls).includes('192.0.2.1'));
  assert.equal(email.url,'https://api.resend.com/emails');
  assert.equal(email.headers['Idempotency-Key'],'showdown-interest/'+created.id);
  assert.equal(email.payload.from,'SHOWDOWN <admin@showdownaus.com>');
  assert.deepEqual(email.payload.to,[created.email]);
  assert.equal(email.payload.reply_to,'admin@showdownaus.com');
  assert.doesNotMatch(email.body,/\u2014|Demo DJ|Melbourne/);
  assert.equal(mark.url,env.SUPABASE_URL+'/rest/v1/rpc/mark_showdown_interest_sent');
  assert.deepEqual(mark.payload,{p_id:created.id});
});

test('duplicates are indistinguishable, and unconfirmed writes cannot send',async t=>{
  const {calls,submit}=simulate(t,[{status:'duplicate'},{status:'limited'},{status:'invalid'},
    new Error('offline'),new Response('',{status:500}),{status:'created'},null,{...created,email:'different@example.org'}]);
  for (const status of [200,429,422,503,503,503,503,503])assert.equal(await submit(post(body,{host:other})),status);
  assert.equal(calls.length,8);
  assert.ok(calls.every(x=>x.url.endsWith('submit_showdown_interest')));
});
test('a rejected confirmation leaves the registration saved and unmarked',async t=>{
  const log=t.mock.method(console,'error',()=>{});
  const {calls,submit}=simulate(t,[created,new Response('',{status:403})]);
  assert.equal(await submit(post()),200);
  assert.equal(calls.length,2);
  assert.equal(log.mock.callCount(),1);
  assert.ok(!JSON.stringify(log.mock.calls[0].arguments).includes(created.email));
});
test('lost provider response retries with identical details and key',async t=>{
  const {calls,submit}=simulate(t,[{...created,status:'pending'},new Error('lost'),{id:'receipt'},true]);
  assert.equal(await submit(post()),200);
  assert.equal(calls.length,4);
  assert.equal(calls[1].body,calls[2].body);
  assert.equal(calls[1].headers['Idempotency-Key'],calls[2].headers['Idempotency-Key']);
});
test('only approved endpoints invoke Pages Functions, and link and consent match',async()=>{
  const routes=JSON.parse(await readFile('public/_routes.json','utf8'));
 assert.deepEqual(routes.include,['/api/voting','/api/interest','/api/backstage','/api/lineup','/api/portrait','/lineup.json','/showdown.ics','/event.json','/tickets','/directions']);
  const html=await readFile('index.template.html','utf8');
  assert.match(html,/href="#interest"/);
  assert.match(html,/id="interest-form"[^>]*action="\/api\/interest"/);
  const consent=html.match(/<span>(I agree to [^<]+)<\/span>/)[1];
  const sql=await readFile('supabase/migrations/20261229113500_showdown_interest.sql','utf8');
  assert.ok(sql.includes(consent));
  for(const path of ['index.template.html','public/site.js','public/site.css'])
    assert.doesNotMatch(await readFile(path,'utf8'),/RESEND_API_KEY|SHOWDOWN_INTEREST_KEY|service_role|sb_publishable_/);
});
