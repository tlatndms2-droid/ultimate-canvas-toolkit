import {test} from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {promises as fs} from 'node:fs';import path from 'node:path';import {tmpdir} from 'node:os';
const{SafetyStore,protectedWrite,hash,install}=createRequire(path.resolve('tests/portal-safety-cost.test.ts'))('../vendor/portal/src/safety.cjs');
const graph=(text:string)=>JSON.stringify({nodes:[{id:'a',type:'text',text,x:0,y:0,width:200,height:100}],edges:[],canvasPortal:{version:1,portals:{}}});
async function fixture(run:(f:any)=>Promise<void>){const dir=await fs.mkdtemp(path.join(tmpdir(),'uct-portal-safety-')),full=path.join(dir,'fixture.canvas'),before=graph('original'),store=new SafetyStore(path.join(dir,'recovery'));await fs.writeFile(full,before);await store.preserve('fixture.canvas',before);
 try{await run({dir,full,before,store});}finally{if(path.dirname(dir)!==path.resolve(tmpdir())||!path.basename(dir).startsWith('uct-portal-safety-'))throw Error('Unsafe test cleanup');await fs.rm(dir,{recursive:true,force:true});}}
test('an unchanged protected Canvas keeps its mtime and bytes while retaining a verified recovery copy',()=>fixture(async({full,before,store,dir})=>{
 const mtime=(await fs.stat(full)).mtimeMs;assert.equal(await protectedWrite(full,'fixture.canvas',before,before,store),true);assert.equal(await fs.readFile(full,'utf8'),before);assert.equal((await fs.stat(full)).mtimeMs,mtime);assert.equal(await fs.readFile(path.join(dir,'recovery',hash('fixture.canvas'),hash(before)+'.canvas'),'utf8'),before);
}));
test('unchanged-write optimization still refuses a concurrent external edit without overwriting it',()=>fixture(async({full,before,store})=>{
 const external=graph('external'),preserve=store.preserve.bind(store);store.preserve=async(...args:any[])=>{await preserve(...args);await fs.writeFile(full,external);};await assert.rejects(protectedWrite(full,'fixture.canvas',before,before,store),/동시에 변경/);assert.equal(await fs.readFile(full,'utf8'),external);
}));
test('a damaged recovery copy blocks an unchanged protected write and leaves the Canvas intact',()=>fixture(async({full,before,store,dir})=>{
 await fs.writeFile(path.join(dir,'recovery',hash('fixture.canvas'),hash(before)+'.canvas'),'damaged');await assert.rejects(protectedWrite(full,'fixture.canvas',before,before,store),/복구 사본 검증 실패/);assert.equal(await fs.readFile(full,'utf8'),before);
}));
test('changed protected writes remain atomic and reject removal of the portal registry',()=>fixture(async({full,before,store})=>{
 const next=graph('changed');assert.equal(await protectedWrite(full,'fixture.canvas',before,next,store),true);assert.equal(await fs.readFile(full,'utf8'),next);await assert.rejects(protectedWrite(full,'fixture.canvas',next,JSON.stringify({nodes:[],edges:[]}),store),/포탈 데이터가 사라진/);assert.equal(await fs.readFile(full,'utf8'),next);
}));
const mkAdapter=(full:string,io:any=fs):any=>({fsPromises:io,getFullPath:()=>full,queue:(action:any)=>action(),write:async()=>{throw Error('unprotected fallback');},process:async()=>{throw Error('unprotected fallback');},applyWriteOptions:async()=>{},reconcileInternalFile:async()=>{}});
const withPortal=(text:string)=>JSON.stringify({nodes:[{id:'a',type:'text',text,x:0,y:0,width:200,height:100}],edges:[],canvasPortal:{version:1,portals:{p1:{id:'p1',parentId:null,graph:{nodes:[{id:'x',type:'text',text:'in',x:0,y:0,width:10,height:10}],edges:[]}}}}});
test('adapter copies on the first save, on a registry change and after the interval, and not in between',()=>fixture(async({dir,full,before})=>{
 let clock=1000,fullReads=0;const io={...fs,readFile:async(target:any,...rest:any[])=>{if(target===full)fullReads++;return (fs.readFile as any)(target,...rest)}};
 const errors:any[]=[],adapter=mkAdapter(full,io),safety=install(adapter,path.join(dir,'adapter-recovery'),(e:any)=>errors.push(e),{copyIntervalMs:300000,now:()=>clock});
 const original=safety.store.preserve.bind(safety.store),calls:string[]=[];safety.store.preserve=async(file:string,text:string)=>{calls.push(text);return original(file,text);};
 const copy=(text:string)=>fs.readFile(path.join(dir,'adapter-recovery',hash('fixture.canvas'),hash(text)+'.canvas'),'utf8');
 try{
  // First save of the session: the incoming revision is copied and verified.
  await adapter.write('fixture.canvas',before);assert.deepEqual(calls,[before]);assert.equal(await copy(before),before);calls.length=0;fullReads=0;
  // Same text again, and an ordinary edit, inside the interval: replaced atomically, no copy, no full read.
  await adapter.write('fixture.canvas',before);assert.deepEqual(calls,[]);
  const next=graph('new revision');await adapter.write('fixture.canvas',next);assert.deepEqual(calls,[]);assert.equal(await fs.readFile(full,'utf8'),next);assert.equal(fullReads,0);
  const processed=graph('process revision');assert.equal(await adapter.process('fixture.canvas',(text:string)=>{assert.equal(text,next);return processed;}),processed);assert.deepEqual(calls,[]);assert.equal(await fs.readFile(full,'utf8'),processed);
  // After the interval both the previous and the incoming revision get copies.
  clock+=300000;const later=graph('after the interval');await adapter.write('fixture.canvas',later);assert.deepEqual(calls,[later,processed]);assert.equal(await copy(later),later);assert.equal(await copy(processed),processed);calls.length=0;
  // A portal registry change is copied at once, with the state just before it.
  const structural=withPortal('after the interval');await adapter.write('fixture.canvas',structural);assert.deepEqual(calls,[structural,later]);assert.equal(await copy(structural),structural);calls.length=0;
  await adapter.write('fixture.canvas',withPortal('same registry'));assert.deepEqual(calls,[]);assert.deepEqual(errors,[]);
 }finally{safety.dispose();}
}));
test('a recovery copy damaged between writes blocks the next due copy and leaves the Canvas intact',()=>fixture(async({dir,full,before})=>{
 let clock=1000;const adapter=mkAdapter(full),base=path.join(dir,'adapter-recovery'),safety=install(adapter,base,()=>{},{copyIntervalMs:300000,now:()=>clock});
 try{await adapter.write('fixture.canvas',before);await fs.writeFile(path.join(base,hash('fixture.canvas'),hash(before)+'.canvas'),'damaged');clock+=300000;
  await assert.rejects(adapter.write('fixture.canvas',before),/복구 사본 검증 실패/);assert.equal(await fs.readFile(full,'utf8'),before);}finally{safety.dispose();}
}));
test('a change made outside the session is noticed by size or time and copied before it is replaced',()=>fixture(async({dir,full,before})=>{
 let clock=1000;const adapter=mkAdapter(full),base=path.join(dir,'adapter-recovery'),safety=install(adapter,base,()=>{},{copyIntervalMs:300000,now:()=>clock});
 const original=safety.store.preserve.bind(safety.store),calls:string[]=[];safety.store.preserve=async(file:string,text:string)=>{calls.push(text);return original(file,text);};
 try{await adapter.write('fixture.canvas',before);calls.length=0;const external=graph('edited by another program'),next=graph('next from this session');await fs.writeFile(full,external);
  await adapter.write('fixture.canvas',next);assert.deepEqual(calls,[next,external]);assert.equal(await fs.readFile(path.join(base,hash('fixture.canvas'),hash(external)+'.canvas'),'utf8'),external);assert.equal(await fs.readFile(full,'utf8'),next);}finally{safety.dispose();}
}));
test('a change that lands during a save without a copy is still refused',()=>fixture(async({dir,full,before})=>{
 const external=graph('written during the save, by another program');let armed=false;
 const io={...fs,open:async(target:any,...rest:any[])=>{if(armed&&String(target).includes('.cp-save-'))await fs.writeFile(full,external);return (fs.open as any)(target,...rest)}};
 const adapter=mkAdapter(full,io),safety=install(adapter,path.join(dir,'adapter-recovery'),()=>{},{copyIntervalMs:300000,now:()=>1000});
 try{await adapter.write('fixture.canvas',before);armed=true;await assert.rejects(adapter.write('fixture.canvas',graph('lost race')),/동시에 변경/);assert.equal(await fs.readFile(full,'utf8'),external);assert.equal((await fs.readdir(dir)).some(n=>n.includes('.cp-save-')),false);
  // The session no longer trusts its receipt: the next save reads the file and copies what it finds.
  armed=false;const retry=graph('retry');await adapter.write('fixture.canvas',retry);assert.equal(await fs.readFile(full,'utf8'),retry);assert.equal(await fs.readFile(path.join(dir,'adapter-recovery',hash('fixture.canvas'),hash(external)+'.canvas'),'utf8'),external);}finally{safety.dispose();}
}));
test('a save that drops the portal registry is refused and the state before it is copied',()=>fixture(async({dir,full})=>{
 let clock=1000;const adapter=mkAdapter(full),base=path.join(dir,'adapter-recovery'),safety=install(adapter,base,()=>{},{copyIntervalMs:300000,now:()=>clock});
 try{const first=withPortal('one'),second=withPortal('two');await adapter.write('fixture.canvas',first);await adapter.write('fixture.canvas',second);
  await assert.rejects(adapter.write('fixture.canvas',JSON.stringify({nodes:[],edges:[]})),/포탈 데이터가 사라진/);assert.equal(await fs.readFile(full,'utf8'),second);assert.equal(await fs.readFile(path.join(base,hash('fixture.canvas'),hash(second)+'.canvas'),'utf8'),second);}finally{safety.dispose();}
}));
test('recovery and sibling preparation overlap but replacement waits for verified recovery',()=>fixture(async({full,before,store})=>{
 let release!:()=>void,entered!:()=>void;const gate=new Promise<void>(r=>release=r),opened=new Promise<void>(r=>entered=r);let renamed=false;
 const io={...fs,open:async(...args:any[])=>{entered();return (fs.open as any)(...args)},rename:async(...args:any[])=>{renamed=true;return (fs.rename as any)(...args)}};
 const guarded={preserve:async(file:string,text:string)=>{await gate;await store.preserve(file,text)}};
 const task=protectedWrite(full,'fixture.canvas',before,graph('overlapped'),guarded,io);
 await opened;assert.equal(renamed,false);assert.equal(await fs.readFile(full,'utf8'),before);release();await task;assert.equal(renamed,true);
}));
test('failed recovery waits for sibling closure then removes it without replacing the original',()=>fixture(async({dir,full,before})=>{
 let release!:()=>void,entered!:()=>void;const gate=new Promise<void>(r=>release=r),opened=new Promise<void>(r=>entered=r);let closed=false;
 const io={...fs,open:async(...args:any[])=>{const h=await (fs.open as any)(...args);entered();return {writeFile:async(...a:any[])=>{await gate;return h.writeFile(...a)},sync:()=>h.sync(),close:async()=>{await h.close();closed=true}}}};
 const task=protectedWrite(full,'fixture.canvas',before,graph('failure'),{preserve:async()=>{throw Error('recovery failed')}},io);
 let finished=false;const checked=assert.rejects(task,/recovery failed/).then(()=>finished=true);await opened;await new Promise(r=>setTimeout(r,10));assert.equal(finished,false);release();await checked;assert.equal(closed,true);assert.equal(await fs.readFile(full,'utf8'),before);assert.equal((await fs.readdir(dir)).some(n=>n.includes('.cp-save-')),false);
}));
test('adapter keeps a verified incoming revision when destination reading fails',()=>fixture(async({dir,full,before})=>{
 const base=path.join(dir,'read-failure-recovery'),next=graph('recoverable incoming');
 const adapter:any={fsPromises:{...fs,readFile:async()=>{throw Object.assign(Error('read denied'),{code:'EACCES'})}},getFullPath:()=>full,queue:(fn:any)=>fn(),write:async()=>{},process:async()=>{},applyWriteOptions:async()=>{},reconcileInternalFile:async()=>{}};
 const safety=install(adapter,base,()=>{});try{await assert.rejects(adapter.write('fixture.canvas',next),/read denied/);assert.equal(await fs.readFile(path.join(base,hash('fixture.canvas'),hash(next)+'.canvas'),'utf8'),next);assert.equal(await fs.readFile(full,'utf8'),before);assert.equal(safety.store.pending.size,0);}finally{safety.dispose();}
}));
test('adapter propagates incoming recovery failure before destination replacement',()=>fixture(async({dir,full,before})=>{
 const next=graph('broken incoming'),base=path.join(dir,'incoming-failure-recovery'),adapter:any={fsPromises:fs,getFullPath:()=>full,queue:(fn:any)=>fn(),write:async()=>{},process:async()=>{},applyWriteOptions:async()=>{},reconcileInternalFile:async()=>{}};
 const safety=install(adapter,base,()=>{});await safety.store.preserve('fixture.canvas',next);await fs.writeFile(path.join(base,hash('fixture.canvas'),hash(next)+'.canvas'),'damaged');try{await assert.rejects(adapter.write('fixture.canvas',next),/복구 사본 검증 실패/);assert.equal(await fs.readFile(full,'utf8'),before);assert.equal((await fs.readdir(dir)).some(n=>n.includes('.cp-save-')),false);}finally{safety.dispose();}
}));

test('re-enabling while the previous save is still queued wraps the real write once, so the shared queue cannot deadlock',()=>fixture(async({dir,full,before})=>{
 let chain=Promise.resolve();const realWrite=async()=>{throw Error('unprotected fallback');};
 const adapter={...mkAdapter(full),write:realWrite,queue:(action:any)=>{const run=chain.then(action);chain=run.catch(()=>{});return run;}};
 const first=install(adapter,path.join(dir,'r1'),()=>{}),second=install(adapter,path.join(dir,'r2'),()=>{});
 try{
  const next=graph('after re-enable');
  const done=await Promise.race([adapter.write('fixture.canvas',next).then(()=>'written'),new Promise(r=>setTimeout(()=>r('stuck'),3000))]);
  assert.equal(done,'written');assert.equal(await fs.readFile(full,'utf8'),next);
 }finally{first.dispose();second.dispose();}
 assert.equal(adapter.write,realWrite);
}));