import {createHash} from 'node:crypto';
import {readFile,writeFile,cp,mkdir,rm} from 'node:fs/promises';
import {calendar,dateText,getEvent} from './event.mjs';
import {validateLineup} from './lineup.mjs';
const read=p=>readFile(p,'utf8');
const {event:e,source}=await getEvent();
const lineup=validateLineup(JSON.parse(await read('data/melbourne-2027.json')),e);
const esc=s=>String(s).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const shortdate=dateText(e.starts_at,{weekday:'short',day:'numeric',month:'short',year:'numeric'}).replaceAll(',','');
const date=iso=>dateText(iso,{weekday:'long',day:'numeric',month:'long',year:'numeric'}).replaceAll(',','');
const time=iso=>dateText(iso,{hour:'numeric',minute:'numeric',hour12:true}).replace(':00','').replace(/[\s\u202f]/g,'').toLowerCase();
const data={...e,perround:e.contestant_count/e.round_count,date:date(e.starts_at),shortdate,time:time(e.starts_at)+' – '+time(e.ends_at),starttime:time(e.starts_at),endtime:time(e.ends_at),enddate:date(e.ends_at),year:dateText(e.starts_at,{year:'numeric'}),map:'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(e.venue+', '+e.address+', Australia')};
const instagram='<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="2.8" y="2.8" width="18.4" height="18.4" rx="5.4"/><circle cx="12" cy="12" r="4.45"/><circle cx="17.65" cy="6.4" r="1.2" fill="currentColor" stroke="none"/></svg>';
const soundcloud='<svg aria-hidden="true" viewBox="0 0 36 20"><path d="M1 12v3m2.6-5v7m2.6-8.5V18m2.6-13v13m2.6-14v14m2.6-11v11"/><path fill="currentColor" stroke="none" d="M16 3.2A9.1 9.1 0 0 1 30 9a5.1 5.1 0 1 1 .8 10.1H17.4c-.8 0-1.4-.5-1.4-1.3Z"/></svg>';
function profile(url,platform,icon,name) {
  if (!url) return '';
  return `<a class="dj-profile ${platform.toLowerCase()}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${name} on ${platform} (opens in a new tab)" title="${name} on ${platform}">${icon}</a>`;
}
const pieces={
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
let html=(await read('index.template.html')).replace(/{{(\w+)}}/g,(_,key)=>{
 if (Object.hasOwn(pieces,key))return pieces[key];
 if(!Object.hasOwn(data,key))throw new Error('Missing field '+key);
 return esc(data[key]);
});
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
  'index.html':html,'showdown.ics':calendar(e),'event.json':JSON.stringify(e),
  'lineup.json':JSON.stringify(lineup),
  '_headers':'/*\n'+headers.map(h=>'  '+h.key+': '+h.value).join('\n')+'\n/lineup.json\n  Cache-Control: public, max-age=0, must-revalidate\n',
  'robots.txt':'User-agent: *\nAllow: /\nSitemap: https://showdownaus.com/sitemap.xml\n',
  'sitemap.xml':'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://showdownaus.com/</loc></url></urlset>'
}).map(([file,value])=>writeFile('dist/'+file,value)));
console.log('Built SHOWDOWN from '+source);

