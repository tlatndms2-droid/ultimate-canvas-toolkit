import {test} from 'node:test';import assert from 'node:assert/strict';
import {groupBox,encapsulate} from '../src/canvas-tools.ts';

const n=(id:string,x:number,y:number,width=100,height=50)=>({id,type:'text',text:id,x,y,width,height});

test('group box surrounds the selection with padding on every side',()=>{
  assert.deepEqual(groupBox([n('a',0,0),n('b',200,100)],20),{x:-20,y:-20,width:340,height:190});
});

test('encapsulate moves selected cards to the origin and drops edges that cross the selection',()=>{
  const nodes=[n('a',100,200),n('b',300,250),n('c',900,900)];
  const edges=[{id:'ab',fromNode:'a',toNode:'b'},{id:'bc',fromNode:'b',toNode:'c'}];
  const r=encapsulate(nodes,edges,new Set(['a','b']));
  assert.deepEqual(r.inner.nodes.map(x=>[x.id,x.x,x.y]),[['a',0,0],['b',200,50]]);
  assert.deepEqual(r.inner.edges.map(e=>e.id),['ab']);
  assert.deepEqual(r.dropped,['bc']);
  assert.deepEqual(r.box,{x:100,y:200,width:300,height:100});
});

import {mergeCards,splitParts,splitPosition} from '../src/canvas-tools.ts';

test('merge keeps only text cards, orders by column like Loom, sums heights',()=>{
  const r=mergeCards([n('b',0,200),{...n('img',50,50),type:'file',file:'a.png'},n('a',5,0),n('c',300,0)])!;
  assert.deepEqual(r.sources.map(s=>s.id),['a','b','c']);
  assert.equal(r.card.text,'a\n\nb\n\nc');
  assert.deepEqual([r.card.x,r.card.y,r.card.width,r.card.height],[5,0,100,150]);
  assert.equal(mergeCards([n('a',0,0)]),null);
});

test('split by delimiter, blank lines and heading level',()=>{
  assert.deepEqual(splitParts('one\n---\ntwo\n---\n\nthree',{kind:'delimiter',delimiter:'---'}),['one','two','three']);
  assert.deepEqual(splitParts('one\n\n\ntwo\n  \nthree',{kind:'blank'}),['one','two','three']);
  assert.deepEqual(splitParts('intro\n# A\na\n## sub\n# B\nb',{kind:'heading',level:1}),['intro','# A\na\n## sub','# B\nb']);
  assert.deepEqual(splitPosition({x:0,y:0,width:100,height:50},6),{x:120,y:70});
});
