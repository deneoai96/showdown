import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
const dir=resolve('dist');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.jpg':'image/jpeg','.webp':'image/webp','.png':'image/png','.ics':'text/calendar','.webmanifest':'application/manifest+json','.xml':'application/xml','.json':'application/json','.txt':'text/plain'};
const port = Number(process.env.PORT||4173);
createServer(async(req,res)=>{
  try{
    const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    const file=resolve(dir,'.'+(path==='/'?'/index.html':path));
    if(!file.startsWith(dir+sep)||!types[extname(file)])throw Error();
    const bytes=await readFile(file);
    res.writeHead(200,{'Content-Type':types[extname(file)],'X-Content-Type-Options':'nosniff'});
    res.end(bytes);
  }catch{res.writeHead(404);res.end('Page not found')}
}).listen(port,'127.0.0.1',()=>console.log('Preview at http://127.0.0.1:'+port));
