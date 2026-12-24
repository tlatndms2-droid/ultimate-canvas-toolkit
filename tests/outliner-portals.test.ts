import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import vm from 'node:vm';
import {portalRows,foldable,findPortals,type PortalItem} from '../vendor/outliner/src/portals.ts';
import {listFormats,nodeFormats} from '../vendor/outliner/src/filter.ts';

const module={exports:{} as any};vm.runInNewContext(buildSync({entryPoints:['vendor/outliner/src/model.ts'],bundle:true,format:'cjs',platform:'node',write:false}).outputFiles[0].text,{module,exports:module.exports,crypto:globalThis.crypto});
const {withoutPortals,keepHidden,pathTo,emptyCanvas,register,addRef,collectionCounts,normalizeCollectionRefs}=module.exports,json=(value:unknown)=>JSON.parse(JSON.stringify(value));
const portal=(id:string,parent:string|null,name=id):PortalItem=>({id,name,code:'P-'+id,parent,link:false});
const nested=[portal('10',null),portal('2',null),portal('3','2'),portal('4','3')];
const node=(id:string,x:number,y:number,extra={})=>({id,type:'text',text:id,x,y,width:100,height:60,...extra});
const board=()=>({nodes:[{id:'g',type:'group',label:'g',x:0,y:0,width:400,height:400},{id:'inner',type:'group',label:'inner',x:20,y:20,width:300,height:300},node('in',50,50),node('out',900,0),node('p',900,200,{canvasPortalRef:{id:'2',role:'entry'}})],edges:[]}) as any;

test('포탈 보기는 중첩 순서와 깊이로 줄을 만든다',()=>{
  assert.deepEqual(portalRows(nested,new Set()).map(r=>[r.id,r.depth]),[['2',1],['3',2],['4',3],['10',1]]);
});
test('전체 접기를 해도 1단계 포탈은 남는다',()=>{
  const targets=foldable(nested);assert.deepEqual(targets,['2','3']);
  assert.deepEqual(portalRows(nested,new Set(targets)).map(r=>r.id),['2','10']);
});
test('부모가 없거나 서로를 부모로 둔 포탈도 1단계에 나와 찾아갈 수 있다',()=>{
  const rows=portalRows([portal('1','missing'),portal('2','3'),portal('3','2')],new Set());
  assert.deepEqual(rows.map(r=>[r.id,r.depth]),[['1',1],['2',1],['3',1]]);
});
test('포탈 검색은 이름과 번호를 함께 본다',()=>{
  assert.deepEqual(findPortals([portal('1',null,'재료 모음'),portal('2',null,'조명')],'재료 p-1').map(p=>p.id),['1']);
});
test('일반 목록에서 포탈은 빠지지만 저장된 등록과 Collection 참조는 남는다',()=>{
  const doc=board(),s=emptyCanvas();s.collections.push({id:'c',name:'c',parent:null,refs:[]});register(s,['p','out']);addRef(s,'c','p');addRef(s,'c','out');
  const listed=withoutPortals(doc);assert.ok(!listed.nodes.some((n:any)=>n.id==='p'));assert.equal(collectionCounts(listed,s).get('c')!.items,1);
  normalizeCollectionRefs(s,doc);assert.deepEqual(json(s.registered),['p','out']);assert.deepEqual(json(s.collections[0].refs.map((r:any)=>r.id)),['p','out']);
  assert.ok(!listFormats.some(([id])=>id==='portal'||id==='linked-portal'));assert.equal(listFormats.length,nodeFormats.length-2);
});
test('순서를 바꿔도 화면에 없는 포탈의 저장된 순서를 잊지 않는다',()=>{
  assert.deepEqual(json(keepHidden(['b','a'],['a','p','b'])),['b','a','p']);assert.deepEqual(json(keepHidden(['a'])),['a']);
});
test('등록한 항목이 보이도록 그룹과 상위 Collection까지 모두 펼친다',()=>{
  const doc=board(),s=emptyCanvas();s.collections.push({id:'top',name:'top',parent:null,refs:[]},{id:'sub',name:'sub',parent:'top',refs:[]});addRef(s,'sub','g');
  assert.deepEqual(json(pathTo(doc,s,['in']).sort()),['g','inner','sub','top']);assert.deepEqual(json(pathTo(doc,s,['out'])),[]);
});
test('서로를 부모로 둔 Collection에서도 펼침 경로 계산이 끝난다',()=>{
  const s=emptyCanvas();s.collections.push({id:'a',name:'a',parent:'b',refs:[{kind:'node',id:'out'}]},{id:'b',name:'b',parent:'a',refs:[]});
  assert.deepEqual(json(pathTo(board(),s,['out']).sort()),['a','b']);
});
