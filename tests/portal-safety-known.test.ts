import {test} from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {promises as fs} from 'node:fs';import path from 'node:path';import {tmpdir} from 'node:os';
const{protectedWrite,known,SafetyStore,hash,install}=createRequire(path.resolve('tests/portal-safety-known.test.ts'))('../vendor/portal/src/safety.cjs');
const root=(label:string,portal=true)=>({nodes:[{id:'a',type:'text',text:label,x:0,y:0,width:200,height:100}],edges:[],...(portal?{canvasPortal:{version:1,portals:{}}}:{})});
test('known() returns the same text and its summary matches what parsing would report',async()=>{
 const dir=await fs.mkdtemp(path.join(tmpdir(),'uct-known-'));try{
  const full=path.join(dir,'k.canvas'),store=new SafetyStore(path.join(dir,'rec'));
  const r1=root('one'),t1=JSON.stringify(r1,null,'\t');assert.equal(known(t1,r1),t1);
  await fs.writeFile(full,t1);
  // A portal-less replacement is still refused even though the old text was only "known", never parsed.
  const r2=root('two',false),t2=known(JSON.stringify(r2,null,'\t'),r2);
  await assert.rejects(protectedWrite(full,'k.canvas',t1,t2,store),/포탈 데이터가 사라진/);
  assert.equal(await fs.readFile(full,'utf8'),t1);
  // A normal change writes and keeps a byte-identical recovery copy under the real hash.
  const r3=root('three'),t3=known(JSON.stringify(r3,null,'\t'),r3);
  assert.equal(await protectedWrite(full,'k.canvas',t1,t3,store),true);
  assert.equal(await fs.readFile(full,'utf8'),t3);
  assert.equal(await fs.readFile(path.join(dir,'rec',hash('k.canvas'),hash(t3)+'.canvas'),'utf8'),t3);
  // Garbage input is ignored.
  assert.equal(known('x',null),'x');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('hashAsync gives exactly the same digest as hash for large and small text',async()=>{
 const{hash,hashAsync}=createRequire(path.resolve('tests/portal-safety-known.test.ts'))('../vendor/portal/src/safety.cjs');
 const big=JSON.stringify({nodes:Array.from({length:400},(_,i)=>({id:'n'+i,type:'text',text:'한글 메모 '+i+' 🧠',x:i,y:i,width:10,height:10})),edges:[]});
 assert.ok(big.length>4096);const direct=(await import('node:crypto')).createHash('sha256').update(big).digest('hex');assert.equal(await hashAsync(big),direct);assert.equal(hash(big),direct);assert.equal(await hashAsync('짧은'),hash('짧은'));
});
test('decodeKnown returns the cached string for identical bytes and decodes anything else',async()=>{
 const S=createRequire(path.resolve('tests/portal-safety-known.test.ts'))('../vendor/portal/src/safety.cjs');
 const text=JSON.stringify({nodes:[{id:'x',type:'text',text:'캐시 확인 ✓',x:0,y:0,width:1,height:1}],edges:[]})+' '.repeat(5000);
 await S.hashAsync(text); // encodes text into the byte cache
 const same=Buffer.from(text,'utf8');assert.equal(S.decodeKnown(same),text);
 const other=Buffer.from(text.replace('캐시','다름'),'utf8');assert.equal(S.decodeKnown(other),text.replace('캐시','다름'));
 assert.equal(S.decodeKnown('plain'),'plain');
});
test('known() can hand over ready-made bytes, used only when their length fits the text',async()=>{
 const dir=await fs.mkdtemp(path.join(tmpdir(),'uct-known-bytes-')),full=path.join(dir,'k.canvas');
 const adapter:any={fsPromises:fs,getFullPath:()=>full,queue:(a:any)=>a(),write:async()=>{},process:async()=>{},applyWriteOptions:async()=>{},reconcileInternalFile:async()=>{}};
 const safety=install(adapter,path.join(dir,'recovery'),(e:any)=>{throw e});
 try{
  let asked=0;const one=root('한글 one'),text1=JSON.stringify(one,null,'\t');
  await adapter.write('k.canvas',known(text1,one,()=>{asked++;return Buffer.from(text1,'utf8')}));
  assert.equal(asked,1);assert.equal(await fs.readFile(full,'utf8'),text1);
  // Bytes of the wrong length are ignored and the text is encoded normally.
  const two=root('한글 two, longer'),text2=JSON.stringify(two,null,'\t');
  await adapter.write('k.canvas',known(text2,two,()=>Buffer.from('short','utf8')));
  assert.equal(await fs.readFile(full,'utf8'),text2);
 }finally{safety.dispose();await fs.rm(dir,{recursive:true,force:true});}
});
