// Exercise the generated assets and Pages handlers with intercepted public reads.
import dns from 'node:dns/promises';
import {syncBuiltinESMExports} from 'node:module';
import {readFile} from 'node:fs/promises';
import {database} from '../local-db.mjs';
import {handle} from '../../backstage/server.js';
import {onRequest as directions} from '../../functions/directions.js';
import {onRequest as tickets} from '../../functions/tickets.js';
import {onRequest as snapshot} from '../../functions/event.json.js';
import {onRequest as download} from '../../functions/showdown.ics.js';
dns.resolveNs=async()=>['a.ns.cloudflare.com','b.ns.cloudflare.com'];
syncBuiltinESMExports();
const db=database();
const visible=!process.argv.includes('--expect-unavailable');
const event=JSON.parse(await readFile('dist/event.json','utf8'));
const routes=JSON.parse(await readFile('dist/_routes.json','utf8')).include;
const env={SUPABASE_URL:'https://tnagrhznsoieoqozeycw.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};
global.fetch=async (url,options={})=>{
 const {hostname,pathname:p}=new URL(url);
 if(hostname==='www.showdownaus.com')return Response.redirect('https://showdownaus.com/?via=check',301);
 if(p==='/api/interest')return Response.json({ok:false},{status:405});
 const request=new Request(url,options);
 if(['/api/lineup','/lineup.json','/api/backstage'].includes(p))return handle(request,db,{listed:async()=>visible});
 if(routes.includes(p)&&['/event.json','/showdown.ics','/tickets','/directions'].includes(p)){
   const serve=p==='/directions'?directions:p==='/tickets'?tickets:p==='/event.json'?snapshot:download;
   return serve({request,env,fetch:async()=>Response.json(visible?[event]:[])});
 }
 const type=p.startsWith('/assets/')?'image/png':p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':p.endsWith('/')||p.endsWith('.html')?'text/html':'text/plain';
 return new Response(await readFile('dist'+p+(p.endsWith('/')?'index.html':'')),{headers:{'content-type':type}});
};
await import('../../scripts/check-live.mjs');
