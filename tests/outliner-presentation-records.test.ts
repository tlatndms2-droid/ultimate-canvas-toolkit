import {test} from 'node:test';import assert from 'node:assert/strict';
import {promises as fs,readFileSync,existsSync} from 'node:fs';import path from 'node:path';import os from 'node:os';
import {buildSync} from 'esbuild';import vm from 'node:vm';import crypto from 'node:crypto';
const load=(entry:string)=>{const module={exports:{} as any};vm.runInNewContext(buildSync({entryPoints:[entry],bundle:true,format:'cjs',platform:'node',write:false}).outputFiles[0].text,{module,exports:module.exports,Buffer,crypto:globalThis.crypto,structuredClone,console,setTimeout,require:(id:string)=>id==='fs'?{promises:fs}:id==='path'?path:id==='crypto'?crypto:(()=>{throw Error(id);})()});return module.exports;};
const M=load('vendor/outliner/src/model.ts'),{CanvasSettingsFile}=load('vendor/outliner/src/partitioned-storage.ts');
const card=(id:string)=>({id,type:'text',text:id,x:0,y:0,width:10,height:10});
const record=()=>({steps:[{id:'s1',kind:'node',target:'a'},{id:'s2',kind:'area',target:'pt'},{id:'s3',kind:'node',target:'deleted'}],areas:[{id:'pt',name:'도입',x:1,y:2,width:300,height:200}],current:'s3',presentation:true});
const oldSettings={sort:'custom',descending:false,icons:true,iconPosition:'right',fitPadding:40,searchMode:'text',heading:2,order:true,orderMode:'both',vision:false,dim:true,animation:350,presentationSidebarRestore:{left:true,right:false}};
const plain=(v:any)=>JSON.parse(JSON.stringify(v));

test('saved presentation groups, order and settings survive load, sync, purge, removal, copy and save unchanged',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'uct-pt-'));
 try{
  const state={visionGroups:[],registered:['a'],collections:[{id:'c',name:'C',parent:null,refs:[{kind:'node',id:'a'}]}],meta:{a:{created:null,updated:null,signature:'',order:0}},custom:{},...record(),snapshot:{nodes:[card('a'),card('deleted')],edges:[]}};
  await fs.writeFile(path.join(dir,'data.json'),JSON.stringify({version:1,canvases:{'발표.canvas':state},settings:oldSettings}));
  let file=new CanvasSettingsFile(dir);const data=(await file.load()).data,s=data.canvases['발표.canvas'];
  M.sync(s,{nodes:[card('a'),card('b')],edges:[]});M.purgeMissing(s);M.register(s,['b']);M.unregister(s,'a');Object.assign(s,M.copyOutlinerHistory(s));
  await file.save(data);file=new CanvasSettingsFile(dir);const again=(await file.load()).data,r=again.canvases['발표.canvas'];
  assert.deepEqual(plain({steps:r.steps,areas:r.areas,current:r.current,presentation:r.presentation}),record());
  assert.deepEqual(plain(again.settings),oldSettings);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('no presentation command, tab or menu is left, and Vision Group is not blocked by an old presentation state',()=>{
 assert.equal(existsSync('vendor/outliner/src/presentation.ts'),false);
 const main=readFileSync('vendor/outliner/src/main.ts','utf8'),vision=readFileSync('vendor/outliner/src/vision-group.ts','utf8');
 assert.doesNotMatch(main,/Presentation|presentation-|pt-vision/);assert.doesNotMatch(vision,/\.presentation/);
 assert.match(vision,/Vision Group 추가/);
});
