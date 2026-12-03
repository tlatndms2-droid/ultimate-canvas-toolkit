import {test} from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';import vm from 'node:vm';
async function implementation(){
 const code=(await build({stdin:{contents:"export {SnapshotBytes} from './snapshot-bytes';export {ownSnapshot,snapshotText} from './snapshot';export {emptyStore,emptyCanvas,sync} from './model';",resolveDir:process.cwd()+'/vendor/outliner/src',loader:'ts'},bundle:true,platform:'node',format:'cjs',write:false})).outputFiles[0].text;
 const module={exports:{} as any};vm.runInNewContext(code,{module,exports:module.exports,Buffer,crypto:globalThis.crypto});return module.exports;
}
test('sync keeps the snapshot JSON text and save bytes stay identical to JSON.stringify',async()=>{
 const m=await implementation(),store=m.emptyStore(),state=m.emptyCanvas();store.canvases.a=state;
 const doc={nodes:[{id:'n',type:'text',x:1.5,y:-0,width:10,height:20,text:'가나다 "q" \ 😀\n'.repeat(500),websiteContent:'<html>'}],edges:[],extra:{k:[1,null,true]}};
 m.sync(state,doc,1);const text=m.snapshotText(state.snapshot);
 assert.equal(typeof text,'string');assert.equal(JSON.stringify(state.snapshot),text);assert(!text.includes('websiteContent'));
 assert(new m.SnapshotBytes().encode(store).equals(Buffer.from(JSON.stringify(store),'utf8')));
 const before=state.snapshot;assert.equal(m.sync(state,doc,2),false);assert.equal(state.snapshot,before);
});
test('a snapshot without text falls back to serializing',async()=>{const m=await implementation();const snap=m.ownSnapshot({nodes:[],edges:[]});assert.equal(m.snapshotText(snap),undefined);assert(new m.SnapshotBytes().encode({s:snap}).equals(Buffer.from(JSON.stringify({s:snap}))));});
