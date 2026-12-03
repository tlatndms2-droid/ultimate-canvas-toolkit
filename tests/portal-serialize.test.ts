import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
const require=createRequire(path.resolve('tests/portal-serialize.test.ts'));
const {createSerializer}=require('../vendor/portal/src/serialize.cjs');
const {clone}=require('../vendor/portal/src/model.cjs');
const native=(root:any)=>JSON.stringify(root,null,'\t');
const node=(id:string,text:string,more:any={})=>({id,type:'text',text,x:0,y:0,width:200,height:100,...more});
const sample=():any=>({
 nodes:[node('a','hello'),node('b','줄\n바꿈 "따옴표" \\ 역슬래시 \u2028 😀 </script>',{styleAttributes:{},tags:[]}),node('entry','📁 p',{canvasPortalRef:{id:'p1',role:'entry'}}),{id:'g',type:'group',label:'묶음',x:-10,y:-10,width:500,height:500},{id:'l',type:'link',url:'https://example.com',websiteContent:'<html>'+'x'.repeat(5000)+'</html>',x:1.5,y:-0,width:1e21,height:100}],
 edges:[{id:'e1',fromNode:'a',fromSide:'right',toNode:'b',toSide:'left'}],
 canvasPortal:{version:1,canvasId:'c',portals:{p1:{id:'p1',type:'select',parentId:null,name:'p',entryId:'entry',exitId:'x1',graph:{nodes:[node('x1','exit',{canvasPortalRef:{id:'p1',role:'exit'}}),node('in1','안쪽 카드'),node('entry2','📁 q',{canvasPortalRef:{id:'p2',role:'entry'}})],edges:[]}},p2:{id:'p2',type:'select',parentId:'p1',name:'q',entryId:'entry2',exitId:'x2',graph:{nodes:[node('x2','exit'),node('a','same id as a root card')],edges:[{id:'e9',fromNode:'x2',toNode:'a'}]}}}},
 canvasMindmap:{version:1,items:[]},
});
test('the remembered-piece printer gives exactly the JSON.stringify text, first and repeated',()=>{
 const s=createSerializer(clone),root=sample();
 const first=s.serialize(root);assert.equal(first.text,native(root));assert.equal(first.stats.reused,0);
 const second=s.serialize(clone(root));assert.equal(second.text,native(root));assert.equal(second.stats.rebuilt,0);assert.equal(second.stats.reused,first.stats.rebuilt);
 assert.deepEqual(JSON.parse(second.text),JSON.parse(JSON.stringify(root)));
});
test('its bytes are the UTF-8 encoding of the text',()=>{
 const s=createSerializer(clone),root=sample();
 for(let i=0;i<3;i++){const r=s.serialize(root);assert.ok(Buffer.from(r.text,'utf8').equals(r.bytes()));root.nodes[0].x+=1;root.canvasPortal.portals.p1.graph.nodes[1].text+='가';}
});
test('every kind of change is picked up, including edits made in place inside hidden portals',()=>{
 const s=createSerializer(clone),root=sample();s.serialize(root);
 const steps:[string,(r:any)=>void,number?][]=[
  ['move one card',r=>{r.nodes[0].x=42;},1],
  ['edit text in place inside a hidden portal',r=>{r.canvasPortal.portals.p1.graph.nodes[1].text='바뀜';},1],
  ['edit a nested value in place',r=>{r.nodes[2].canvasPortalRef.role='exit';},1],
  ['add a nested key',r=>{r.nodes[1].styleAttributes.border='dashed';},1],
  ['reorder the keys of a card',r=>{const {id,...rest}=r.nodes[0];r.nodes[0]={...rest,id};},1],
  ['reorder cards',r=>{r.nodes.reverse();},0],
  ['add and remove cards',r=>{r.nodes.push(node('new','새 카드'));r.nodes.splice(1,1);},1],
  ['change an edge',r=>{r.edges[0].toSide='top';},1],
  ['add a portal',r=>{r.canvasPortal.portals.p3={id:'p3',parentId:null,graph:{nodes:[node('x3','exit')],edges:[]}};},1],
  ['remove a portal',r=>{delete r.canvasPortal.portals.p2;},0],
  ['empty a graph',r=>{r.canvasPortal.portals.p1.graph.nodes=[];},0],
  ['change a top-level value',r=>{r.canvasMindmap.items.push({a:1});r.extra='x';},0],
  ['undefined and odd values in a card',r=>{r.nodes[0].gone=undefined;r.nodes[0].bad=NaN;r.nodes[0].list=[undefined,()=>0];}],
  // The card with undefined values never matches its remembered copy, so it is rebuilt each time.
  ['undefined at the top level',r=>{r.cpLifecycle=undefined;r.fn=()=>0;},1],
  ['no change at all',()=>{},1],
 ];
 for(const [name,change,rebuilt] of steps){change(root);const r=s.serialize(root);assert.equal(r.text,native(root),name);if(rebuilt!==undefined)assert.equal(r.stats.rebuilt,rebuilt,name+': pieces rebuilt');}
});
test('the same card id in two spaces, and a duplicate id in one space, stay separate',()=>{
 const s=createSerializer(clone),root=sample();root.nodes.push(node('a','duplicate id in the root space'));
 for(let i=0;i<3;i++){assert.equal(s.serialize(root).text,native(root));root.canvasPortal.portals.p2.graph.nodes[1].text+='!';}
});
test('values the printer does not handle fall back to JSON.stringify for the whole root',()=>{
 const s=createSerializer(clone);
 for(const odd of [{when:new Date(0)},{k:{toJSON(){return 'K'}}},{s:new String('s')}]){const root={...sample(),...odd};const r=s.serialize(root);assert.equal(r.text,native(root));assert.equal(r.stats.native,true);assert.equal(r.bytes,null);}
 const inCard=sample();inCard.nodes[0].when=new Date(0);for(let i=0;i<2;i++){const r=s.serialize(inCard);assert.equal(r.text,native(inCard));inCard.nodes[0].when=new Date(i+1);}
 const loop:any=sample();loop.self=loop;assert.throws(()=>s.serialize(loop),TypeError);
});
test('random documents and random edits always match JSON.stringify',()=>{
 let seed=12345;const rnd=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;},pick=<T,>(a:T[])=>a[Math.floor(rnd()*a.length)];
 const text=()=>Array.from({length:Math.floor(rnd()*40)},()=>pick(['a','한','"','\\','\n','\t','\u0000','\u2029','😀','é',' ','/','<'])).join('');
 const value=(depth:number):any=>{const k=rnd();if(depth>3||k<0.3)return pick([text(),Math.round(rnd()*1e6)/100,-0,true,false,null]);if(k<0.6)return Array.from({length:Math.floor(rnd()*4)},()=>value(depth+1));return Object.fromEntries(Array.from({length:Math.floor(rnd()*4)},()=>[text().slice(0,5)||'k',value(depth+1)]));};
 const card=(id:string)=>({id,type:'text',text:text(),x:Math.floor(rnd()*1000),extra:value(0)});
 const graph=(prefix:string)=>({nodes:Array.from({length:1+Math.floor(rnd()*6)},(_,i)=>card(prefix+i)),edges:Array.from({length:Math.floor(rnd()*3)},(_,i)=>({id:prefix+'e'+i,fromNode:prefix+'0',label:text()}))});
 const root:any={...graph('r'),canvasPortal:{version:1,portals:Object.fromEntries(['p','q','r'].map(id=>[id,{id,parentId:null,graph:graph(id)}]))}};
 const s=createSerializer(clone),spaces=()=>[root,...Object.values(root.canvasPortal.portals).map((p:any)=>p.graph)];
 for(let round=0;round<300;round++){
  const g:any=pick(spaces()),k=rnd();
  if(k<0.4&&g.nodes.length)pick<any>(g.nodes).text=text();
  else if(k<0.6&&g.nodes.length)pick<any>(g.nodes).extra=value(0);
  else if(k<0.75)g.nodes.push(card('n'+round));
  else if(k<0.85&&g.nodes.length>1)g.nodes.splice(Math.floor(rnd()*g.nodes.length),1);
  else if(k<0.95&&g.edges.length)pick<any>(g.edges).label=text();
  const r=s.serialize(round%7?root:clone(root));assert.equal(r.text,native(root),'round '+round);
  if(round%25===0)assert.ok(Buffer.from(r.text,'utf8').equals(r.bytes()),'bytes, round '+round);
 }
});
// saveText() in the portal module: the text handed to Obsidian for writing.
import {readFileSync} from 'node:fs';
const mainSource=readFileSync('vendor/portal/src/main.cjs','utf8');
const saveText=new Function('M','S','Z','return function '+mainSource.slice(mainSource.indexOf('  saveText(s) {'),mainSource.indexOf('  capture(s) {')).trim())({clone},{known:(text:string,_root:any,bytes?:()=>Buffer)=>{handed.push(bytes);return text;}},require('../vendor/portal/src/serialize.cjs'));
const handed:any[]=[];
test('the save text is the JSON.stringify text and comes with ready bytes',()=>{
 const errors:any[]=[],plugin={notifyError:(e:any)=>errors.push(e)},s:any={root:sample()};handed.length=0;
 for(let i=0;i<3;i++){const text=saveText.call(plugin,s);assert.equal(text,native(s.root));assert.ok(Buffer.from(text,'utf8').equals(handed[i]()));s.root.nodes[0].x+=1;}
 assert.equal(s.saveStats.rebuilt,1);assert.deepEqual(errors,[]);
});
test('a save text that differs from JSON.stringify is replaced by it and turns the fast path off',()=>{
 const errors:any[]=[],plugin={notifyError:(e:any)=>errors.push(e)},s:any={root:sample()};handed.length=0;
 s.serializer={serialize:(root:any)=>({text:native(root)+' ',bytes:()=>Buffer.from(native(root)+' ','utf8'),stats:{}})};
 assert.equal(saveText.call(plugin,s),native(s.root));assert.equal(errors.length,1);assert.equal(s.serializer,null);assert.equal(handed[0],undefined);
 assert.equal(saveText.call(plugin,s),native(s.root));assert.equal(errors.length,1);
});
