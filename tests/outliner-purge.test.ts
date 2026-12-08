import {test} from 'node:test';import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';import vm from 'node:vm';
const module={exports:{} as any};vm.runInNewContext(buildSync({entryPoints:['vendor/outliner/src/model.ts'],bundle:true,format:'cjs',platform:'node',write:false}).outputFiles[0].text,{module,exports:module.exports,crypto:globalThis.crypto});
const {purgeMissing}=module.exports;
const state=()=>({visionGroups:[{id:'vg',name:'V',x:0,y:0,width:1,height:1,native:true},{id:'old',name:'L',x:0,y:0,width:1,height:1}],registered:['a','gone'],collections:[{id:'c',name:'C',parent:null,refs:[{kind:'node' as const,id:'gone'},{kind:'node' as const,id:'a'}]}],meta:{a:{created:null,updated:null,signature:'',order:0},gone:{created:null,updated:null,signature:'',order:1}},custom:{},steps:[{id:'s',kind:'node' as const,target:'gone'}],areas:[],current:'s',presentation:false,snapshot:{nodes:[{id:'a',type:'text',x:0,y:0,width:1,height:1}],edges:[]}});
test('purge drops deleted cards and deleted Vision Groups, but keeps Vision Groups not yet placed on the canvas',()=>{
 const s=state();purgeMissing(s as any);
 assert.deepEqual(s.registered,['a']);assert.deepEqual(s.collections[0].refs,[{kind:'node',id:'a'}]);assert.deepEqual(Object.keys(s.meta),['a']);assert.equal(s.steps.length,0);assert.equal(s.current,null);
 assert.deepEqual(s.visionGroups.map(a=>a.id),['old']);
});
test('purge can check a portal space against that portal graph instead of the snapshot',()=>{
 const s=state();purgeMissing(s as any,new Set(['gone','vg']));
 assert.deepEqual(s.registered,['gone']);assert.deepEqual(s.visionGroups.map(a=>a.id),['vg','old']);
});
