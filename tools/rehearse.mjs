// Local-only rehearsal. No production credentials, outbound emails or connected services.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
import {Readable} from 'node:stream';
import {database} from './local-db.mjs';
import {handle,initialise} from '../backstage/server.js';
import {owners} from '../backstage/owners.js';
import {createHash} from 'node:crypto';
const db=database();
await initialise(db);
owners.clear();
for(const name of ['Dene','Joel'])owners.set(createHash('sha256').update(name.toLowerCase()+'@example.invalid').digest('hex'),name);
const dir=resolve('dist'),port=Number(process.env.PORT||4174),origin='http://127.0.0.1:'+port;
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.jpg':'image/jpeg','.webp':'image/webp','.png':'image/png','.ics':'text/calendar','.webmanifest':'application/manifest+json','.xml':'application/xml','.json':'application/json','.txt':'text/plain'};
createServer(async(req,res)=>{
 try{
  if(req.headers.host!=='127.0.0.1:'+port)throw Error();
  const url=new URL(req.url,origin),path=decodeURIComponent(url.pathname);
  if(path==='/tickets'||path==='/directions'){
   res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});
   return res.end('SHOWDOWN rehearsal. Live ticket and venue checks are disabled.');
  }
  if(path.startsWith('/api/')||path==='/lineup.json'){
   let localCode;
   const request=new Request(url,{method:req.method,headers:{...req.headers,cookie:(req.headers.cookie||'').replace(/\bsd-/g,'__Host-sd-')},...(req.method==='POST'?{body:Readable.toWeb(req),duplex:'half'}:{})});
   const response=await handle(request,db,{origin,listed:async()=>true,send:async(_,code)=>{localCode=code}});
   if(localCode)response.headers.set('X-Rehearsal-Code',localCode);
   const h=Object.fromEntries(response.headers);
   if(h['set-cookie'])h['set-cookie']=h['set-cookie'].replace('__Host-','').replace('; Secure','');
   res.writeHead(response.status,h);res.end(new Uint8Array(await response.arrayBuffer()));return;
  }
  if(['/admin','/lineup','/screen'].includes(path)){res.writeHead(302,{Location:path+'/'+url.search});res.end();return}
  const file=resolve(dir,'.'+(path.endsWith('/')?path+'index.html':path));
  if(!file.startsWith(dir+sep)||!types[extname(file)])throw Error();
  const bytes=await readFile(file);
  res.writeHead(200,{'Content-Type':types[extname(file)],'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
   'Content-Security-Policy':"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:"});
  res.end(bytes);
 }catch{res.writeHead(404);res.end('Page not found')}
}).listen(port,'127.0.0.1',()=>console.log('Rehearsal only, all changes temporary. Open '+origin+'/admin/ and use dene@example.invalid or joel@example.invalid.'));
