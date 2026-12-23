import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';import {transformSync} from 'esbuild';
const module={exports:{} as any};vm.runInNewContext(transformSync(readFileSync('vendor/visibility/src/canvas/canvas-adapter.ts','utf8'),{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,require:()=>({TFile:class{},View:class{}})});
test('text for a deleted card is not reported as saved, and an undone deletion is saved on the card that came back',()=>{
 const adapter=new module.exports.CanvasAdapter({}),nodes=new Map<string,any>();const canvas={nodes};
 const make=()=>{let data:any={type:'text',text:'처음'};return {id:'a',canvas,getData:()=>data,setData:(next:any)=>{data=next;}};};
 const opened=make();nodes.set('a',opened);adapter.updateTextNode(opened,'고침');assert.equal(opened.getData().text,'고침');
 nodes.delete('a');assert.equal(adapter.isDeleted(opened),true);assert.throws(()=>adapter.updateTextNode(opened,'잃을 글'),/삭제/);
 const restored=make();nodes.set('a',restored);adapter.updateTextNode(opened,'이어 쓴 글');assert.equal(restored.getData().text,'이어 쓴 글');
});
