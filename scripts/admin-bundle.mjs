import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';

const source=new URL('../public/',import.meta.url);
const entries=['admin/start.js','admin/admin.css','admin/studio.css'];
// Explicit public code only. Preserve relative imports without copying media,
// private drafts or credentials. The graph test guards new dependencies.
export const adminFiles=Object.freeze([
  ...entries,'admin/app.js','admin/bulk.js','admin/model.js','admin/permissions.js',
  'admin/recovery.js','admin/release-review.js','admin/restore.js','admin/round-plan.js',
  'admin/studio.js','lineup/release.js'
].sort());

export async function adminBundle(read=async path=>readFile(new URL(path,source),'utf8')){
  const files=Object.fromEntries(await Promise.all(adminFiles.map(async file=>[
    file,(await read(file)).replaceAll('\r\n','\n')
  ])));
  const version=createHash('sha256').update(JSON.stringify(files)).digest('hex');
  const base='/admin/bundles/'+version+'/';
  let html=(await read('admin/index.html')).replaceAll('\r\n','\n');
  for(const path of entries){
    const url='"/'+path+'"';
    if(html.split(url).length!==2)throw Error('Missing or duplicate Backstage entry '+path);
    html=html.replace(url,'"'+base+path+'"');
  }
  return {base,html,files};
}

export async function writeAdminBundle(destination){
  const {base,html,files}=await adminBundle(path=>readFile(join('public',path),'utf8'));
  await Promise.all(Object.entries(files).map(async ([file,content])=>{
    const target=join(destination,base.slice(1),file);
    await mkdir(dirname(target),{recursive:true});
    await writeFile(target,content);
  }));
  await writeFile(join(destination,'admin/index.html'),html);
}
