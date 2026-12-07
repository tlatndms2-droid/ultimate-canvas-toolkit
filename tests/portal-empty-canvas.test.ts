import {test} from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import path from 'node:path';
const M=createRequire(path.resolve('tests/portal-empty-canvas.test.ts'))('../vendor/portal/src/model.cjs');
test('a new empty Canvas file opens as an empty board instead of failing to parse',()=>{
 assert.deepEqual(M.parseCanvas(''),{nodes:[],edges:[]});assert.deepEqual(M.parseCanvas('  \n'),{nodes:[],edges:[]});
 assert.deepEqual(M.parseCanvas('{"nodes":[{"id":"a"}],"edges":[]}'),{nodes:[{id:'a'}],edges:[]});
 assert.throws(()=>M.parseCanvas('{"nodes":'),SyntaxError);
});
