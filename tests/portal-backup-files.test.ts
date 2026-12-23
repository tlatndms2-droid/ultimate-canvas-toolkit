import {test} from 'node:test';import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
const require=createRequire(path.resolve('tests/portal-backup-files.test.ts'));
const {SafetyStore}=require('../vendor/portal/src/safety.cjs');
const temp=()=>fs.mkdtemp(path.join(os.tmpdir(),'uct-portal-'));
test('safety copy usage counts every copy, and is empty before the first one',async()=>{
 const base=await temp(),store=new SafetyStore(path.join(base,'none'));assert.deepEqual(await store.usage(),{bytes:0,copies:0,canvases:0});
 const used=new SafetyStore(base),text=JSON.stringify({nodes:[{id:'a',type:'text',text:'a'}],edges:[]});
 await used.preserve('a.canvas',text);await used.preserve('b.canvas',text);
 assert.deepEqual(await used.usage(),{bytes:Buffer.byteLength(text)*2,copies:2,canvases:2});
});
