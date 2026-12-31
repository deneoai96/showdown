// Offline transport between compiled Cloudflare Pages and disposable PostgreSQL.
// A real PostgREST deployment and its TLS network boundary still need a live check.
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import assert from 'node:assert/strict';

export async function makeBackend(dir){
 const local=createRequire(join(resolve(dir),'package.json'));
 const {PGlite}=local('@electric-sql/pglite');
 const db=new PGlite();
 const sql=name=>readFile('supabase/'+name,'utf8');
 const key=randomBytes(32).toString('hex');
 try{
  await db.exec('create role anon; create role authenticated; create role service_role; alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;');
  await db.exec(await sql('migrations/20261229004752_showdown_events.sql'));
  await db.exec(await sql('migrations/20261229113500_showdown_interest.sql'));
  const preflight=await sql('tests/backstage-preflight.sql');
  const post=await sql('tests/backstage-check.sql');
  const migration=await sql('migrations/20261229112035_showdown_backstage.sql');
  const ready=async()=> (await db.query(preflight)).rows[0].ready_to_migrate;
  const healthy=async()=> (await db.query(post)).rows[0].structure_ready;
  assert.ok(await ready());assert.equal(await healthy(),false);
  await db.exec(migration);
  assert.equal(await ready(),false);assert.ok(await healthy());
  assert.equal((await db.query("select count(*)::int n from showdown_private.interest")).rows[0].n,0);
  assert.equal((await db.query("select count(*)::int n from pg_trigger where tgrelid in ('showdown_backstage.desk'::regclass,'showdown_backstage.invites'::regclass) and not tgisinternal")).rows[0].n,2);
  await db.exec(await sql('migrations/20261231140434_showdown_artist_receipts.sql'));
  assert.ok(await healthy());
  const receiptCheck=await sql('tests/artist-receipts-check.sql');
  assert.ok(Object.values((await db.query(receiptCheck)).rows[0]).every(x=>x===true));
  const invoke=async(role,headers,ops)=>db.transaction(async tx=>{
    await tx.exec(role==='anon'?'set local role anon':'set local role authenticated');
    await tx.query("select set_config('request.headers',$1,true)",[JSON.stringify(headers)]);
    const res=await tx.query('select public.showdown_backstage_v1($1::jsonb) data',[JSON.stringify(ops)]);
    return res.rows[0].data;
  });
  const head={'x-showdown-backstage':key};
  const lookup=[{op:'publication',args:[]}];
  await assert.rejects(invoke('anon',head,lookup),{code:'42501'});
  await db.query('insert into showdown_backstage.gate(key_sha256) values ($1)',[createHash('sha256').update(key).digest('hex')]);
  await assert.rejects(invoke('anon',{},lookup),{code:'42501'});
  await assert.rejects(invoke('anon',{'x-showdown-backstage':'0'.repeat(64)},lookup),{code:'42501'});
  await assert.rejects(invoke('authenticated',head,lookup),{code:'42501'});
  await assert.rejects(invoke('anon',head,[{op:'unrecognised',args:[]}]),{code:'P0001'});
  console.log('PASS full schema preflight, RLS, grants, two triggers, independent gate and old interest table');
  return {
   key, close:()=>db.close(),
   async process(req){
    const body=await req.json();
    assert.equal(req.method,'POST');
    const headers=Object.fromEntries(req.headers);
    assert.equal(headers['x-showdown-backstage'],key);
    if(new URL(req.url).pathname.endsWith('/showdown_backstage_receipt_v1')){
     assert.deepEqual(Object.keys(body),['p_hash']);
     const received=await db.transaction(async tx=>{
      await tx.exec('set local role anon');
      await tx.query("select set_config('request.headers',$1,true)",[JSON.stringify(headers)]);
      return (await tx.query('select public.showdown_backstage_receipt_v1($1) data',[body.p_hash])).rows[0].data;
     });
     return Response.json(received);
    }
    return Response.json(await invoke('anon',headers,body.p_ops));
   }
  };
 }catch(error){await db.close();throw error}
}
