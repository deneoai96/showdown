import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,posix} from 'node:path';
import {adminBundle,writeAdminBundle,adminFiles} from './admin-bundle.mjs';
import {verifyLaunchFiles} from './deployment.mjs';

const read=path=>readFile(new URL('../public/'+path,import.meta.url),'utf8');

test('all reachable Backstage imports and styles belong to one reproducible content-addressed graph',async()=>{
  const bundle=await adminBundle(), crlf=await adminBundle(async path=>(await read(path)).replace(/\r?\n/g,'\r\n'));
  assert.deepEqual(bundle,crlf,'checkout line endings must not create a different version');
  assert.match(bundle.base,/^\/admin\/bundles\/[a-f0-9]{64}\/$/);
  const references=[...bundle.html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(m=>m[1]);
  assert.deepEqual(references.sort(),['admin/admin.css','admin/start.js','admin/studio.css'].map(x=>bundle.base+x));
  const visited=new Set();
  function walk(file){
    if(visited.has(file))return;
    assert.ok(adminFiles.includes(file),'Unpinned import: '+file);
    visited.add(file);
    for(const match of bundle.files[file].matchAll(/(?:^import[^\n]*?from\s*|^export[^\n]*?from\s*|^import\s*|\bimport\s*\(\s*)['"]([^'"]+)['"]/gm)){
      assert.match(match[1],/^\.\.?\//,'Only relative module imports belong in this graph');
      walk(posix.normalize(posix.join(posix.dirname(file),match[1])));
    }
  }
  for(const path of references)walk(path.slice(bundle.base.length));
  assert.deepEqual([...visited].sort(),[...adminFiles].sort());
  for(const changed of adminFiles){
    const next=await adminBundle(async file=>(await read(file))+(file===changed?'\n/* changed */\n':''));
    assert.notEqual(next.base,bundle.base,'Version must change even for a transitive edit: '+changed);
  }
  const destination=await mkdtemp(join(tmpdir(),'showdown-bundle-'));
  try{
    await writeAdminBundle(destination);
    assert.equal(await readFile(join(destination,'admin/index.html'),'utf8'),bundle.html);
    for(const [file,content] of Object.entries(bundle.files))
      assert.equal(await readFile(join(destination,bundle.base.slice(1),file),'utf8'),content);
  }finally{await rm(destination,{recursive:true,force:true})}
});

test('launch checks reject an old shell, a missing transitive module, or stale content at a pinned URL',async()=>{
  const bundle=await adminBundle();
  const recovery=bundle.base+'admin/recovery.js';
  const response=(type,content,status=200)=>new Response(content,{status,headers:{'content-type':type}});
  const check=mode=>async path=>{
    if(path==='/api/backstage')return Response.json({error:'Use the official SHOWDOWN website.'},{status:403,headers:{'cache-control':'no-store'}});
    if(path==='/admin/')return response('text/html',mode==='old-shell'?await read('admin/index.html'):bundle.html);
    if(path===recovery&&mode==='missing')return response('text/html','Missing module');
    if(path===recovery&&mode==='stale')return response('text/javascript','old');
    if(path.startsWith(bundle.base))return response(path.endsWith('.js')?'text/javascript':'text/css',bundle.files[path.slice(bundle.base.length)]);
    throw Error('Pinned graph verified before checking legacy assets');
  };
  await assert.rejects(verifyLaunchFiles(check('old-shell'),'test'),/entry does not match/);
  await assert.rejects(verifyLaunchFiles(check('missing'),'test'),/expected asset type/);
  await assert.rejects(verifyLaunchFiles(check('stale'),'test'),/differs from this checkout/);
  await assert.rejects(verifyLaunchFiles(check('coherent'),'test'),/Pinned graph verified/);
});
