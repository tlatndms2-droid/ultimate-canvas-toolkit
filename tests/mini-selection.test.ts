import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';import {transformSync} from 'esbuild';
const module={exports:{} as any};vm.runInNewContext(transformSync(readFileSync('src/mini.ts','utf8'),{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,require:()=>({}),console});
test('items hidden by a search leave the selection, so they cannot be deleted or moved unseen',()=>{
 const mini=Object.create(module.exports.UctMini.prototype);Object.assign(mini,{selected:['a','b'],focus:'b',anchor:'b'});
 assert.equal(mini.keepVisibleSelection(new Set(['a','c'])),true);assert.deepEqual([...mini.selected],['a']);assert.equal(mini.focus,'a');assert.equal(mini.anchor,null);
 assert.equal(mini.keepVisibleSelection(new Set(['a'])),false);
});
