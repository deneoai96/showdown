import {createHash} from 'node:crypto';
import {readFile,writeFile,cp,mkdir,rm} from 'node:fs/promises';
import {calendar,dateText,getEvent,melbourne} from './event.mjs';
import {venueLinks} from './venue.mjs';
import {validateLineup} from './lineup.mjs';
const read=p=>readFile(p,'utf8');
const {event:e,source}=await getEvent();
const template=await read('index.template.html');
const notice=`<section id="listing-notice" class="section" tabindex="-1" role="status" ${e?'hidden':''}>
  <div><p class="kicker">SHOWDOWN Melbourne</p><h2>Listing<br>unavailable</h2></div>
  <div><p class="plain">Tickets and event details are currently unavailable. Check back before travelling.</p>
  <p class="plain"><a class="underline" href="/">Check again</a></p></div>
</section>`;

function unavailable() {
  const interest=template.match(/<section [^>]*id="interest"[^>]*>[\s\S]*?<\/section>/)?.[0];
  if(!interest) throw new Error('Missing DJ interest form');
  const html=`<!doctype html>
<html lang="en-AU"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>SHOWDOWN Melbourne | Listing unavailable</title>
<link rel="stylesheet" href="site.css"><script src="site.js" defer></script>
</head><body><main><h1 class="sr">SHOWDOWN Melbourne</h1>${notice}${interest}</main></body></html>`;
  const status={slug:melbourne.slug,published:false};
  return {html,event:status,lineup:{...status,schema_version:1,artists:[]}};
}

async function published(e) {
  const lineup=validateLineup(JSON.parse(await read('data/melbourne-2027.json')),e);
  const esc=s=>String(s).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
  const shortdate=dateText(e.starts_at,{weekday:'short',day:'numeric',month:'short',year:'numeric'}).replaceAll(',','');
  const date=iso=>dateText(iso,{weekday:'long',day:'numeric',month:'long',year:'numeric'}).replaceAll(',','');
  const time=iso=>dateText(iso,{hour:'numeric',minute:'numeric',hour12:true}).replace(':00','').replace(/[\s\u202f]/g,'').toLowerCase();
  const {pinned,apple,google,uber,didi}=venueLinks(e);
  const data={...e,apple,google,uber,didi,perround:e.contestant_count/e.round_count,date:date(e.starts_at),shortdate,time:time(e.starts_at)+' – '+time(e.ends_at),starttime:time(e.starts_at),endtime:time(e.ends_at),enddate:date(e.ends_at),year:dateText(e.starts_at,{year:'numeric'})};
  const instagram='<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="2.8" y="2.8" width="18.4" height="18.4" rx="5.4"/><circle cx="12" cy="12" r="4.45"/><circle cx="17.65" cy="6.4" r="1.2" fill="currentColor" stroke="none"/></svg>';
  const soundcloud='<svg aria-hidden="true" viewBox="0 0 36 20"><path d="M1 12v3m2.6-5v7m2.6-8.5V18m2.6-13v13m2.6-14v14m2.6-11v11"/><path fill="currentColor" stroke="none" d="M16 3.2A9.1 9.1 0 0 1 30 9a5.1 5.1 0 1 1 .8 10.1H17.4c-.8 0-1.4-.5-1.4-1.3Z"/></svg>';
  function profile(url,platform,icon,name) {
    if (!url) return '';
    return `<a class="dj-profile ${platform.toLowerCase()}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${name} on ${platform} (opens in a new tab)" title="${name} on ${platform}">${icon}</a>`;
  }
  const icon=shapes=>`<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${shapes}</svg>`;
  const pieces={
    profileKey:[['Instagram',instagram],['SoundCloud',soundcloud]].map(([platform,icon])=>{
      const key=platform.toLowerCase();
      const count=lineup.artists.filter(artist=>artist[key+'_url']).length;
      return count ? `<span class="${key}">${icon}${platform} <b>${count}</b></span>` : '';
    }).join(''),
    pinIcon:icon('<path d="M5 6 8 3h8l3 3v7l-7 8-7-8Z"/><circle cx="12" cy="9.5" r="1.7" fill="currentColor" stroke="none"/>'),
    carIcon:icon('<path d="m3.5 10 1.7-5A2.5 2.5 0 0 1 7.6 3.5h8.8A2.5 2.5 0 0 1 18.8 5l1.7 5M4 10h16c1.1 0 2 .9 2 2v5H2v-5c0-1.1.9-2 2-2ZM3 17v2.5h3V17m12 0v2.5h3V17M5 13.5h2m10 0h2m-9 .5h4"/>'),
    trainIcon:icon('<rect x="5" y="2" width="14" height="16" rx="3"/><path d="M5 6h14M5 12h14m-11 3h.5m7 0h.5M9 18l-3 4m9-4 3 4M8 20.5h8"/>'),
    walkIcon:icon('<circle cx="14.4" cy="3" r="1.65" fill="currentColor"/><path d="m6 12 1-4 5-2 3 5 4 1m-7-6-2 8 4 2 1 6m-6-5-3 5"/>'),
    mapIcon:icon('<path d="m2.5 5 6-2.5 7 3 6-2.5v16l-6 2.5-7-3-6 2.5Zm6-2.5v16m7-13v16"/>'),
    copyIcon:icon('<rect x="8.5" y="8.5" width="12" height="12" rx="1"/><path d="M14.5 5.5V3h-11v11H6"/>'),
    venueMap:pinned?`<div class="venue-map">
     <a href="${esc(apple)}" class="venue-preview" aria-label="Open directions to ${esc(e.venue)} in Apple Maps" target="_blank" rel="noopener noreferrer">
      <img alt="" width="1120" height="414" src="data:image/svg+xml;base64,${(await readFile('data/qqq-st-park.svg')).toString('base64')}">
      <span aria-hidden="true">${esc(e.venue)}</span>
     </a>
     <a class="map-credit" href="https://www.openstreetmap.org/copyright" rel="noopener noreferrer" target="_blank">© OpenStreetMap contributors</a>
    </div>`:'',
    uberCopy:pinned?'':' data-copy-first',
    rideHint:pinned?'Tap DiDi to copy the address, then paste it into “Where to?”':'Tap a ride app to copy the address, then paste it into your destination.',

    lineup:lineup.artists.map(({id,display_name,instagram_url,soundcloud_url})=>{
      const name=esc(display_name);
      return `<li id="dj-${id}" class="dj" tabindex="-1">
   <span class="dj-name">${name}</span>
   ${profile(instagram_url,'Instagram',instagram,name)}
   ${profile(soundcloud_url,'SoundCloud',soundcloud,name)}
   <button class="share-dj" type="button" aria-label="Share ${name}" title="Share DJ" hidden><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M8 10 16 5.5M8 14l8 4.5"/><circle cx="5" cy="12" r="3"/><circle cx="18.5" cy="4.5" r="3"/><circle cx="18.5" cy="19.5" r="3"/></svg></button>
   <button class="save-dj" type="button" aria-label="Save ${name}" aria-pressed="false" title="Save DJ" hidden><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 3h14v18l-7-4.8L5 21Z"/></svg></button>
  </li>`;
    }).join('\n'),
    ticket:'<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square"><path d="M2 5h20v4a3 3 0 0 0 0 6v4H2v-4a3 3 0 0 0 0-6z M15 5v2 M15 11v2 M15 17v2"/></svg>',
    clock:['Days','Hrs','Min','Sec'].map((s,i)=> (i?'<em aria-hidden="true">:</em>':'')+'<span><b>–&nbsp;</b><small>'+s+'</small></span>').join(''),
    jsonld:JSON.stringify({'@context':'https://schema.org','@type':'MusicEvent',name:'SHOWDOWN Championship',url:e.ticket_url,image:'https://showdownaus.com/assets/showdown-crest.png',startDate:e.starts_at,endDate:e.ends_at,eventAttendanceMode:'https://schema.org/OfflineEventAttendanceMode',location:{'@type':'Place',name:e.venue,address:e.address+', Australia'},organizer:{'@type':'Organization',name:'Beatdown'},typicalAgeRange:'18-'}).replaceAll('<','\\u003c')
  };
  const html=template.replace(/{{(\w+)}}/g,(_,key)=>{
   if (Object.hasOwn(pieces,key))return pieces[key];
   if(!Object.hasOwn(data,key))throw new Error('Missing field '+key);
   return esc(data[key]);
  });
  return {html:html.replace('<main>','<main>'+notice),event:e,lineup};
}
let {html,event,lineup}=e ? await published(e) : unavailable();
// A returning browser can otherwise combine today's HTML with older cached assets.
for(const name of ['site.css','site.js']) {
  const version=createHash('sha256').update(await readFile('public/'+name)).digest('hex').slice(0,16);
  html=html.replace('"'+name+'"','"'+name+'?v='+version+'"');
}
await rm('dist',{recursive:true,force:true});
await mkdir('dist',{recursive:true});
await cp('public','dist',{recursive:true});
const headers=JSON.parse(await read('vercel.json')).headers[0].headers;
await Promise.all(Object.entries({
  'index.html':html,'event.json':JSON.stringify(event),
  ...(e ? {'showdown.ics':calendar(e)} : {'404.html':'<!doctype html><title>SHOWDOWN</title><p>Listing unavailable.</p>'}),
  'lineup.json':JSON.stringify(lineup),
  '_headers':'/*\n'+headers.map(h=>'  '+h.key+': '+h.value).join('\n')+'\n'+
    ['/','/index.html','/event.json','/lineup.json','/showdown.ics'].map(path=>path+'\n  Cache-Control: public, max-age=0, must-revalidate\n').join(''),
  'robots.txt':'User-agent: *\nAllow: /\nSitemap: https://showdownaus.com/sitemap.xml\n',
  'sitemap.xml':'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://showdownaus.com/</loc></url></urlset>'
}).map(([file,value])=>writeFile('dist/'+file,value)));
console.log('Built SHOWDOWN from '+source);

