import {test} from 'node:test';import assert from 'node:assert/strict';import {layoutItems} from '../src/item-groups.ts';
const folder=(id:string,parentId:string|null)=>({id,name:id,parentId}),item=(id:string,folderId:string|null,kind='카드')=>({id,folderId,kind}) as any;
const data={folders:[folder('3d',null),folder('sub','3d'),folder('deep','sub'),folder('empty','3d'),folder('leaf',null)]} as any;
const list=[item('c','deep'),item('a','3d'),item('b','sub','이미지'),item('d','3d','이미지')];
const run=(mode:any,options:any={},items=list)=>{const {tiles,groups}=layoutItems(data,items,{view:'3d',mode,searching:false,everywhere:false,kinds:['이미지','카드','PDF'],kindOf:(i:any)=>i.kind,...options});return {tiles:tiles.map(t=>t.id),groups:groups.map(g=>[g.key,g.items.map(i=>i.id).join('')])};};
test('folder groups hold deeper items, keep list order, show empty folders and put own items last',()=>{
 assert.deepEqual(run('folder'),{tiles:[],groups:[['sub','cb'],['empty',''],['own','ad']]});
 assert.deepEqual(run('folder',{searching:true}).groups,[['sub','cb'],['own','ad']],'a search hides folders without a result');
 assert.deepEqual(run('folder',{searching:true,everywhere:true}).groups,[['','cabd']],'a search of everything is not split by the open folder');
});
test('a view without child folders stays one plain list',()=>{
 for(const view of ['leaf','collect','type:카드'])for(const mode of ['folder','tile'])assert.deepEqual(run(mode,{view}),{tiles:[],groups:[['','cabd']]});
 assert.deepEqual(run('none').groups,[['','cabd']]);
});
test('type groups follow the format list and leave out unused formats',()=>assert.deepEqual(run('type').groups,[['type:이미지','bd'],['type:카드','ca']]));
test('tiles stand for child folders beside own items, and a search shows its results instead',()=>{
 assert.deepEqual(run('tile'),{tiles:['sub','empty'],groups:[['','ad']]});
 assert.deepEqual(run('tile',{searching:true}),{tiles:[],groups:[['','cabd']]});
});
