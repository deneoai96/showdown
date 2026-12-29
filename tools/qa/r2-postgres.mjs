import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createBackstageMediaHandler,mediaGateway} from '../../functions/_shared/backstage-r2.js';
const root=fileURLToPath(new URL('../../',import.meta.url));
const dep=resolve(process.env.QA_POSTGRES||join(root,'.wrangler/pg'));
const local=createRequire(dep.endsWith('package.json')?dep:join(dep,'package.json'));
const {PGlite}=local('@electric-sql/pglite');
const db=new PGlite();
const sha=s=>createHash('sha256').update(s).digest('hex');
const env={SHOWDOWN_MEDIA_ENABLED:'true',SHOWDOWN_BACKSTAGE_KEY:'ab'.repeat(32),
  SUPABASE_URL:'https://tnagrhznsoieoqozeycw.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};
const admin='01'.repeat(32),other='02'.repeat(32),inviteA='03'.repeat(32),inviteB='04'.repeat(32);
const origin='https://showdownaus.com';
let checks=0, sealCalls=0, beforeSeal, sealFailure=false;
const check=(name,condition)=>{assert.ok(condition,name);checks++;console.log('PASS '+name)};
const files=await readdir(join(root,'supabase/migrations'));
const migration=async suffix=>{const f=files.find(x=>x.endsWith(suffix));assert.ok(f);await db.exec(await readFile(join(root,'supabase/migrations',f),'utf8'))};
try{
 await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;');
 await migration('_showdown_events.sql');
 await migration('_showdown_backstage.sql');
 await migration('_showdown_r2_media.sql');
 const now=Date.now();
 const draft=JSON.stringify({artists:[{id:'fixture-alpha',name:'Fixture Alpha'},{id:'fixture-beta',name:'Fixture Beta'}]});
 await db.query('insert into showdown_backstage.gate values(true,$1)',[sha(env.SHOWDOWN_BACKSTAGE_KEY)]);
 await db.query("insert into showdown_backstage.desk values(1,0,$1,1,$2,'System',$3,'fixture','fixture')",[draft,JSON.stringify({revision:1}),now]);
 await db.query('insert into showdown_backstage.sessions values($1,$2,$3),($4,$5,$3)',[sha(admin),'Dene',now+7200000,sha(other),'Joel']);
 await db.query("insert into showdown_backstage.invites(hash,artist,expires,created,baseline) values($1,'fixture-alpha',$3,$4,'{}'),($2,'fixture-beta',$3,$4,'{}')",[sha(inviteA),sha(inviteB),now+7200000,now]);
 const direct=async (action,kind,token,input={},gate=env.SHOWDOWN_BACKSTAGE_KEY)=>db.transaction(async tx=>{
  await tx.exec('set local role anon');
  await tx.query("select set_config('request.headers',$1,true)",[JSON.stringify({'x-showdown-backstage':gate})]);
  const {rows}=await tx.query('select public.showdown_media_v1($1,$2,$3,$4::jsonb) as result',[action,kind,sha(token),JSON.stringify(input)]);
  return rows[0].result;
 });
 await assert.rejects(direct('context','owner',admin,{},'00'.repeat(32)));check('wrong gateway key denied',true);
 await assert.rejects(db.transaction(async tx=>{await tx.exec('set local role anon');await tx.query('select * from showdown_backstage.r2_assets')}));
 check('anon cannot read media tables',true);
 await assert.rejects(db.transaction(async tx=>{await tx.exec('set local role authenticated');await tx.query("select public.showdown_media_v1('context','owner','x','{}')")}));
 check('authenticated role cannot invoke gateway without approved service path',true);
 const handler=createBackstageMediaHandler({
  gateway:(configured,actor)=>mediaGateway(configured,actor,async (url,opts)=>{
   assert.equal(url,env.SUPABASE_URL+'/rest/v1/rpc/showdown_media_v1');
   assert.equal(opts.headers.apikey,env.SUPABASE_PUBLISHABLE_KEY);
   const input=JSON.parse(opts.body);
   const result=await db.transaction(async tx=>{
    await tx.exec('set local role anon');
    await tx.query("select set_config('request.headers',$1,true)",[JSON.stringify(opts.headers)]);
    const {rows}=await tx.query('select public.showdown_media_v1($1,$2,$3,$4::jsonb) as result',[input.p_action,input.p_auth_kind,input.p_auth_hash,JSON.stringify(input.p_input)]);
    return rows[0].result;
   });
   return Response.json(result);
  }),
  storage:{
   async signUpload(_,record){return {uploadId:record.id,bytes:record.bytes,expiresAt:record.expiresAt,method:'PUT',url:'https://fixture.invalid',headers:{'Content-Type':record.contentType}}},
   async verifyAndSeal(_,record){sealCalls++;if(beforeSeal)await beforeSeal(record);if(sealFailure)throw Error('fixture R2 error');
    return {mediaId:record.id,sealId:randomUUID(),etag:'"aabbcc"',bytes:record.bytes,contentType:record.contentType}},
   async signRead(_,record,receipt){assert.equal(receipt.mediaId,record.id);return {url:'https://fixture.invalid/private',expiresIn:900}}
  }
 });
 async function api(path,body={},access='admin',overrides={}){
  const headers={'content-type':'application/json',origin};
  if(access==='admin')headers.cookie='__Host-sd-session='+admin;
  else if(access==='other')headers.cookie='__Host-sd-session='+other;
  else if(access==='a')headers.authorization='Bearer '+inviteA;
  else if(access==='b')headers.authorization='Bearer '+inviteB;
  else if(access==='invalid')headers.authorization='Bearer invalid';
  const request=new Request(origin+'/api/media/'+path,{method:'POST',headers:{...headers,...overrides.headers},body:JSON.stringify(body)});
  const result=await handler({request,env:{...env,...overrides.env}});
  return {status:result.status,body:await result.json(),cache:result.headers.get('cache-control')};
 }
 const res=await api('context');check('owner sees both canonical roster IDs',res.status===200&&res.body.artists.length===2);
 check('private no-store response',res.cache==='private, no-store');
 check('invite is scoped to exactly one artist',(await api('context',{},'a')).body.artists.length===1);
 check('anonymous request denied',(await api('context',{},'none')).status===401);
 check('invalid bearer does not fall back to owner cookie',(await api('context',{},'invalid',{headers:{cookie:'__Host-sd-session='+admin}})).status===401);
 check('cross-origin request denied',(await api('context',{},'admin',{headers:{origin:'https://attacker.invalid'}})).status===403);
 check('kill switch blocks route',(await api('context',{},'admin',{env:{SHOWDOWN_MEDIA_ENABLED:'false'}})).status===503);
 const photo={artistId:'fixture-alpha',kind:'avatar',contentType:'image/jpeg',bytes:20000,consent:true};
 const mix={...photo,kind:'mix',contentType:'audio/mpeg',bytes:15000000};
 check('closed mix window denies artist',(await api('uploads',mix,'a')).body.error==='mix_window_closed');
 check('consent required',(await api('uploads',{...photo,consent:false},'a')).status===400);
 check('cross-artist upload denied',(await api('uploads',photo,'b')).status===404);
 check('invite cannot open mix window',(await api('windows',{artistId:photo.artistId,opensAt:now,closesAt:now+600000},'a')).status===403);
 const win=await api('windows',{artistId:photo.artistId,opensAt:Date.now(),closesAt:Date.now()+600000});
 check('admin opens explicit per-artist mix window',win.status===200);
 const m=await api('uploads',mix,'a');
 check('mix reservation respects earlier deadline',m.status===201&&m.body.expiresAt<=Date.now()+600000);
 const id=m.body.uploadId;
 check('pending read denied',(await api(id+'/read',{},'a')).status===409);
 check('wrong invite cannot complete',(await api(id+'/complete',{},'b')).status===404);
 check('auth gate links committed mix to artist',(await api(id+'/complete',{},'a')).body.status==='ready');
 check('completion replay returns winner without resealing',(await api(id+'/complete',{},'a')).body.status==='ready'&&sealCalls===1);
 check('cross-artist private read denied',(await api(id+'/read',{},'b')).status===404);
 check('owner can privately listen',(await api(id+'/read',{},'other')).status===200);
 check('artist cannot approve their mix',(await api(id+'/review',{status:'approved'},'a')).status===403);
 check('owner can privately approve',(await api(id+'/review',{status:'approved'},'other')).status===200);
 check('approval is not public publication',(await api('list',{artistId:photo.artistId},'a')).body.assets[0].status==='approved');
 const p=await api('uploads',photo,'admin');
 check('owner profile media upload reservation',p.status===201);
 check('other owner cannot finalize pending upload',(await api(p.body.uploadId+'/complete',{},'other')).status===404);
 check('owner finalizes profile asset',(await api(p.body.uploadId+'/complete')).body.status==='ready');
 check('guest cannot read admin asset',(await api(p.body.uploadId+'/read',{},'a')).status===404);
 const q=await api('uploads',photo,'a');
 check('artist profile media reservation',q.status===201);
 const lease=await direct('lookup','artist',inviteA,{id:q.body.uploadId,mode:'complete',nonce:randomUUID()});
 check('lease established',lease.status==='pending');
 check('concurrent verification blocked',(await api(q.body.uploadId+'/complete',{},'a')).body.error==='verification_in_progress');
 await db.query('update showdown_backstage.r2_assets set seal_until=$1 where id=$2',[Date.now()-100,q.body.uploadId]);
 sealFailure=true;
 check('failed seal is not a ready receipt',(await api(q.body.uploadId+'/complete',{},'a')).status===503);
 sealFailure=false;
 check('retry after failed seal completes',(await api(q.body.uploadId+'/complete',{},'a')).body.status==='ready');
 const cancelled=await api('uploads',photo,'a');
 check('pending upload can be cancelled',(await api(cancelled.body.uploadId+'/cancel',{},'a')).status===200);
 check('cancelled upload can never seal',(await api(cancelled.body.uploadId+'/complete',{},'a')).status===409);
 const second=await api('uploads',mix,'a');
 beforeSeal=async()=>{await api('windows',{artistId:photo.artistId,close:true});beforeSeal=null};
 check('window closure during R2 verification blocks commit',(await api(second.body.uploadId+'/complete',{},'a')).body.error==='mix_window_closed');
 const third=await api('uploads',photo,'a');
 beforeSeal=async()=>{await db.query('delete from showdown_backstage.invites where hash=$1',[sha(inviteA)]);beforeSeal=null};
 check('revoking invite during seal prevents durable completion',(await api(third.body.uploadId+'/complete',{},'a')).status===401);
 check('expired/revoked links deny every subsequent call',(await api('context',{},'a')).status===401);
 const {rows}=await db.query("select count(*)::int as count from showdown_backstage.r2_assets where status='ready' or status='approved'");
 check('only three verified assets committed',rows[0].count===3);
 const forbidden=await db.query("select count(*)::int as count from information_schema.role_table_grants where table_schema='showdown_backstage' and table_name in ('r2_assets','r2_mix_windows','r2_audit') and grantee in ('anon','authenticated','service_role')");
 check('no direct client table grants',forbidden.rows[0].count===0);
 console.log('R2 Backstage PostgreSQL/HTTP checks: '+checks+' passed (synthetic database, mock R2).');
}finally{await db.close()}
