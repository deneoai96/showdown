import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
const src=readFileSync(new URL('../public/vote/app.js',import.meta.url),'utf8');
for(const [search,caption] of [['?manage','Live voting'],['?judge','Judge profile'],['','Audience Choice']]){
 test('Render '+caption,async()=>{
  const dom={'#view':{},'#sync':{},'#alert':{},'#output':{}};
  const data={artists:[{id:'a',name:'DJ <A>'}],judges:[],cards:[],profile:{joined:false,name:'Test'},totals:[{id:'a',n:0,votes:0}],log:[],issued:0,fit:true,judging:true,audience:true};
  const context=vm.createContext({location:{search,hash:'',pathname:'/vote/'},history:{replaceState(){}},setInterval(){},AbortSignal,
   document:{querySelector:k=>dom[k],querySelectorAll:()=>[],addEventListener(){}},window:{addEventListener(){}},fetch:async()=>Response.json(data)});
  vm.runInContext(src,context);
  await new Promise(r=>setImmediate(r));
  const page=()=>dom['#view'].innerHTML;
  assert.ok(page().includes(caption),dom['#alert'].textContent);
  assert.ok(!page().includes('DJ <A>'));
  if(search==='?judge'){
   vm.runInContext("state.profile.joined=true;selected='a';editing=true;render()",context);
   assert.deepEqual([...page().matchAll(/max="(\d+)"/g)].map(x=>+x[1]),[30,25,25,15,5]);
   assert.match(page(),/Submit score/);
  }
  if(!search){
   vm.runInContext("selected='a';render()",context);
   assert.match(page(),/Confirm vote/);
   assert.doesNotMatch(page(),/Judge averages/);
  }
 });
}
