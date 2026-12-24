import {test} from 'node:test';import assert from 'node:assert/strict';
import {copySizes,decodeSizes,migrateOriginalSizes,scaleCard} from '../src/card-font-model.ts';

const P='main.canvas';

test('migration drops the portal space from the key',()=>{
  const sizes=migrateOriginalSizes({version:2,sizes:[[[P,null,'a'],{scale:140}],[[P,'portal1','b'],{scale:120,from:[100,50],to:[120,60]}]]},()=>undefined);
  assert.deepEqual([...sizes],[[JSON.stringify([P,'a']),{scale:140}],[JSON.stringify([P,'b']),{scale:120,from:[100,50],to:[120,60]}]]);
});

test('migration keeps the value of the space the card is in now when one card has two values',()=>{
  const raw={sizes:[[[P,null,'a'],{scale:225}],[[P,'portal1','a'],{scale:195}],[[P,'portal1','b'],{scale:140}],[[P,null,'b'],{scale:145}]]};
  const sizes=migrateOriginalSizes(raw,()=>'portal1');
  assert.equal(sizes.get(JSON.stringify([P,'a']))?.scale,195);
  assert.equal(sizes.get(JSON.stringify([P,'b']))?.scale,140);
  const root=migrateOriginalSizes(raw,()=>null);
  assert.equal(root.get(JSON.stringify([P,'a']))?.scale,225);
});

test('migration skips broken entries and plain 100%',()=>{
  const sizes=migrateOriginalSizes({sizes:[[[P,null,'a'],{scale:1001}],[[P,null],{scale:120}],'x',[[P,null,'c'],{scale:100}]]},()=>undefined);
  assert.equal(sizes.size,0);
});

test('saved file reads back by canvas path and card id',()=>{
  const sizes=decodeSizes({version:3,sizes:[[[P,'a'],{scale:150}],[[P,null,'b'],{scale:150}],[[P,'c'],{scale:40}]]});
  assert.deepEqual([...sizes.keys()],[JSON.stringify([P,'a'])]);
});

test('new card ids from a portal copy get the sizes of their source cards',()=>{
  const sizes=new Map([[JSON.stringify([P,'a']),{scale:150}],[JSON.stringify(['other.canvas','b']),{scale:80}]]);
  const copied=copySizes(sizes,'target.canvas',new Map([['a','a2'],['b','b2'],['none','x']]));
  assert.deepEqual(copied,[[JSON.stringify(['target.canvas','a2']),{scale:150}],[JSON.stringify(['target.canvas','b2']),{scale:80}]]);
});

test('scaling a card keeps its native size to restore at 100%',()=>{
  const up=scaleCard({state:{scale:100},size:[200,100],native:[200,100]},120);
  assert.deepEqual(up,{state:{scale:120,from:[200,100],to:[240,120]},size:[240,120]});
  const back=scaleCard(up,100);
  assert.deepEqual(back,{state:{scale:100},size:[200,100]});
});
