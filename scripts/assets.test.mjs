import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {calendar,melbourne} from './event.mjs';

// See the sources and credits in README.md. Review new media before adding it.
const artwork = {
  'championship.png': '61797c3bc0e4bcd36db0f70c985df3e86fde0a0497b4da57f1d71c8a42f0063e',
  'showdown-crest.png': '53418e0d80c24b328bec53039add346a761ec8d06e81242ca02d69082af01e32',
  'yvette-de-wit.jpg': 'a33716ca56d694c85aef7104eb6c79077b181aca6d72671a1f07670f37a6198e',
  'icon.png': 'd0fbc9dd8f8adad94d5f71e24a003c16811122de97b365fff798c0c200877bea',
  'small.png': '77dfe208ab731c25a34c08e9fdadd1d24f19be8d0c24761918d763a879c6704f'
};
test('media matches the supplied crests, credited photo and type icons',async()=>{
  const files = await readdir('public/assets');
  assert.deepEqual(files.sort(), [...Object.keys(artwork),'Anton-OFL.txt','anton.woff2'].sort());
  for (const [name,hash] of Object.entries(artwork)) {
    const bytes = await readFile('public/assets/'+name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),hash,name);
  }
});
test('sharing uses the landscape crest and the photo has a credit',async()=>{
  const page = await readFile('index.template.html','utf8');
  assert.ok(page.includes('property="og:image" content="https://showdownaus.com/assets/showdown-crest.png"'));
  assert.ok(page.includes('NYrVisodQ2M') && page.includes('Yvette de Wit'));
  assert.doesNotMatch(page,/<marquee\b|class="(?:ticker|belt)"/i);
});
test('site copy and shared titles stay free of em dashes',async()=>{
  const page=await readFile('index.template.html','utf8');
  const title='SHOWDOWN Championship '+melbourne.city;
  const preview=page.replaceAll('{{city}}',melbourne.city);
  assert.ok(preview.includes('property="og:title" content="'+title+'"'));
  assert.ok(preview.includes('<title>'+title+' | '));
  assert.ok(calendar(melbourne).includes('SUMMARY:'+title+'\r\n'));
  for(const path of ['index.template.html','public/site.js','public/site.css','public/manifest.webmanifest','scripts/build.mjs']){
    assert.doesNotMatch(await readFile(path,'utf8'),/\u2014|&(?:mdash|#0*8212|#x0*2014);|\\u2014/i,path);
  }
});
