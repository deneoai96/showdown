import {venueLinks} from './venue.mjs';
import {escapeHTML} from './homepage.mjs';
import {strict as assert} from 'node:assert';
import {delegation,checkLaunchFeeds,verifyLaunchFiles,checkFeedAgreement,checkRosterProjection} from './deployment.mjs';
import {readFile} from 'node:fs/promises';
import {calendar,melbourne,validate} from './event.mjs';
import {validateLineup} from './lineup.mjs';
import {decodeLineup} from '../public/lineup/release.js';
const origin='https://showdownaus.com';
const hosts=[origin,'https://showdownaus.pages.dev'];
const launch=process.argv.includes('--launch');
const deployed=launch||process.argv.includes('--deployed');
const unavailable=process.argv.includes('--expect-unavailable');
if(deployed&&unavailable)throw Error('Choose active deployment or withdrawal verification.');
const checkMethod=async(path,method='GET',host=origin,status=200)=>{
 const res=await fetch(host+path,{method,signal:AbortSignal.timeout(12000),redirect:'manual'});
 assert.equal(res.status,status,'Unexpected status on '+host+path);
 return res;
};
const check=(path,host=origin,status=200)=>checkMethod(path,'GET',host,status);
function verifyRuntime(response,calendarFile=false) {
 const type=calendarFile?'text/calendar':'application/json';
 assert.equal(response.headers.get('content-type')?.split(';')[0].trim().toLowerCase(),type);
 assert.equal(response.headers.get('cache-control'),'no-store','Expected uncached '+type+' from Pages');
 assert.equal(response.headers.get('x-content-type-options'),'nosniff');
 if(calendarFile)assert.equal(response.headers.get('content-disposition'),'attachment; filename="SHOWDOWN-Melbourne.ics"');
}
async function checkTicketRoute(host,withdrawn=false){
 for(const method of ['GET','HEAD']){
   // Check only the first response. Never visit checkout from a release probe.
   const r=await checkMethod('/tickets',method,host,withdrawn?404:302);
   assert.equal(r.headers.get('cache-control'),'no-store');
   assert.equal(r.headers.get('referrer-policy'),'no-referrer');
   assert.equal(r.headers.get('location'),withdrawn?null:melbourne.ticket_url);
   const body=await r.text();
   if(method==='HEAD'||!withdrawn)assert.equal(body,'');
   else {
     assert.match(body,/Listing unavailable/);
     assert.doesNotMatch(body,/ra[.]co|href="\/tickets"/);
   }
 }
}
async function checkDirections(host,event){
 for(const method of ['GET','HEAD']){
   const r=await checkMethod('/directions',method,host,event?200:404);
   assert.equal(r.headers.get('cache-control'),'no-store');
   assert.equal(r.headers.get('referrer-policy'),'no-referrer');
   assert.match(r.headers.get('content-type')||'',/^text\/html/);
   const html=await r.text();
   if(method==='HEAD')assert.equal(html,'');
   else if(event){
     assert(html.includes('<h1>'+escapeHTML(event.venue)+'</h1>'));
     assert(html.includes('<p>'+escapeHTML(event.address)+'</p>'));
     const links=venueLinks(event);
     assert.deepEqual([...html.matchAll(/href="(https:[^"]+)"/g)].map(m=>m[1]),
       [links.apple,links.google,links.uber,links.didi].map(escapeHTML));
   }else{
     assert.match(html,/Listing unavailable/);
     assert.doesNotMatch(html,/href="https:|href="\/directions"/);
   }
 }
}
function htmlAsset(page,name) {
  const asset=page.split('"').find(value=>value.startsWith(name+'?v='));
  assert(asset && /^[a-f0-9]{16}$/.test(asset.split('?v=')[1]),'Missing asset version for '+name);
  return asset;
}
const snapshots=new Map(hosts.map(host=>[host,Promise.all([
  check('/lineup.json',host).then(async r=>{
    assert(r.headers.get('content-type')?.includes('application/json'));
    return {poster:await r.json(),withdrawn:r.headers.get('x-showdown-event-withdrawn')};
  }),
  check('/api/lineup',host).then(r=>{
    assert(r.headers.get('content-type')?.includes('application/json'),'/api/lineup did not serve JSON');
    return r.json();
  })
]).then(([poster,api])=>({...poster,api}))]));
const agreement=['Matching public artist feeds',async()=>{
  const [primary,fallback]=await Promise.all(hosts.map(host=>snapshots.get(host)));
  checkFeedAgreement(primary,fallback);
}];
const checks=unavailable ? [agreement,...hosts.map(host=>['Unavailable listing on '+host,async()=>{
  const [page,event,snapshot]=await Promise.all([
    check('/',host).then(r=>r.text()),check('/event.json',host).then(r=>r.json()),
    snapshots.get(host),check('/showdown.ics',host,404),checkMethod('/showdown.ics','HEAD',host,404)
  ]);
  const {poster:lineup,api:release,withdrawn}=snapshot;
  assert.equal(withdrawn,'true');
  await checkTicketRoute(host,true);
  await checkDirections(host,null);
  assert.deepEqual(event,{slug:melbourne.slug,published:false});
  assert(Number.isSafeInteger(lineup.revision) && lineup.revision>=0);
  assert.deepEqual(lineup,{...event,schema_version:1,revision:lineup.revision,artists:[]});
  assert.equal(release.eventWithdrawn,true);
  assert.equal(release.revision,lineup.revision);
  assert.deepEqual(release.artists,[]);
  assert(page.includes('Listing unavailable') && page.includes('id="interest-form"'));
  assert.doesNotMatch(page,/ra[.]co|showdown[.]ics|MusicEvent|instagram[.]com|soundcloud[.]com/);
}])]:[
 agreement,
 ['Cloudflare nameservers',async()=>{
   console.log('Delegation confirmed via '+await delegation());
 }],
 ...(deployed?hosts.map(host=>['Backstage access and release files on '+host,()=>verifyLaunchFiles(check,host)]):[]),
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
   const [primary,fallback]=await Promise.all(hosts.map(async host=>{
     const response=await check('/event.json',host);
     if(deployed){
       verifyRuntime(response);
       const head=await checkMethod('/event.json','HEAD',host);
       verifyRuntime(head);
       assert.equal(await head.text(),'');
     }
     return response.json();
   }));
   assert.deepEqual(primary,validate(primary));
   assert.deepEqual(fallback,primary);
 }],
 ...hosts.map(host=>['Melbourne tickets, calendar and lineup on '+host,async()=>{
   const [page,event,snapshot,source,guest,admin,screen,ics,icsHead]=await Promise.all([
     check('/',host).then(r=>r.text()),
     check('/event.json',host).then(r=>r.json()).then(validate),
     snapshots.get(host),
     readFile(new URL('../data/melbourne-2027.json',import.meta.url),'utf8').then(JSON.parse),
     check('/lineup/',host).then(r=>r.text()),
     check('/admin/',host).then(r=>r.text()),
     check('/screen/',host).then(r=>r.text()),
     check('/showdown.ics',host).then(async r=>{
       if(deployed)verifyRuntime(r,true);
       return r.text();
     }),
     checkMethod('/showdown.ics','HEAD',host)
   ]);
   const {poster:feed,api:profiles,withdrawn}=snapshot;
   assert.equal(withdrawn,null,'Event snapshot and poster disagree');
   if(launch)checkLaunchFeeds(feed,profiles,source);
   const dataTickets=[...page.matchAll(/data-ticket-url="(https:\/\/ra\.co\/[^"]+)"/g)].map(m=>m[1]);
   const hrefTickets=[...page.matchAll(/href="(https:\/\/ra\.co\/[^"]+)"/g)].map(m=>m[1]);
   const tickets=dataTickets.length?dataTickets:hrefTickets;
   if(deployed || dataTickets.length){
     assert.equal(hrefTickets.length,0,'Static HTML must not expose an unverified ticket link');
     const guarded=[...page.matchAll(/<a\b[^>]*\bdata-ticket-url="[^"]+"[^>]*>/g)];
     assert.equal(guarded.length,4);
     assert(guarded.every(([tag])=>tag.includes(' href="/tickets"') && tag.includes(' rel="noopener noreferrer"') &&
       !tag.includes('aria-disabled')),
       'Missing verified ticket route');
     await checkTicketRoute(host);
   }
   assert.deepEqual(tickets,Array(4).fill(event.ticket_url));
   const stable=body=>body.replace(/^DTSTAMP:\d{8}T\d{6}Z/m,'DTSTAMP');
   assert.equal(stable(ics),stable(calendar(event)));
   if(deployed){
     verifyRuntime(icsHead,true);
     assert.equal(await icsHead.text(),'');
     assert.equal(Number(icsHead.headers.get('content-length')),Buffer.byteLength(ics));
   }
   assert(page.includes('id="listing-notice"') && page.includes('class="profile-key"'));
   assert(/src="\/admin\/(?:bundles\/[a-f0-9]{64}\/admin\/start|app)\.js"/.test(admin) && screen.includes('src="/screen/screen.js"'));
   assert.notEqual(profiles.eventWithdrawn,true,'Event snapshot and guest feed disagree');
   const release=decodeLineup(profiles,event);
   assert.equal(feed.revision,release.revision,'Poster and showcase revision differ');
   if (release.stage==='hidden') {
     assert.deepEqual(feed,{schema_version:1,slug:event.slug,revision:release.revision,published:false,artists:[]});
   } else {
     const poster=validateLineup(feed,event);
     if (poster.revision===source.revision) assert.deepEqual(poster,source);
     checkRosterProjection(poster,release,source);
   }
   assert(page.includes('href="#lineup"') && page.includes('id="lineup"') && page.includes('id="guest-lineup"'));
   assert(!page.includes('<li id="dj-'),'Artist rows must be withdrawn dynamically');
   assert(guest.includes('id="artists"') && guest.includes('/lineup/lineup.js'));
   assert(page.includes('id="venue"') && page.includes('id="venue-address">'+escapeHTML(event.address)+'</p>') &&
     page.includes('class="venue-jump">'+escapeHTML(event.venue)+'</a>'),'Built venue differs from current event');
   // Clients without JavaScript and search crawlers still see the built listing.
   const metadata=JSON.parse(page.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)?.[1] || 'null');
   const times=page.match(/data-start="([^"]+)" data-end="([^"]+)"/);
   assert(metadata?.url===event.ticket_url && metadata.location?.name===event.venue &&
     metadata.location.address===event.address+', Australia' &&
     [times?.[1],metadata.startDate].every(t=>Date.parse(t)===Date.parse(event.starts_at)) &&
     [times?.[2],metadata.endDate].every(t=>Date.parse(t)===Date.parse(event.ends_at)),
     'Built listing differs from current event. Rebuild before promotion.');
   const inertVenue=page.includes('data-venue-url="');
   if(deployed || page.includes('id="check-directions"')){
     assert(page.includes('id="check-directions" class="venue-btn primary" href="/directions" rel="noreferrer"'),'Missing directions fallback');
     await checkDirections(host,event);
   }
   if(deployed) assert(inertVenue,'Static HTML must gate venue links until event verification');
   for(const [id,host] of [['apple-maps','maps.apple.com'],['google-maps','www.google.com'],
      ['venue-uber','m.uber.com'],['venue-didi','global-rides-passenger.onelink.me']]) {
     const marker=inertVenue?'id="'+id+'" data-venue-url="https://'+host+'/':'id="'+id+'" href="https://'+host+'/';
     assert(page.includes(marker),'Missing venue link '+id);
     if(inertVenue) assert(!page.includes('id="'+id+'" href="'),'Static venue link must not bypass verification');
   }
   if (event.venue==='QQQ ST. Park' && event.address==='2 Peel St, Collingwood VIC 3066') {
     assert(page.includes('class="venue-preview"') && page.includes('data:image/svg+xml;base64,'));
     assert(page.includes('https://www.openstreetmap.org/copyright'));
   }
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
