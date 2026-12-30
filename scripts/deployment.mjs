import {resolveNs} from 'node:dns/promises';
import {readFile,readdir} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {homepageScript} from './homepage.mjs';
import {adminBundle} from './admin-bundle.mjs';
import {release} from '../public/admin/model.js';
import {initialRevision,initialTime,seed} from '../backstage/seed.js';

const domain='showdownaus.com';
const source=new URL('../public/',import.meta.url);
const normal=text=>text.replaceAll('\r\n','\n');

export async function delegation(resolve=resolveNs,request=fetch){
  let servers,via='system DNS';
  try{servers=await resolve(domain)}
  catch(error){
    // Only fall back on a transport failure. Never hide an authoritative answer.
    if(!['ECONNREFUSED','ETIMEOUT','ETIMEDOUT'].includes(error.code))throw error;
    const res=await request('https://dns.google/resolve?name='+domain+'&type=NS',
      {redirect:'error',signal:AbortSignal.timeout(7000)});
    if(!res.ok)throw Error('DNS over HTTPS unavailable');
    const reply=await res.json();
    if(reply.Status!==0||reply.TC!==false||!Array.isArray(reply.Answer))
      throw Error('Incomplete NS response');
    servers=reply.Answer.filter(a=>a.type===2&&a.name===domain+'.').map(a=>a.data);
    via='Google DNS over HTTPS after '+error.code;
  }
  const names=new Set(servers.map(ns=>ns.toLowerCase().replace(/\.$/,'')));
  if(names.size<2||[...names].some(ns=>!/^[a-z0-9-]+\.ns\.cloudflare\.com$/.test(ns)))
    throw Error('Cloudflare delegation pending');
  return via;
}

export function checkLaunchFeeds(poster,api,approved){
  // Strict first release only. Later owner-published revisions use the normal check.
  const expected=release(seed(),'lineup',initialRevision,initialTime);
  if(!isDeepStrictEqual(poster,approved)||!isDeepStrictEqual(api,expected))
    throw Error('Initial release differs from approved Melbourne lineup. Inspect the revision and public fields.');
}

// Compare the actual responses used by the individual host checks, not a
// second set of reads which could cross a publication. Do not print the
// payload: a failing response might contain unintended fields.
export function checkFeedAgreement(primary,fallback) {
  for (const key of ['poster','api','withdrawn']) {
    if (!isDeepStrictEqual(primary[key],fallback[key]))
      throw Error('Public '+key+' differs between origins. Check the latest release and repeat after publication settles.');
  }
}

// Later releases may update approved names, links and profile fields, but
// the selected roster and compatibility poster order must remain stable.
export function checkRosterProjection(poster,release,approved) {
  const ids=approved.artists.map(a=>a.id);
  if (!isDeepStrictEqual(poster.artists.map(a=>a.id),ids))
    throw Error('Public roster IDs or poster order differ from the selected roster.');
  const details=new Map(release.artists.map(a=>[a.id,a]));
  if (details.size!==ids.length || !ids.every(id=>details.has(id)))
    throw Error('Guest release IDs differ from the selected roster.');
  for (const artist of poster.artists) {
    const card=details.get(artist.id);
    if (card.name!==artist.display_name ||
        card.instagram!==(artist.instagram_url||'') ||
        card.soundcloud!==(artist.soundcloud_url||''))
      throw Error('Guest and compatibility artist projections differ.');
  }
}

export async function verifyAsset(path,response,expected){
  const type=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const mime=path.endsWith('.js')?['application/javascript','text/javascript']:['text/css'];
  if(response.status!==200||!mime.includes(type))throw Error(path+' did not return the expected asset type');
  if(normal(await response.text())!==normal(expected))throw Error(path+' differs from this checkout');
}

export async function verifyLaunchFiles(check,host){
  // A Pages fallback can return the homepage with status 200 for any missing import.
  const denied=await check('/api/backstage',host,403);
  if(!denied.headers.get('content-type')?.includes('application/json')||
     !denied.headers.get('cache-control')?.includes('no-store')||
     !isDeepStrictEqual(await denied.json(),{error:'Use the official SHOWDOWN website.'}))
    throw Error('Unexpected unauthenticated Backstage response');
  const bundle=await adminBundle();
  const page=await check('/admin/',host);
  if(!page.headers.get('content-type')?.includes('text/html')||
     normal(await page.text())!==bundle.html)
    throw Error('Backstage entry does not match the versioned module graph of this checkout');
  const pinned=Object.entries(bundle.files);
  for(let i=0;i<pinned.length;i+=4){
    await Promise.all(pinned.slice(i,i+4).map(async ([file,content])=>{
      const path=bundle.base+file;
      await verifyAsset(path,await check(path,host),content);
    }));
  }
  const files=['site.css','site.js','bookmarks.js'];
  for(const folder of ['admin','lineup','screen']){
    const names=await readdir(new URL(folder+'/',source));
    for(const name of names)if(/\.(css|js)$/.test(name))files.push(folder+'/'+name);
  }
  for(let i=0;i<files.length;i+=4){
    await Promise.all(files.slice(i,i+4).map(async file=>{
      let content=await readFile(new URL(file,source),'utf8');
      if(file==='site.js')content=homepageScript(content);
      const path='/'+file;
      await verifyAsset(path,await check(path,host),content);
    }));
  }
}
