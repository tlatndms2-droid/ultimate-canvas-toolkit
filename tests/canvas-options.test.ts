import test from 'node:test';
import assert from 'node:assert/strict';
import {clampScale,decodeSizes,dragScale,scaleCard,supports} from '../src/card-font-model.ts';
import {DEFAULT_OPTIONS,clampSnap,newCardScale,readOptions} from '../src/canvas-options-model.ts';

test('a typed % is rounded and fitted into 50 to 1000',()=>{
  assert.equal(clampScale('123.6'),124);assert.equal(clampScale('150%'),150);
  assert.equal(clampScale('5'),50);assert.equal(clampScale('99999'),1000);
  assert.equal(clampScale('글자'),null);assert.equal(clampScale(''),null);assert.equal(clampScale(undefined),null);
});
test('the badge moves by one snap for every 12px and stops at the ends',()=>{
  assert.equal(dragScale(100,11,5),100);assert.equal(dragScale(100,12,5),105);assert.equal(dragScale(100,-24,10),80);
  assert.equal(dragScale(100,36,1),103);assert.equal(dragScale(980,24,100),1000);assert.equal(dragScale(60,-1200,5),50);
});
test('sizes above the old 250% limit are kept, and old files read the same',()=>{
  const saved={version:3,sizes:[[['a.canvas','x'],{scale:1000}],[['a.canvas','y'],{scale:75,from:[280,120],to:[210,90]}],[['a.canvas','z'],{scale:1001}]]};
  const sizes=decodeSizes(saved);
  assert.deepEqual([...sizes.values()],[{scale:1000},{scale:75,from:[280,120],to:[210,90]}]);
});
test('the card keeps its shape up to 1000%',()=>{
  assert.deepEqual(scaleCard({state:{scale:100},size:[280,120]},1000).size,[2800,1200]);
});
test('a portal card can be scaled, the card that leaves a portal cannot',()=>{
  const node=(data:any)=>({getData:()=>data});
  assert.equal(supports(node({type:'text',canvasPortalRef:{role:'entry',id:'p'}})),true);
  assert.equal(supports(node({type:'text',canvasPortalRef:{role:'exit',id:'p'}})),false);
});
test('missing or broken options fall back to the defaults',()=>{
  assert.deepEqual(readOptions(null),DEFAULT_OPTIONS);
  assert.deepEqual(readOptions({snap:'x',newCardScale:'y',textTool:0}),DEFAULT_OPTIONS);
  assert.equal(readOptions({snap:500}).snap,100);assert.equal(clampSnap('0'),5);assert.equal(clampSnap(-3),1);
});
test('new cards start at 100% until the switch is on',()=>{
  assert.equal(newCardScale({...DEFAULT_OPTIONS,newCardScale:150}),100);
  assert.equal(newCardScale({...DEFAULT_OPTIONS,newCardScale:150,newCardScaleOn:true}),150);
});
