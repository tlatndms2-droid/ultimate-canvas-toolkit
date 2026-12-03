import {test} from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import path from 'node:path';
const M=createRequire(path.resolve('tests/portal-z-order.test.ts'))('../vendor/portal/src/model.cjs');
// Mimics Obsidian: getData sorts by zIndex (stable); first render gives a -1 card the next counter.
function fakeCanvas(spec:{id:string,group?:boolean,w?:number,h?:number}[]){
  const c:any={zIndexCounter:0,nodes:new Map(),selection:new Set()};
  c.add=(s:{id:string,group?:boolean,w?:number,h?:number})=>{const n:any={id:s.id,width:s.w??100,height:s.h??100,zIndex:-1,initialized:false,canvas:c,
    nodeEl:{classList:{contains:(k:string)=>!!s.group&&k==='canvas-node-group'},style:{} as any},
    renderZIndex(){if(s.group){this.zIndex=Math.round(-this.width*this.height);}this.nodeEl.style.zIndex=String(this.zIndex);},
    render(){if(!this.initialized){this.initialized=true;if(this.zIndex<0){if(s.group)this.renderZIndex();else{this.zIndex=++c.zIndexCounter;this.renderZIndex();}}}}};
    c.nodes.set(s.id,n);return n;};
  for(const s of spec)c.add(s);
  c.order=()=>[...c.nodes.values()].sort((a:any,b:any)=>a.zIndex-b.zIndex).map((n:any)=>n.id);
  return c;
}
const spec=[{id:'g1',group:true,w:1000,h:1000},{id:'a'},{id:'b'},{id:'c'},{id:'d'},{id:'g2',group:true,w:300,h:300}];
test('without settling, drawing some cards moves them to the end (the bug)',()=>{
  const c=fakeCanvas(spec);c.nodes.get('b').render();c.nodes.get('d').render();
  assert.deepEqual(c.order(),['g1','a','c','g2','b','d']);
});
test('settled cards keep load order however and whenever they are drawn',()=>{
  const c=fakeCanvas(spec);M.settleZOrder(c);const first=c.order();
  assert.deepEqual(first,['g1','g2','a','b','c','d']);
  for(const id of ['d','b','g2','a'])c.nodes.get(id).render();
  assert.deepEqual(c.order(),first);
  // A card created afterwards still lands on top.
  c.add({id:'e'}).render();
  assert.deepEqual(c.order(),[...first,'e']);
});
test('settling twice is stable and an explicit order is honoured',()=>{
  const c=fakeCanvas(spec);M.settleZOrder(c);const once=c.order();M.settleZOrder(c);assert.deepEqual(c.order(),once);
  M.settleZOrder(c,['d','c','b','a','g1','g2']);assert.deepEqual(c.order(),['g1','g2','d','c','b','a']);
  M.settleZOrder(null);M.settleZOrder({});
});
