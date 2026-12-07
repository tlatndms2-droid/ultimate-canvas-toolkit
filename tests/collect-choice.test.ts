import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import {collectNeedsChoice} from '../src/collect-choice.ts';

const card=(id:string)=>({id,type:'text',text:id,x:0,y:0,width:100,height:100});
const group=(id:string)=>({id,type:'group',label:id,x:0,y:0,width:300,height:300});

test('the choice appears only when it can change the result',()=>{
  assert.equal(collectNeedsChoice([card('a')]),false,'one card is always individual');
  assert.equal(collectNeedsChoice([group('g')]),false,'an existing group is always a group');
  assert.equal(collectNeedsChoice([group('g'),group('h')]),false,'existing groups only');
  assert.equal(collectNeedsChoice([card('a'),card('b')]),true);
  assert.equal(collectNeedsChoice([group('g'),card('a')]),true,'mixed selection follows the choice');
  assert.equal(collectNeedsChoice([card('a'),{...card('p'),canvasPortalRef:{role:'entry'}}]),true,'portals mixed with cards ask too');
  assert.equal(collectNeedsChoice([card('a'),{...card('x'),canvasPortalRef:{role:'exit'}}]),false,'exit cards are not collected');
});

function loadCollect(){
  const code=ts.transpileModule(readFileSync(resolve('src/snapshot.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  let n=0;const context:any={exports:{},structuredClone,Date,Map,Set,console,require:(id:string)=>{
    if(id==='obsidian')return {TFile:class{},Notice:class{}};
    if(id==='./library')return {uid:()=>`snap-${++n}`};
    if(id==='./item-kind')return {repairPortalPresentation:()=>{}};
    if(id.includes('model.cjs'))return {descendants:(_root:any,id:string)=>[id]};
    if(id.includes('group-serializer'))return {serializeGroup:(nodes:any[],edges:any[])=>({nodes,edges})};
    throw Error(`Unexpected import: ${id}`);
  }};
  vm.runInNewContext(code,context);return context.exports.collectSelection as (root:any,cut:boolean,mode?:string)=>Promise<void>;
}

function fixture(){
  const graph={nodes:[card('a'),card('b'),card('c')],edges:[{id:'e',fromNode:'a',toNode:'b'}]};
  const c:any={readonly:false,selection:new Set(['a','b'].map(id=>({id,getData:()=>card(id)}))),getData:()=>structuredClone(graph)};
  const view:any={canvas:c,file:{path:'x.canvas'}};
  const root:any={canvasView:()=>view,spaceKey:()=>'x.canvas',library:{items:{}},saveLibrary:async()=>{},
    palette:{canvas:{expandGroupNodes:()=>[],
      groupItem:(nodes:any[],edges:any[])=>({type:'group',group:{nodes,edges}}),
      collectIds:async(_d:any,_p:string,ids:string[])=>ids.map(id=>({type:'card',content:id}))}}};
  return root;
}

test('group mode stores the selected cards as one bundle with their links',async()=>{
  const root=fixture();await loadCollect()(root,false,'group');
  const items=Object.values(root.library.items) as any[];
  assert.equal(items.length,1);assert.equal(items[0].type,'group');
  assert.deepEqual(items[0].group.nodes.map((n:any)=>n.id),['a','b']);
  assert.deepEqual(items[0].group.edges.map((e:any)=>e.id),['e']);
});

test('individual mode keeps the old one-item-per-card result',async()=>{
  const root=fixture();await loadCollect()(root,false,'individual');
  assert.equal(Object.keys(root.library.items).length,2);
  const fallback=fixture();await loadCollect()(fallback,false);
  assert.equal(Object.keys(fallback.library.items).length,2,'no mode means the previous behaviour');
});

test('individual mode keeps a portal as one bundle and the other cards separate',async()=>{
  const portal={...card('p'),canvasPortalRef:{role:'entry',id:'P1'}};
  const graph={nodes:[portal,card('a'),card('b')],edges:[{id:'e',fromNode:'p',toNode:'a'}]};
  const c:any={readonly:false,selection:new Set([portal,card('a'),card('b')].map(d=>({id:d.id,getData:()=>d}))),getData:()=>structuredClone(graph)};
  const view:any={canvas:c,file:{path:'x.canvas'}};
  const session:any={root:{canvasPortal:{portals:{P1:{id:'P1',type:'select',name:'포탈1',graph:{nodes:[card('inside')],edges:[]}}}}}};
  const make=()=>({canvasView:()=>view,spaceKey:()=>'x.canvas',library:{items:{}},saveLibrary:async()=>{},metadata:()=>undefined,session:()=>session,
    portal:{discover(){},capture(){}},app:{vault:{getAbstractFileByPath:()=>null}},
    palette:{store:{data:{canvasNodeMetadata:{}}},canvas:{expandGroupNodes:()=>[],groupItem:()=>null,
      collectIds:async(_d:any,_p:string,ids:string[])=>ids.map(id=>({type:'card',content:id}))}}});
  const individual:any=make();await loadCollect()(individual,false,'individual');
  const items=Object.values(individual.library.items) as any[];
  assert.equal(items.length,3);
  const bundle=items.find(i=>i.uctPortal);assert.deepEqual(bundle.uctPortal.transfer.nodes.map((n:any)=>n.id),['p']);
  assert.ok(bundle.uctPortal.transfer.canvasPortalTransfer.portals.P1,'the portal keeps its hidden space');
  assert.deepEqual(items.filter(i=>!i.uctPortal).map(i=>i.content).sort(),['a','b']);
  const grouped:any=make();await loadCollect()(grouped,false,'group');
  const all=Object.values(grouped.library.items) as any[];
  assert.equal(all.length,1);assert.deepEqual(all[0].uctPortal.transfer.nodes.map((n:any)=>n.id),['p','a','b']);
});
