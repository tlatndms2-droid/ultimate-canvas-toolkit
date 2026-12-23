import {test} from 'node:test';import assert from 'node:assert/strict';import {promises as fs} from 'node:fs';import path from 'node:path';import os from 'node:os';import {createRequire} from 'node:module';import vm from 'node:vm';import {buildSync} from 'esbuild';
const native=createRequire(path.resolve('tests/outliner-partitioned-storage.test.ts')),module={exports:{} as any};vm.runInNewContext(buildSync({entryPoints:['vendor/outliner/src/partitioned-storage.ts'],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text,{module,exports:module.exports,Buffer,setTimeout,crypto:globalThis.crypto,require:native});const File=module.exports.CanvasSettingsFile;
const store=()=>({version:1,settings:{sort:'custom'},canvases:{'가.canvas':{snapshot:{nodes:[{id:'a',text:'한글😀'}],edges:[]},registered:['a']},'나.canvas':{snapshot:{nodes:[{id:'b',text:'keep'}],edges:[]}},'가.canvas#uct-portal:p':{snapshot:{nodes:[{id:'inside'}],edges:[]}}},identityTransfers:{}});
async function fixture(fn:(dir:string,data:any)=>Promise<void>){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'uct-partitions-')),data=store();await fs.writeFile(path.join(dir,'data.json'),JSON.stringify(data));try{await fn(dir,data);}finally{assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));assert(path.basename(dir).startsWith('uct-partitions-'));await fs.rm(dir,{recursive:true,force:true});}}
const index=async(dir:string)=>JSON.parse(await fs.readFile(path.join(dir,'state-index.json'),'utf8'));
test('migration preserves original bytes, portal keys/order and exact store; unchanged save writes nothing',()=>fixture(async(dir,data)=>{
 const original=await fs.readFile(path.join(dir,'data.json'));let writes=0;const f=new File(dir,{...fs,writeFile:async(...args:any[])=>{writes++;return (fs.writeFile as any)(...args);}});assert.deepEqual(JSON.stringify((await f.load()).data),JSON.stringify(data));await f.save(data);assert((await fs.readFile(path.join(dir,'data.json'))).equals(original));assert.equal(Object.keys((await index(dir)).parts).length,2);assert.equal(JSON.stringify((await new File(dir).load()).data),JSON.stringify(data));const n=writes;await f.save(data);assert.equal(writes,n);
}));
test('editing one Canvas writes only that partition and retains the previous coherent revision',()=>fixture(async(dir,data)=>{
 const f=new File(dir);await f.load();await f.save(data);const before=await index(dir);data.canvases['가.canvas'].snapshot.nodes[0].text='new';await f.save(data);const after=await index(dir);assert.equal(after.parts['나.canvas'].file,before.parts['나.canvas'].file);assert.notEqual(after.parts['가.canvas'].file,before.parts['가.canvas'].file);const backup=JSON.parse(await fs.readFile(path.join(dir,'state-index.backup.json'),'utf8'));assert.deepEqual(backup,before);assert.equal(JSON.stringify((await new File(dir).load()).data),JSON.stringify(data));
}));
test('failed index replacement keeps all previous visible states and retry succeeds',()=>fixture(async(dir,data)=>{
 let fail=false;const f=new File(dir,{...fs,rename:async(from:any,to:any)=>{if(fail&&String(to).endsWith('state-index.json'))throw Error('index failure');return fs.rename(from,to);}});await f.load();await f.save(data);const before=JSON.stringify(data);data.canvases['가.canvas'].registered=[];delete data.canvases['나.canvas'];fail=true;await assert.rejects(f.save(data),/index failure/);assert.equal(JSON.stringify((await new File(dir).load()).data),before);fail=false;await f.save(data);assert.equal(JSON.stringify((await new File(dir).load()).data),JSON.stringify(data));
}));
test('a failed first publication recovers its fully verified migration backup',()=>fixture(async(dir,data)=>{
 const f=new File(dir,{...fs,rename:async(from:any,to:any)=>{if(String(to).endsWith('state-index.json'))throw Error('interrupted');return fs.rename(from,to);}});await f.load();await assert.rejects(f.save(data),/interrupted/);const loaded=await new File(dir).load();assert.equal(loaded.recovered,true);assert.equal(JSON.stringify(loaded.data),JSON.stringify(data));
}));
test('corrupt current revision recovers a prior complete transaction without using stale legacy data',()=>fixture(async(dir,data)=>{
 const f=new File(dir);await f.load();await f.save(data);data.settings.sort='updated';await f.save(data);const old=JSON.stringify(data);data.canvases['가.canvas'].registered=[];await f.save(data);const i=await index(dir);await fs.writeFile(path.join(dir,'canvas-state-v2',i.parts['가.canvas'].file),'broken');const loaded=await new File(dir).load();assert.equal(loaded.recovered,true);assert.equal(JSON.stringify(loaded.data),old);
}));
test('corrupt indexes and unsafe paths fail closed instead of loading stale legacy settings',()=>fixture(async(dir,data)=>{
 const f=new File(dir);await f.load();await f.save(data);const bad=await index(dir);bad.parts['가.canvas'].file='../data.json';for(const file of ['state-index.json','state-index.backup.json'])await fs.writeFile(path.join(dir,file),JSON.stringify(bad));await assert.rejects(new File(dir).load(),/revision reference/);
}));
test('external index and changed partition edits are preserved and rejected',()=>fixture(async(dir,data)=>{
 const f=new File(dir);await f.load();await f.save(data);const raw=await fs.readFile(path.join(dir,'state-index.json'));await fs.writeFile(path.join(dir,'state-index.json'),raw.toString()+' ');await assert.rejects(f.save(data),/changed externally/);await fs.writeFile(path.join(dir,'state-index.json'),raw);const i=await index(dir),file=path.join(dir,'canvas-state-v2',i.parts['가.canvas'].file);await fs.writeFile(file,'external');data.canvases['가.canvas'].registered=[];await assert.rejects(f.save(data),/revision changed externally/);assert.equal(await fs.readFile(file,'utf8'),'external');
}));
test('queued requests freeze mutable contents before asynchronous access',()=>fixture(async(dir,data)=>{
 let release!:()=>void,blocked=false;const waiting=new Promise<void>(r=>release=r),f=new File(dir,{...fs,readFile:async(...args:any[])=>{if(blocked){blocked=false;await waiting;}return (fs.readFile as any)(...args);}});await f.load();await f.save(data);blocked=true;data.settings.sort='first';const first=f.save(data);data.settings.sort='second';const second=f.save(data);data.settings.sort='later';release();await first;await second;assert.equal((await new File(dir).load()).data.settings.sort,'second');
}));
test('legacy changes during migration and fragment write corruption never activate a partial store',()=>fixture(async(dir,data)=>{
 const f=new File(dir);await f.load();await fs.writeFile(path.join(dir,'data.json'),JSON.stringify({...data,settings:{sort:'external'}}));await assert.rejects(f.save(data),/Legacy settings changed/);await assert.rejects(fs.access(path.join(dir,'state-index.json')));
 const broken=new File(dir,{...fs,readFile:async(file:any,...args:any[])=>String(file).includes('canvas-state-v2')?Buffer.from('broken'):(fs.readFile as any)(file,...args)});await broken.load();await assert.rejects(broken.save(data),/write verification/);await assert.rejects(fs.access(path.join(dir,'state-index.json')));
}));
test('v1 export contains current state without overwriting preserved original or active index',()=>fixture(async(dir,data)=>{
 const f=new File(dir);await f.load();await f.save(data);data.settings.sort='new';await f.save(data);await f.exportLegacy('outliner-export.json');assert.equal(JSON.stringify(JSON.parse(await fs.readFile(path.join(dir,'outliner-export.json'),'utf8'))),JSON.stringify(data));assert.equal(JSON.parse(await fs.readFile(path.join(dir,'data.json'),'utf8')).settings.sort,'custom');await assert.rejects(f.exportLegacy('data.json'));await assert.rejects(f.exportLegacy('state-index.json'));await assert.rejects(f.exportLegacy('outliner-export.json'),/already exists/);
}));
test('sweep removes only old unreferenced revisions and temp files, keeping index and backup revisions',()=>fixture(async(dir,data)=>{
 const f=new File(dir);await f.load();await f.save(data);data.settings.sort='second';await f.save(data);
 const revisions=path.join(dir,'canvas-state-v2'),orphan=path.join(revisions,'00000000-0000-0000-0000-000000000000.json'),fresh=path.join(revisions,'11111111-1111-1111-1111-111111111111.json'),temp=path.join(dir,'state-index.json.22222222-2222-2222-2222-222222222222.tmp'),past=new Date(Date.now()-2*3_600_000);
 await fs.writeFile(orphan,'{}');await fs.writeFile(fresh,'{}');await fs.writeFile(temp,'{}');await fs.utimes(orphan,past,past);await fs.utimes(temp,past,past);
 const keep=new Set<string>();for(const name of ['state-index.json','state-index.backup.json'])for(const p of Object.values(JSON.parse(await fs.readFile(path.join(dir,name),'utf8')).parts) as any[])keep.add(p.file);
 for(const file of keep)await fs.utimes(path.join(revisions,file),past,past);
 assert.equal(await f.sweep(),2);await assert.rejects(fs.access(orphan));await assert.rejects(fs.access(temp));await fs.access(fresh);for(const file of keep)await fs.access(path.join(revisions,file));
 assert.equal(JSON.stringify((await new File(dir).load()).data),JSON.stringify(data));
}));
test('short reads right after writing a revision or index are checked again and saved',()=>fixture(async(dir,data)=>{
 const seen=new Map<string,number>(),written=new Set<string>();
 const f=new File(dir,{...fs,writeFile:async(file:any,...args:any[])=>{written.add(String(file));return (fs.writeFile as any)(file,...args);},readFile:async(file:any,...args:any[])=>{const raw=await (fs.readFile as any)(file,...args),key=String(file),n=seen.get(key)??0;seen.set(key,n+1);return written.has(key)&&n<1?raw.subarray(0,-1):raw;}});
 await f.load();await f.save(data);data.settings.sort='changed';data.canvases['가.canvas'].registered=[];await f.save(data);
 assert([...written].some(file=>file.includes('canvas-state-v2')));assert([...written].some(file=>file.endsWith('.tmp')));
 const loaded=await new File(dir).load();assert.equal(loaded.recovered,false);assert.equal(JSON.stringify(loaded.data),JSON.stringify(data));
}));
