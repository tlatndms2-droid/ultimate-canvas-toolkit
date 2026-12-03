import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import vm from 'node:vm';

function load(){
 const module={exports:{} as any};
 const context={module,exports:module.exports,require:(s:string)=>s==='obsidian'?{Component:class{},MarkdownRenderer:{}}:{registerRuntimeCleanup(){}}};
 vm.runInNewContext(transformSync(readFileSync('vendor/mindmap/src/size.ts','utf8'),{loader:'ts',format:'cjs'}).code,context);
 return module.exports as {sameSnapshot(a:unknown,b:unknown):boolean;snapshotKey(v:unknown):string|undefined};
}

test('sameSnapshot agrees with comparing sorted JSON keys', () => {
 const {sameSnapshot,snapshotKey}=load();
 const cases:[unknown,unknown][]=[
  [{a:1,b:2},{b:2,a:1}],
  [{a:1},{a:1,b:undefined}],
  [{a:1,f(){}},{a:1}],
  [[1,undefined],[1,null]],
  [[1,()=>0],[1,null]],
  [{a:NaN},{a:null}],
  [{a:Infinity},{a:null}],
  [{a:[1,2]},{a:[2,1]}],
  [{a:'x'},{a:'y'}],
  [{a:{b:{c:1}}},{a:{b:{c:1}}}],
  [{a:{b:{c:1}}},{a:{b:{c:2}}}],
  [{a:1},{a:'1'}],
  [{a:null},{}],
  [[],{}],
  [{nodes:[{id:'1',x:0,y:0,text:'hi'}],edges:[]},{edges:[],nodes:[{text:'hi',y:0,x:0,id:'1'}]}],
  [{nodes:[{id:'1',x:0}],edges:[]},{nodes:[{id:'1',x:1}],edges:[]}],
  [{d:new Date(0)},{d:'1970-01-01T00:00:00.000Z'}],
 ];
 for(const [a,b] of cases)assert.equal(sameSnapshot(a,b),snapshotKey(a)===snapshotKey(b),JSON.stringify([a,b]));
});

test('sameSnapshot stops early on a large changed Canvas', () => {
 const {sameSnapshot}=load();
 const big='x'.repeat(500000);
 const make=(first:number)=>({nodes:Array.from({length:1200},(_,i)=>({id:String(i),x:i===0?first:i,y:0,width:10,height:10,type:'link',url:'u',websiteContent:big+i})),edges:[]});
 const a=make(0),b=make(1);
 const start=performance.now();assert.equal(sameSnapshot(a,b),false);const ms=performance.now()-start;
 assert.ok(ms<20,`took ${ms}ms`);
 assert.equal(sameSnapshot(a,make(0)),true);
});
