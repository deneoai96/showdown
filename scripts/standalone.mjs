import {readFile,writeFile} from 'node:fs/promises';
const read=(name,enc='utf8')=>readFile('dist/'+name,enc);
const data=async(name,mime)=>'data:'+mime+';base64,'+await read(name,'base64');
const css=await read('site.css'),script=await read('site.js');
let html=(await read('index.html'))
 .replace(/<link rel="stylesheet" href="site\.css(?:\?v=[a-f0-9]+)?">/,()=>'<style>'+css+'</style>')
 .replace(/<script src="site\.js(?:\?v=[a-f0-9]+)?" defer><\/script>/,'')
 .replace(/<link rel="(manifest|preload|apple-touch-icon)"[^>]*>/g,'')
 .replace('href="/directions"','hidden')
 .replaceAll('href="/tickets"','aria-disabled="true"')
 .replace('</body>',()=>'<script>'+script+'</script></body>');
for(const [name,mime] of Object.entries({
  'assets/yvette-de-wit.jpg':'image/jpeg',
  'assets/championship.png':'image/png','assets/icon.png':'image/png',
  'assets/anton.woff2':'font/woff2','showdown.ics':'text/calendar'
})) if(html.includes('"'+name+'"')) html=html.replaceAll('"'+name+'"','"'+await data(name,mime)+'"');
await writeFile('Showdown-Preview.html',html);
