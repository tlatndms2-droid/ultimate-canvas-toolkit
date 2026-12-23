import {test} from 'node:test';import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
const require=createRequire(path.resolve('tests/portal-create-spot.test.ts'));
const M=require('../vendor/portal/src/model.cjs');
const card=(id:string,x:number,y:number,width=120,height=60)=>({id,type:'text',text:id,x,y,width,height});
const make=(nodes:any[])=>{const {root,entryId}=M.createPortal({nodes,edges:[]},['a'],'포탈');return {entry:root.nodes.find((n:any)=>n.id===entryId),others:root.nodes.filter((n:any)=>n.id!==entryId)};};
test('a new portal card and its number do not cover neighbouring cards',()=>{
 const {entry,others}=make([card('a',0,0),card('left',-140,0),card('right',140,0),card('above',0,-80)]);
 assert.equal(others.some((n:any)=>M.overlaps({...entry,y:entry.y-27,height:entry.height+27},n)),false);
});
test('a new portal card stays in the middle of the bundled cards when there is room, even inside a group',()=>{
 const {entry}=make([card('a',0,0),{...card('g',-500,-500,1000,1000),type:'group',label:'g'}]);
 assert.deepEqual([entry.x,entry.y],[-80,-50]);
});
