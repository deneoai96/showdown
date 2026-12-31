// Offline integration QA. Install @electric-sql/pglite@0.6.4 under .wrangler/pg
// or set QA_POSTGRES to the local package directory or package.json path.
// No deployed database, local credentials, email provider or network fallback.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dep = resolve(process.env.QA_POSTGRES || join(root, '.wrangler/pg'));
const local = createRequire(dep.endsWith('package.json') ? dep : join(dep, 'package.json'));
const digest = text => createHash('sha256').update(text, 'utf8').digest('hex');
const origin = 'https://showdownaus.com';
const env = Object.freeze({
  SUPABASE_URL: 'https://tnagrhznsoieoqozeycw.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_dummy',
  SHOWDOWN_BACKSTAGE_KEY: 'ab'.repeat(32),
  RESEND_API_KEY: 're_offline'
});
const rest = env.SUPABASE_URL + '/rest/v1/';
const rpc = rest + 'rpc/showdown_backstage_v1';
const events = rest + 'showdown_events?select=slug&slug=eq.melbourne-2027&published=eq.true';
const accounts = new Map([['dene@example.invalid','Dene'], ['joel@example.invalid','Joel']]);
const messages = [];
const operations = new Set();
let db, pages, failure, rpcCount = 0, eventCount = 0;

// Install the guard before loading either the worker or the WASM runtime.
// Retain the first failure because the Pages handler maps exceptions to HTTP 503.
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  try {
    const req = new Request(input, init);
    const headers = Object.fromEntries(req.headers);
    if (req.method === 'POST' && req.url === 'https://api.resend.com/emails') {
      assert.equal(headers.authorization, 'Bearer ' + env.RESEND_API_KEY);
      const body = await req.json();
      assert.equal(body.to?.length, 1);
      assert.ok(accounts.has(body.to[0]), 'Mock mail must target a fixture account');
      const code = body.text.match(/\b\d{8}\b/)?.[0];
      assert.ok(code, 'No sign-in code in mock mail');
      messages.push({to:body.to[0], code});
      return Response.json({id:'offline-' + messages.length});
    }
    assert.equal(headers.apikey, env.SUPABASE_PUBLISHABLE_KEY);
    if (req.method === 'GET' && req.url === events) {
      eventCount++;
      const rows = await db.transaction(async tx => {
        await tx.exec('SET LOCAL ROLE anon');
        return (await tx.query("SELECT slug FROM public.showdown_events WHERE slug='melbourne-2027' AND published")).rows;
      });
      return Response.json(rows);
    }
    if (req.method === 'POST' && req.url === rpc) {
      rpcCount++;
      assert.equal(headers['x-showdown-backstage'], env.SHOWDOWN_BACKSTAGE_KEY);
      const body = await req.json();
      assert.deepEqual(Object.keys(body), ['p_ops']);
      assert.ok(Array.isArray(body.p_ops) && body.p_ops.length);
      for (const {op} of body.p_ops) operations.add(op);
      // Match PostgREST's per-request role and local header settings. Submit
      // only a JSONB parameter to the real migration's RPC, never client SQL.
      const result = await db.transaction(async tx => {
        await tx.exec('SET LOCAL ROLE anon');
        await tx.query("SELECT set_config('request.headers',$1,true)", [JSON.stringify(headers)]);
        const {rows} = await tx.query('SELECT public.showdown_backstage_v1($1::jsonb) AS result', [JSON.stringify(body.p_ops)]);
        return rows[0].result;
      });
      return Response.json(result);
    }
    if (req.method === 'POST' && req.url === rest + 'rpc/showdown_backstage_receipt_v1') {
      assert.equal(headers['x-showdown-backstage'],env.SHOWDOWN_BACKSTAGE_KEY);
      const body=await req.json();
      assert.deepEqual(Object.keys(body),['p_hash']);
      const result=await db.transaction(async tx=>{
        await tx.exec('SET LOCAL ROLE anon');
        await tx.query("SELECT set_config('request.headers',$1,true)",[JSON.stringify(headers)]);
        return (await tx.query('SELECT public.showdown_backstage_receipt_v1($1) AS result',[body.p_hash])).rows[0].result;
      });
      return Response.json(result);
    }
    throw Error('Unrecognised outbound request blocked by offline QA.');
  } catch (error) {
    // Do not include query arguments, cookies, email bodies or fixture codes.
    failure ??= error.code && error.severity
      ? Error('Local SQL ' + error.code + ': ' + error.message + (error.where ? ' (' + error.where + ')' : ''))
      : error;
    throw failure;
  }
};

async function setup() {
  const {PGlite} = local('@electric-sql/pglite');
  db = new PGlite();
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;');
  const directory = join(root, 'supabase/migrations');
  const files = await readdir(directory);
  for (const suffix of ['_showdown_events.sql', '_showdown_backstage.sql','_showdown_artist_receipts.sql']) {
    const found = files.filter(f => f.endsWith(suffix));
    assert.equal(found.length, 1, 'Expected one local ' + suffix + ' migration');
    const sql = await readFile(join(directory, found[0]), 'utf8');
    assert.ok(sql.trim(), 'Missing SQL in ' + found[0]);
    await db.exec(sql);
  }
  await assert.rejects(db.transaction(async tx => {
    await tx.exec('SET LOCAL ROLE anon');
    await tx.query("SELECT set_config('request.headers',$1,true)", [JSON.stringify({'x-showdown-backstage':env.SHOWDOWN_BACKSTAGE_KEY})]);
    await tx.query('SELECT public.showdown_backstage_v1($1::jsonb)', [JSON.stringify([{op:'publication',args:[]}])]);
  }), {code:'42501'}, 'The new gate must start closed');
  await db.query('INSERT INTO showdown_backstage.gate(key_sha256) VALUES ($1)', [digest(env.SHOWDOWN_BACKSTAGE_KEY)]);
  const receiptCheck=await readFile(join(root,'supabase/tests/artist-receipts-check.sql'),'utf8');
  assert.ok(Object.values((await db.query(receiptCheck)).rows[0]).every(x=>x===true));
  for(const [role,header] of [['anon',{}],['anon',{'x-showdown-backstage':'0'.repeat(64)}],['authenticated',{'x-showdown-backstage':env.SHOWDOWN_BACKSTAGE_KEY}],['service_role',{'x-showdown-backstage':env.SHOWDOWN_BACKSTAGE_KEY}]]){
   await assert.rejects(db.transaction(async tx=>{
    await tx.exec('SET LOCAL ROLE '+role);
    await tx.query("SELECT set_config('request.headers',$1,true)",[JSON.stringify(header)]);
    await tx.query('SELECT public.showdown_backstage_receipt_v1($1)',['a'.repeat(64)]);
   }),{code:'42501'});
  }
  const {owners} = await import('../../backstage/owners.js');
  owners.clear();
  for (const [email, actor] of accounts) owners.set(digest(email), actor);
  ({pages} = await import('../../backstage/server.js'));
}

async function dispatch(path, init) {
  const response = await pages({request:new Request(origin + path, init), env});
  if (failure) throw failure;
  assert.match(response.headers.get('cache-control') || '', /no-store/);
  return response;
}
async function publicData(path = '/api/lineup') {
  const response = await dispatch(path);
  assert.equal(response.status, 200, path);
  return response.json();
}
async function post(action, fields = {}, cookie = '', expected = 200) {
  const response = await dispatch('/api/backstage', {
    method:'POST',
    headers:{Origin:origin, Cookie:cookie, 'Content-Type':'application/json', 'CF-Connecting-IP':'192.0.2.45'},
    body:JSON.stringify({...fields, action})
  });
  const body = await response.json();
  if (expected !== null) assert.equal(response.status, expected, action + ' returned ' + response.status + ' ' + (body.error || ''));
  return {body, status:response.status, cookie:response.headers.get('set-cookie')?.split(';')[0]};
}
async function login(email) {
  const count = messages.length;
  const challenge = (await post('login', {email})).cookie;
  assert.equal(messages.length, count + 1);
  const {code, to} = messages.at(-1);
  assert.equal(to, email);
  await post('verify', {code}, '', 401);
  const verified = await post('verify', {code}, challenge);
  assert.deepEqual(verified.body,{ok:true,actor:accounts.get(email)});
  const session = verified.cookie;
  assert.ok(session?.startsWith('__Host-sd-session='));
  await post('verify', {code}, challenge, 401);
  const call = (action, fields, status) => post(action, fields, session, status);
  const {body} = await call('load');
  assert.equal(body.actor, accounts.get(email));
  assert.equal(body.version, 0);
  return call;
}

async function exercise() {
  const {arrange} = await import('../../public/admin/model.js');
  const {initialRevision, ids} = await import('../../backstage/seed.js');
  const {decodeLineup} = await import('../../public/lineup/release.js');
  const {melbourne} = await import('../../scripts/event.mjs');
  const initial = await publicData();
  assert.equal(initial.revision, initialRevision);
  assert.deepEqual((await publicData('/lineup.json')).artists.map(a=>a.id), ids);
  await post('load', {}, '', 401);
  await post('login', {email:'unknown@example.invalid'});
  assert.equal(messages.length, 0);
  const dene = await login('dene@example.invalid');
  const joel = await login('joel@example.invalid');
  await post('sessionStatus',{},'',401);
  const count=rpcCount;
  assert.deepEqual((await dene('sessionStatus')).body,{actor:'Dene'});
  assert.deepEqual((await joel('sessionStatus')).body,{actor:'Joel'});
  assert.equal((await joel('sessionStatus',{expectedOwner:'Dene'},409)).body.code,'OWNER_CHANGED');
  assert.equal(rpcCount,count+3,'Session checks must only read the session, never initialise or load drafts');
  console.log('PASS owner sign-in, browser binding and replay rejection');

  const artist = ids[0];
  const invite = (await dene('invite', {artist, version:0})).body;
  assert.equal(invite.version, 1);
  const token = invite.secret;
  assert.equal(token.length, 64);
  assert.deepEqual((await post('artistReceipt',{token})).body,{received:false});
  const {profile} = (await post('artistRead', {token})).body;
  assert.equal(profile.notes, undefined);
  assert.equal(profile.round, undefined);
  const suggestion = {token, approve:true, profile:{...profile, city:'Unapproved city', notes:'Private injection', round:4, profileOK:true}};
  await post('artistSubmit', suggestion);
  assert.deepEqual((await post('artistReceipt',{token})).body,{received:true});
  await post('artistSubmit', suggestion, '', 403);
  await post('artistRead', {token}, '', 403);
  const inbox = (await joel('load')).body;
  assert.equal(inbox.version, 2);
  assert.equal(inbox.invites[0].suggestion.city, suggestion.profile.city);
  assert.equal(inbox.invites[0].changed, false);
  const accepted = (await joel('accept', {artist, version:inbox.version})).body;
  assert.equal(accepted.version, 3);
  assert.equal(accepted.invites.length, 0);
  assert.deepEqual((await post('artistReceipt',{token})).body,{received:true});
  assert.deepEqual((await post('artistReceipt',{token:'f'.repeat(64)})).body,{received:false});
  await db.query('UPDATE showdown_backstage.receipts SET expires=$1 WHERE hash=$2',[Date.now()-1,digest(token)]);
  assert.deepEqual((await post('artistReceipt',{token})).body,{received:false});
  const draft = accepted.draft;
  const edited = draft.artists.find(a=>a.id === artist);
  assert.equal(edited.city, suggestion.profile.city);
  assert.equal(edited.profileOK, false);
  assert.equal(edited.round, undefined);
  assert.notEqual(edited.notes, suggestion.profile.notes);
  assert.deepEqual(await publicData(), initial);
  console.log('PASS scoped single-use profile invitation, acceptance and draft isolation');

  // A tiny marker fixture checks transport and visibility only. No real photos.
  const jpeg = '/9j/2Q==';
  const photo = (await joel('upload', {jpeg})).body.id;
  assert.equal((await dene('photo', {id:photo})).body.jpeg, jpeg);
  const portraitPath = '/api/portrait?id=' + photo;
  assert.equal((await dispatch(portraitPath)).status, 404);
  Object.assign(draft.artists[1], {photo, photoOK:true, profileOK:true});

  // Two owners submit different drafts from the same version. PGlite serialises
  // transactions on one connection, while the Pages requests run concurrently.
  draft.artists.forEach((a,i) => { a.round = Math.floor(i/5)+1; a.notes = 'PRIVATE FIXTURE'; });
  draft.artists = arrange(draft).artists;
  const writers = [dene, joel];
  const edits = ['Owner edit A', 'Owner edit B'];
  const writes = await Promise.all(writers.map((call,i) =>
    call('save', {version:accepted.version, draft:{...draft, notice:edits[i]}}, null)));
  assert.deepEqual(writes.map(w=>w.status).sort(), [200,409]);
  const saved = (await dene('load')).body;
  assert.equal(saved.version, 4);
  assert.equal(saved.draft.notice, edits[writes.findIndex(w=>w.status===200)]);
  assert.deepEqual(saved.published, initial);
  assert.equal(saved.history.length, 4);
  assert.equal((await dispatch(portraitPath)).status, 404);
  console.log('PASS concurrent drafts commit once and return one conflict');

  let version = saved.version;
  let revision = initialRevision;
  async function publish(stage, fields = {}) {
    const result = (await joel('publish', {version, stage, ...fields})).body;
    assert.equal(result.version, ++version);
    const feed = await publicData();
    assert.equal(feed.revision, ++revision);
    assert.equal(feed.stage, stage);
    assert.deepEqual(feed, result.published);
    assert.doesNotMatch(JSON.stringify(feed), /PRIVATE FIXTURE|Unapproved city|Private injection/);
    decodeLineup(feed, melbourne);
    return feed;
  }
  const first = await publish('lineup');
  assert.ok(first.artists.every(a => !('round' in a) && !('start' in a)));
  const portrait = await dispatch(portraitPath);
  assert.equal(portrait.status, 200);
  assert.equal(portrait.headers.get('content-type'), 'image/jpeg');
  assert.equal(Buffer.from(await portrait.arrayBuffer()).toString('base64'), jpeg);
  await joel('publish', {version, stage:'rounds', releasedRounds:[3,3]}, 422);
  const partial = await publish('rounds', {releasedRounds:[3,1]});
  assert.deepEqual(partial.releasedRounds, [1,3]);
  assert.equal(partial.artists.filter(a=>a.round).length, 10);
  for (const dj of partial.artists) {
    const assigned = draft.artists.find(a=>a.id===dj.id).round;
    assert.equal(dj.round, [1,3].includes(assigned) ? assigned : undefined);
    assert.ok(!('start' in dj) && !('end' in dj));
  }
  const full = await publish('rounds');
  assert.ok(full.artists.every(a => a.round && !('start' in a)));
  const timed = await publish('times');
  assert.equal(timed.artists[21].end, '2027-01-23T13:11:00.000Z');
  await db.exec('UPDATE public.showdown_events SET published=false');
  assert.equal((await publicData()).eventWithdrawn, true);
  assert.deepEqual((await publicData('/lineup.json')).artists, []);
  await db.exec('UPDATE public.showdown_events SET published=true');
  assert.deepEqual(await publicData(), timed);
  const withdrawn = await publish('hidden');
  assert.deepEqual(withdrawn.artists, []);
  assert.equal((await dispatch(portraitPath)).status, 404);
  console.log('PASS synthetic portrait visibility before release, after release and after withdrawal');
  const poster = await publicData('/lineup.json');
  assert.equal(poster.published, false);
  assert.equal(poster.revision, revision);
  assert.deepEqual(poster.artists, []);
  console.log('PASS lineup, partial and full rounds, midnight schedule, event and lineup withdrawals');

  const audit = (await dene('load')).body;
  assert.equal(audit.version, version);
  assert.deepEqual(audit.history.map(h=>h.version), Array.from({length:version}, (_,i)=>version-i));
  for (const snapshot of [initial, first, partial, full, timed, withdrawn]) {
    assert.deepEqual((await dene('past', {revision:snapshot.revision})).body, snapshot);
  }
  await dene('logout');
  await dene('load', {}, 401);
  assert.equal((await joel('load')).body.actor, 'Joel');
  await joel('logout');
  await joel('load', {}, 401);
  assert.equal(messages.length, 2);
  assert.ok(rpcCount > 0 && eventCount > 0);
  console.log('PASS release history and independent session logout');
  const prior=(await db.query('SELECT version,draft,published FROM showdown_backstage.desk')).rows;
  await db.exec(await readFile(join(root,'supabase/tests/artist-receipts-rollback.sql'),'utf8'));
  assert.equal((await db.query("SELECT to_regclass('showdown_backstage.receipts') AS receipts")).rows[0].receipts,null);
  assert.deepEqual((await db.query('SELECT version,draft,published FROM showdown_backstage.desk')).rows,prior);
  assert.equal((await db.query("SELECT to_regprocedure('public.showdown_backstage_v1(jsonb)') IS NOT NULL AS intact")).rows[0].intact,true);
  console.log('PASS isolated receipt migration rollback preserves original Backstage data and RPC');
  console.log('Offline PostgreSQL checks passed (' + rpcCount + ' RPCs, ' + operations.size + ' operation types, ' + eventCount + ' event reads, 2 mocked emails).');
}

try {
  await setup();
  await exercise();
} finally {
  await db?.close();
  globalThis.fetch = originalFetch;
}
