import {test} from 'node:test';import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';import vm from 'node:vm';
const module={exports:{} as any};vm.runInNewContext(buildSync({entryPoints:['vendor/outliner/src/model.ts'],bundle:true,format:'cjs',platform:'node',write:false}).outputFiles[0].text,{module,exports:module.exports,crypto:globalThis.crypto});
const m=module.exports,json=(value:unknown)=>JSON.parse(JSON.stringify(value));
const card=(id:string,x:number,more={})=>({id,type:'text',x,y:0,width:100,height:100,text:id,...more});
const group={id:'g',type:'group',x:1000,y:-50,width:500,height:300,label:'그룹'};
const collection=(id:string,...ids:string[])=>({id,name:id,parent:null,refs:ids.map(id=>({kind:'node',id}))});
test('a card keeps its Collection while it is inside a Group and returns when it leaves',()=>{
 const s=m.emptyCanvas(),at=(x:number)=>({nodes:[card('a',x),group],edges:[]});s.collections=[collection('c','a')];
 m.sync(s,at(0));m.sync(s,at(1100));assert.deepEqual(json(s.collections[0].refs),[]);
 m.purgeMissing(s);m.sync(s,at(0));assert.deepEqual(json(s.collections[0]),collection('c','a'));
});
test('a held card does not come back after it was unregistered',()=>{
 const s=m.emptyCanvas(),at=(x:number)=>({nodes:[card('a',x),group],edges:[]});s.collections=[collection('c','a'),collection('d')];
 m.sync(s,at(1100));m.unregister(s,'a');m.sync(s,at(0));assert.deepEqual(json(s.collections.map((c:any)=>c.refs)),[[],[]]);
});
test('turning YouTube off in Canvas Search hides YouTube cards even while other link types stay on',()=>{
 const doc={nodes:[{...card('y',0),type:'link',text:undefined,url:'https://www.youtube.com/watch?v=1'},{...card('w',0),type:'link',text:undefined,url:'https://example.com/youtube-tips'}],edges:[]};
 const find=(...types:string[])=>json(m.search(doc,m.emptyCanvas(),'youtube',new Set(types),'text',2,new Map()).map((r:any)=>r.node.id));
 assert.deepEqual(find('Site URL'),['w']);assert.deepEqual(find('YouTube'),['y']);
});
test('Canvas Search ignores the hidden portal number and lists a matching line once',()=>{
 const portal=card('p',0,{text:'여행\n\n<small class="cp-persistent-id">P-01</small>'}),note=card('n',0,{text:'## 여행 준비\n여권\n여행 가방'});
 const find=(q:string,mode='all')=>json(m.search({nodes:[portal,note],edges:[]},m.emptyCanvas(),q,new Set(),mode,2,new Map()));
 assert.deepEqual(find('small'),[]);assert.deepEqual(find('P-01','text'),[]);
 const hits=find('여행');assert.deepEqual(hits.map((r:any)=>[r.node.id,r.mode,r.line]),[['n','heading',1],['p','line',1],['n','line',3]]);assert.equal(m.cardCount(hits),2);
 assert.deepEqual(find('여권 가방').map((r:any)=>[r.node.id,r.mode]),[['n','text']]);
});
