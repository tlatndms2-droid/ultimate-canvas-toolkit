import {test} from 'node:test';import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
const require=createRequire(path.resolve('tests/portal-backup-files.test.ts'));
const {SafetyStore}=require('../vendor/portal/src/safety.cjs');
const {Store,record}=require('../vendor/portal/src/backup.cjs'),M=require('../vendor/portal/src/model.cjs');
const temp=()=>fs.mkdtemp(path.join(os.tmpdir(),'uct-portal-'));
test('safety copy usage counts every copy, and is empty before the first one',async()=>{
 const base=await temp(),store=new SafetyStore(path.join(base,'none'));assert.deepEqual(await store.usage(),{bytes:0,copies:0,canvases:0});
 const used=new SafetyStore(base),text=JSON.stringify({nodes:[{id:'a',type:'text',text:'a'}],edges:[]});
 await used.preserve('a.canvas',text);await used.preserve('b.canvas',text);
 assert.deepEqual(await used.usage(),{bytes:Buffer.byteLength(text)*2,copies:2,canvases:2});
});
test('a stray file in the backup folder neither blocks renames nor disappears when the backup is replaced',async()=>{
 const base=await temp(),store=new Store(base,'Backups'),root=M.createPortal({nodes:[{id:'a',type:'file',file:'old.md',x:0,y:0,width:100,height:100}],edges:[]},['a'],'포탈').root;
 await store.write([record('a.canvas',root)]);const latest=path.join(base,'Backups','latest');await fs.writeFile(path.join(latest,'메모.md'),'내 글');
 await store.retarget('unrelated.md','other.md');
 await store.retarget('old.md','new.md');
 assert.equal(await fs.readFile(path.join(latest,'메모.md'),'utf8'),'내 글');
 const portal:any=Object.values((await store.read()).records[0].portals)[0];assert.equal(portal.graph.nodes.find((n:any)=>n.id==='a').file,'new.md');
 assert.deepEqual((await fs.readdir(path.join(base,'Backups'))),['latest']);
});
