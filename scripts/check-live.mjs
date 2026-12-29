import {strict as assert} from 'node:assert';
import {resolveNs} from 'node:dns/promises';
import {validate} from './event.mjs';
const origin='https://showdownaus.com';
const check=async(path,host=origin)=>{
 const res=await fetch(host+path,{signal:AbortSignal.timeout(12000),redirect:'manual'});
 assert.equal(res.status,200,'Unexpected status on '+host+path);
 return res;
};
function htmlAsset(page,name) {
  const asset=page.split('"').find(value=>value.startsWith(name+'?v='));
  assert(asset && /^[a-f0-9]{16}$/.test(asset.split('?v=')[1]),'Missing asset version for '+name);
  return asset;
}
const checks=[
 ['Cloudflare nameservers',async()=>{
  const servers=await resolveNs('showdownaus.com');
  assert(servers.length>=2 && servers.every(ns=>ns.endsWith('.ns.cloudflare.com')),'Cloudflare delegation pending');
 }],
 ['Event homepage',async()=>{
  const html=await (await check('/')).text();
  assert(html.includes('SHOWDOWN Championship')&&html.includes('https://ra.co/events/2581346')&&html.includes('assets/championship.png'),'Unexpected homepage');
 }],
 ['Interest form and read protection',async()=>{
   const page=await (await check('/')).text();
   assert(page.includes('id="interest-form"') && page.includes('href="#interest"'));
   for(const asset of ['site.js','site.css']) {
     const url=htmlAsset(page,asset);
     const content=await (await check('/'+url)).text();
     assert(content.includes(asset==='site.js'?'/api/interest':'.interest-panel'));
   }
   const response=await fetch(origin+'/api/interest',{signal:AbortSignal.timeout(9000),redirect:'manual'});
   assert.equal(response.status,405);
   assert.deepEqual(await response.json(),{ok:false});
 }],
 ['Published event data',async()=>validate(await (await check('/event.json')).json())],
 ['Calendar and photography',async()=>{
  assert((await (await check('/showdown.ics')).text()).includes('BEGIN:VEVENT'));
  for(const asset of ['yvette-de-wit.jpg','championship.png','showdown-crest.png'])assert((await check('/assets/'+asset)).headers.get('content-type')?.startsWith('image/'));
 }],
 ['Canonical www redirect',async()=>{
   const res=await fetch('https://www.showdownaus.com/?via=check',{redirect:'manual',signal:AbortSignal.timeout(10000)});
   assert([301,308].includes(res.status) && res.headers.get('location')===origin+'/?via=check','Expected permanent redirect with query intact');
 }]
];
await Promise.all(checks.map(async ([name,fn])=>{
  try{await fn();console.log('PASS '+name)}
  catch(error){process.exitCode=1;console.error('PENDING '+name+' | '+error.message)}
}));
