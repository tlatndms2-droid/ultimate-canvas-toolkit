import {test} from 'node:test';import assert from 'node:assert/strict';
import {groupBox,mergeCards,mergeMetadata,rewireEdges,splitParts,splitPosition,autoResizeHeight} from '../src/canvas-tools.ts';

const n=(id:string,x:number,y:number,width=100,height=50)=>({id,type:'text',text:id,x,y,width,height});

test('group box surrounds the selection with padding on every side',()=>{
  assert.deepEqual(groupBox([n('a',0,0),n('b',200,100)],20),{x:-20,y:-20,width:340,height:190});
});

test('merge keeps only text cards, orders by column like Loom, sums heights',()=>{
  const r=mergeCards([n('b',0,200),{...n('img',50,50),type:'file',file:'a.png'},n('a',5,0),n('c',300,0)])!;
  assert.deepEqual(r.sources.map(s=>s.id),['a','b','c']);
  assert.equal(r.card.text,'a\n\nb\n\nc');
  assert.deepEqual([r.card.x,r.card.y,r.card.width,r.card.height],[5,0,100,150]);
  assert.equal(mergeCards([{...n('img',0,0),type:'file',file:'a.png'}]),null);
});

test('split by delimiter, blank lines and heading level',()=>{
  assert.deepEqual(splitParts('one\n---\ntwo\n---\n\nthree',{kind:'delimiter',delimiter:'---'}),['one','two','three']);
  assert.deepEqual(splitParts('one\n\n\ntwo\n  \nthree',{kind:'blank'}),['one','two','three']);
  assert.deepEqual(splitParts('intro\n# A\na\n## sub\n# B\nb',{kind:'heading',level:1}),['intro','# A\na\n## sub','# B\nb']);
  assert.deepEqual(splitPosition({x:0,y:0,width:100,height:50},6),{x:120,y:70});
});

test('auto resize height adds 4, keeps the minimum and rounds up to the 20px grid like Advanced Canvas',()=>{
  assert.equal(autoResizeHeight(100,60),120);
  assert.equal(autoResizeHeight(116,60),120);
  assert.equal(autoResizeHeight(117,60),140);
  assert.equal(autoResizeHeight(10,60),60);
});

test('signs inside a fenced code block never cut a card',()=>{
  const code='```sh\n# 설치\n\n---\nnpm i\n```';
  assert.deepEqual(splitParts('# A\n'+code+'\n# B',{kind:'heading',level:1}),['# A\n'+code,'# B']);
  assert.deepEqual(splitParts(code+'\n---\n끝',{kind:'delimiter',delimiter:'---'}),[code,'끝']);
  assert.deepEqual(splitParts(code+'\n\n끝',{kind:'blank'}),[code,'끝']);
});

test('merging keeps outside lines, labels and captions',()=>{
  const edges=[{id:'1',fromNode:'x',toNode:'a',toSide:'left'},{id:'2',fromNode:'a',toNode:'b'},{id:'3',fromNode:'b',toNode:'y'},{id:'4',fromNode:'x',toNode:'y'}];
  assert.deepEqual(rewireEdges(edges,new Set(['a','b']),'m'),[{id:'1',fromNode:'x',toNode:'m',toSide:'left'},{id:'3',fromNode:'m',toNode:'y'}]);
  assert.deepEqual(mergeMetadata([{label:'중요',labelColor:'#f00',caption:'하나'},undefined,{label:'중요',caption:'둘'},{label:'여행'}]),{label:'중요 · 여행',labelColor:'#f00',caption:'하나\n둘'});
  assert.equal(mergeMetadata([undefined,{label:'',caption:''}]),null);
});
