import test from 'node:test';import assert from 'node:assert/strict';import {createLayout} from '../vendor/mindmap/src/layout.ts';
const card=(id:string,x:number,y:number,type='text')=>({id,type,x,y,width:200,height:100});
const add=(data:any,id:string,direction:any,gap=20)=>createLayout(data,{anchor:'a',id,direction,tab:false,width:200,height:100,gap,connected:false});
const at=(data:any,id:string)=>{const n=data.nodes.find((v:any)=>v.id===id);return [n.x,n.y];};
test('a second card made in the same direction is placed beside the first, not on top of it',()=>{
 let data:any={nodes:[card('a',0,0)],edges:[]};data=add(data,'b','right');data=add(data,'c','right');data=add(data,'d','right');
 assert.deepEqual([at(data,'b'),at(data,'c'),at(data,'d')],[[220,0],[220,120],[220,240]]);
 data=add(data,'u','up');data=add(data,'v','up');assert.deepEqual([at(data,'u'),at(data,'v')],[[0,-120],[0,-240]]);
});
test('a free spot and a surrounding group do not move the new card',()=>{
 const data:any={nodes:[{...card('g',-50,-50,'group'),width:900,height:900},card('a',0,0)],edges:[]};assert.deepEqual(at(add(data,'b','right'),'b'),[220,0]);
 assert.deepEqual(at(add(add(data,'b','right',0),'c','right',0),'c'),[200,100]);
});
