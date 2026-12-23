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
test('Outliner records follow cards into a portal and back out, with their Collection, name and order',()=>{
 const root='a.canvas',portal='a.canvas#uct-portal:p',s=m.emptyCanvas(),canvases:any={[root]:s};
 m.sync(s,{nodes:[card('a',0),card('b',200),card('v',400,{type:'group'})],edges:[]});m.register(s,['a','b']);s.meta.a.name='이름';
 s.collections=[collection('top'),{...collection('c','a'),parent:'top'}];s.custom={root:['b','a']};s.visionGroups=[{id:'v',name:'V',x:400,y:0,width:100,height:100,native:true}];
 const before=json({registered:s.registered,collections:s.collections,custom:s.custom,visionGroups:s.visionGroups,name:s.meta.a.name});
 const spaces=(rootIds:string[],portalIds?:string[])=>[{key:root,ids:new Set(rootIds)},...(portalIds?[{key:portal,ids:new Set(portalIds)}]:[])];
 assert.equal(m.adoptRecords(canvases,spaces(['b','entry'],['a','v','exit']),Object.keys(canvases)),true);
 const inside=canvases[portal];assert.deepEqual(json(inside.registered),['a']);assert.equal(inside.meta.a.name,'이름');assert.deepEqual(json(inside.collections.map((c:any)=>[c.id,c.parent,c.refs.length])),[['top',null,0],['c','top',1]]);assert.equal(inside.visionGroups[0].id,'v');
 assert.deepEqual(json(s.registered),['b']);assert.equal(s.meta.a,undefined);
 assert.equal(m.adoptRecords(canvases,spaces(['b','entry'],['a','v','exit']),Object.keys(canvases)),false);
 m.purgeMissing(s,new Set(['b','entry']));
 m.adoptRecords(canvases,spaces(['a','b','v']),Object.keys(canvases));
 const after=json({registered:s.registered,collections:s.collections,custom:s.custom,visionGroups:s.visionGroups,name:s.meta.a.name});
 assert.deepEqual({...after,registered:after.registered.sort()},before);
});
test('Outliner Undo restores only the list change and leaves later Vision Groups and card records alone',()=>{
 const s=m.emptyCanvas();m.sync(s,{nodes:[card('a',0)],edges:[]},1);m.register(s,['a']);
 const history=m.copyOutlinerHistory(s);s.meta.a.name='새 이름';
 s.visionGroups=[{id:'v',name:'V',x:0,y:0,width:1,height:1,native:true}];s.areas=[{id:'p',name:'P',x:9,y:0,width:1,height:1}];m.sync(s,{nodes:[card('a',0,{text:'고침'}),card('b',9)],edges:[]},5);
 assert.deepEqual(json(m.restoreOutlinerHistory(s,history)),['표시 이름']);
 assert.equal(s.meta.a.name,undefined);assert.equal(s.meta.a.updated,5);assert.ok(s.meta.b);assert.equal(s.visionGroups.length,1);assert.equal(s.areas[0].x,9);
});
