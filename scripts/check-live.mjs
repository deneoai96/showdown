import {strict as assert} from 'node:assert';
import {resolveNs} from 'node:dns/promises';
import {readFile} from 'node:fs/promises';
import {calendar,melbourne,validate} from './event.mjs';
import {validateLineup} from './lineup.mjs';
const origin='https://showdownaus.com';
const hosts=[origin,'https://showdownaus.pages.dev'];
const check=async(path,host=origin,status=200)=>{
 const res=await fetch(host+path,{signal:AbortSignal.timeout(12000),redirect:'manual'});
 assert.equal(res.status,status,'Unexpected status on '+host+path);
 return res;
};
function htmlAsset(page,name) {
  const asset=page.split('"').find(value=>value.startsWith(name+'?v='));
  assert(asset && /^[a-f0-9]{16}$/.test(asset.split('?v=')[1]),'Missing asset version for '+name);
  return asset;
}
const checks=process.argv.includes('--expect-unavailable') ? hosts.map(host=>['Unavailable listing on '+host,async()=>{
  const [page,event,lineup]=await Promise.all([
    check('/',host).then(r=>r.text()),check('/event.json',host).then(r=>r.json()),
    check('/lineup.json',host).then(r=>r.json()),check('/showdown.ics',host,404)
  ]);
  assert.deepEqual(event,{slug:melbourne.slug,published:false});
  assert.deepEqual(lineup,{...event,schema_version:1,artists:[]});
  assert(page.includes('Listing unavailable') && page.includes('id="interest-form"'));
  assert.doesNotMatch(page,/ra[.]co|showdown[.]ics|MusicEvent|instagram[.]com|soundcloud[.]com/);
}]):[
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
 ['Matching event snapshots',async()=>{
   const [primary,fallback]=await Promise.all(hosts.map(host=>check('/event.json',host).then(r=>r.json())));
   assert.deepEqual(primary,validate(primary));
   assert.deepEqual(fallback,primary);
 }],
 ...hosts.map(host=>['Melbourne tickets, calendar and lineup on '+host,async()=>{
   const [page,event,feed,source,ics]=await Promise.all([
     check('/',host).then(r=>r.text()),
     check('/event.json',host).then(r=>r.json()).then(validate),
     check('/lineup.json',host).then(r=>{
       assert(r.headers.get('content-type')?.includes('application/json'));
       return r.json();
     }),
     readFile(new URL('../data/melbourne-2027.json',import.meta.url),'utf8').then(JSON.parse),
     check('/showdown.ics',host).then(r=>r.text())
   ]);
   const tickets=[...page.matchAll(/href="(https:\/\/ra\.co\/[^"]+)"/g)].map(m=>m[1]);
   assert.deepEqual(tickets,Array(4).fill(event.ticket_url));
   const stable=body=>body.replace(/^DTSTAMP:\d{8}T\d{6}Z/m,'DTSTAMP');
   assert.equal(stable(ics),stable(calendar(event)));
   assert(page.includes('id="listing-notice"') && page.includes('class="profile-key"'));
   assert.deepEqual(validateLineup(feed,event),source);
   assert(page.includes('id="venue"') && page.includes('id="venue-address">'+event.address+'</p>'));
   for(const [id,host] of [['apple-maps','maps.apple.com'],['google-maps','www.google.com'],
      ['venue-uber','m.uber.com'],['venue-didi','global-rides-passenger.onelink.me']]) {
     assert(page.includes('id="'+id+'" href="https://'+host+'/'),'Missing venue link '+id);
   }
   if (event.venue==='QQQ ST. Park' && event.address==='2 Peel St, Collingwood VIC 3066') {
     assert(page.includes('class="venue-preview"') && page.includes('data:image/svg+xml;base64,'));
     assert(page.includes('https://www.openstreetmap.org/copyright'));
   }
   assert(page.includes('href="#lineup"') && page.includes('id="lineup"'));
   const rows=[...page.matchAll(/<li id="dj-([^"]+)" class="dj"[^>]*>\s*<span class="dj-name">([^<]+)<\/span>/g)];
   const escapeName=name=>name.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
   assert.deepEqual(rows.map(([,id,name])=>[id,name]),source.artists.map(a=>[a.id,escapeName(a.display_name)]));
   const cards=[...page.matchAll(/<li id="dj-([^"]+)" class="dj"[^>]*>([\s\S]*?)<\/li>/g)];
   assert.equal(cards.length,source.artists.length);
   cards.forEach(([,id,content],i)=>{
     const artist=source.artists[i];
     assert.equal(id,artist.id);
     const links=[...content.matchAll(/<a\b[^>]*>/g)].map(([a])=>{
       assert(a.includes('target="_blank" rel="noopener noreferrer"'));
       return [a.match(/class="dj-profile (\w+)"/)?.[1],a.match(/href="([^"]+)"/)?.[1]];
     });
     const expected=[['instagram',artist.instagram_url],['soundcloud',artist.soundcloud_url]];
     assert.deepEqual(links,expected.filter(([,url])=>url),artist.display_name+' artist profiles');
   });
 }]),
 ['Photography',async()=>{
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
