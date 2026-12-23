// Keep recovery copies outside the mounted/synced Vault. Never truncate a
// protected destination: fully write and verify a sibling before replacing it.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {guardedWrite}=require('./addition-save.cjs');
const sha=text=>crypto.createHash('sha256').update(text).digest('hex');
// One save passes the same Canvas text through several checks, and the next save's
// "before" is this save's text. Remember a summary of the last few texts so a large
// Canvas is parsed and hashed once instead of 4-6 times. Only the summary is kept.
const recent=[];
// Which portals exist and where each one sits. A save that changes this is a structural
// change (create, delete, unportal, clone, move), and always gets fresh recovery copies.
const registryKey=d=>Object.values(d?.canvasPortal?.portals||{}).map(p=>p.id+'>'+(p.parentId||'')).sort().join('|');
function summary(text){
  if(typeof text!=='string')return {valid:false,portal:false,content:false,hash:null,registry:''};
  // Obsidian hands the adapter an equal but separate copy of the text, so each lookup compared all
  // 76MB again. After one full match keep the caller's copy, and later lookups match by identity.
  for(let i=0;i<recent.length;i++)if(recent[i].text===text){const hit=recent[i];hit.text=text;if(i){recent.splice(i,1);recent.unshift(hit)}return hit.info}
  let info;try{const d=JSON.parse(text),valid=Array.isArray(d.nodes)&&Array.isArray(d.edges);info={valid,portal:valid&&!!d.canvasPortal,content:valid&&(d.nodes.length>0||Object.values(d.canvasPortal?.portals||{}).some(p=>p.graph?.nodes?.length)),hash:null,registry:valid?registryKey(d):''}}catch{info={valid:false,portal:false,content:false,hash:null,registry:''}}
  recent.unshift({text,info});if(recent.length>4)recent.length=4;return info;
}
// The portal module serializes its own root object. It already knows what parsing that
// text would report, so it records the summary here instead of having it re-parsed.
// `lazyBytes` (optional) returns the UTF-8 bytes of exactly this text, built from pieces the
// caller already encoded; bytes() uses it instead of encoding the whole text again.
function known(text,root,lazyBytes){
  if(typeof text!=='string'||!root||typeof root!=='object')return text;
  for(const entry of recent)if(entry.text===text){if(lazyBytes)entry.lazyBytes=lazyBytes;return text}
  const valid=Array.isArray(root.nodes)&&Array.isArray(root.edges);
  recent.unshift({text,info:{valid,portal:valid&&!!root.canvasPortal,content:valid&&(root.nodes.length>0||Object.values(root.canvasPortal?.portals||{}).some(p=>p.graph?.nodes?.length)),hash:null,registry:valid?registryKey(root):''},lazyBytes:lazyBytes||null});
  if(recent.length>4)recent.length=4;return text;
}
// Put a summary this session already computed back in front, so an old text is not parsed again.
function remember(text,info){for(const entry of recent)if(entry.text===text)return;recent.unshift({text,info});if(recent.length>4)recent.length=4;}
const hash=text=>{if(typeof text!=='string'||text.length<4096)return sha(text);const info=summary(text);return info.hash??(info.hash=sha(text));};
// Same digest as hash(), but a large Canvas is hashed off the main thread (WebCrypto runs in the
// thread pool), so a save no longer freezes the window for the length of a 72MB sha256.
const hashAsync=async text=>{if(typeof text!=='string'||text.length<4096)return sha(text);const info=summary(text);if(info.hash)return info.hash;const digest=await crypto.webcrypto.subtle.digest('SHA-256',bytes(text));return info.hash=Buffer.from(digest).toString('hex');};
function parse(text){const info=summary(text);return info.valid?info:null}
// Verification compares raw bytes. Decoding a large Canvas back to a string blocked the
// window for hundreds of milliseconds per read; the bytes prove the same thing.
const encoded=[];
function bytes(text){
  for(const entry of encoded)if(entry.text===text){entry.text=text;return entry.buffer;}
  let ready=null;for(const entry of recent)if(entry.text===text&&entry.lazyBytes){entry.text=text;try{ready=entry.lazyBytes()}catch{ready=null}entry.lazyBytes=null;break}
  // Ready-made bytes are used only when their length is what encoding this text would give.
  const buffer=Buffer.isBuffer(ready)&&ready.length===Buffer.byteLength(text,'utf8')?ready:Buffer.from(text,'utf8');encoded.unshift({text,buffer});if(encoded.length>2)encoded.length=2;
  clearTimeout(bytes.timer);bytes.timer=setTimeout(()=>{encoded.length=0},120000);bytes.timer.unref?.();return buffer;
}
// The file on disk is usually exactly the text this session last wrote. Compare the raw bytes
// with that cached encoding and reuse the string instead of decoding 72MB on the main thread.
const decodeKnown=buffer=>{if(!Buffer.isBuffer(buffer))return buffer;for(const entry of encoded)if(entry.buffer.length===buffer.length&&entry.buffer.equals(buffer))return entry.text;return buffer.toString('utf8');};
const sameBytes=(buffer,text)=>Buffer.isBuffer(buffer)?buffer.equals(bytes(text)):buffer===text;
function portal(d){return !!d?.portal}
class SafetyStore {
  constructor(base,io=fs){this.base=base;this.io=io;this.pending=new Map();this.tracked=new Set();}
  // Every copy of every Canvas, for the settings page.
  async usage(){
    let bytes=0,copies=0,canvases=0;let folders;
    try{folders=await this.io.readdir(this.base)}catch(e){if(e.code!=='ENOENT')throw e;return {bytes,copies,canvases}}
    for(const folder of folders){const dir=path.join(this.base,folder);let names;try{names=(await this.io.readdir(dir)).filter(n=>n.endsWith('.canvas'))}catch(e){if(e.code!=='ENOTDIR')throw e;continue}
      if(names.length)canvases++;for(const name of names){bytes+=(await this.io.stat(path.join(dir,name))).size;copies++}}
    return {bytes,copies,canvases};
  }
  preserve(file,text){
    const parsed=parse(text);if(portal(parsed))this.tracked.add(file);
    const task=(this.pending.get(file)||Promise.resolve()).catch(()=>{}).then(()=>this.preserveNow(file,text,parsed));
    this.pending.set(file,task);task.finally(()=>{if(this.pending.get(file)===task)this.pending.delete(file)}).catch(()=>{});return task;
  }
  async preserveNow(file,text,d=parse(text)){
    if(!d||!d.content)return;
    const dir=path.join(this.base,sha(file)),name=(await hashAsync(text))+'.canvas',dest=path.join(dir,name);
    let existing,verified=false;
    try{existing=await this.io.readFile(dest)}catch(e){
      if(e.code!=='ENOENT')throw e;
      const tmp=dest+'.'+crypto.randomUUID()+'.tmp';let moved=false;
      try{let h;try{h=await this.io.open(tmp,'wx')}catch(error){if(error.code!=='ENOENT')throw error;await this.io.mkdir(dir,{recursive:true});h=await this.io.open(tmp,'wx')}try{await h.writeFile(bytes(text));await h.sync()}finally{await h.close()}
        if(!sameBytes(await this.io.readFile(tmp),text))throw Error('복구 사본 검증 실패');await this.io.rename(tmp,dest);moved=true;verified=true;
      }finally{if(!moved)await this.io.unlink(tmp).catch(()=>{})}
    }
    // A freshly renamed copy was verified byte for byte above; re-read only reused copies.
    if(!verified&&!sameBytes(existing,text))throw Error('복구 사본 검증 실패');
    // Refresh a reused revision so it remains among the most recent 20.
    const now=new Date(),maintenance=await Promise.allSettled([
      this.io.writeFile(path.join(dir,'source.json'),JSON.stringify({file}), 'utf8'),
      this.io.utimes(dest,now,now),this.io.readdir(dir)
    ]);
    for(const result of maintenance)if(result.status==='rejected')throw result.reason;
    const files=await Promise.all(maintenance[2].value.filter(n=>n.endsWith('.canvas')).map(async n=>({n,mtime:(await this.io.stat(path.join(dir,n))).mtimeMs})));
    files.sort((a,b)=>b.mtime-a.mtime);for(const f of files.slice(20))if(f.n!==name)await this.io.unlink(path.join(dir,f.n));
  }
}
// `unchanged` (optional) answers "is the destination still what this session last wrote?" from
// its size and modification time. Without it the destination is read in full and compared.
async function protectedWrite(full,file,before,text,store,io=fs,unchanged){
  const concurrent=()=>Error('Canvas가 동시에 변경되어 저장을 중단했습니다. 로컬 복구 사본은 보존했습니다.');
  const old=parse(before),next=parse(text);
  if(!portal(old)&&!portal(next))return false;
  if(!next||!portal(next)){await store.preserve(file,before);throw Error('포탈 데이터가 사라진 저장을 차단했습니다. UCT 설정 → 포탈 → 안전 사본에서 이전 상태를 확인하세요.');}
  if(before===text){
    await store.preserve(file,before);
    // The verified recovery copy already holds these exact bytes. Avoid a
    // redundant replacement/mtime change, but retain the concurrency check.
    if(unchanged?!await unchanged():!sameBytes(await io.readFile(full),before))throw concurrent();
    return true;
  }
  const tmp=full+'.cp-save-'+crypto.randomUUID()+'.tmp';let moved=false;
  try{
    // Prepare the separate local recovery copies and the Vault sibling together.
    // Neither task touches the destination. Wait for BOTH even on failure so
    // cleanup never races a still-open temporary file.
    const results=await Promise.allSettled([
      (async()=>{await store.preserve(file,before);await store.preserve(file,text)})(),
      (async()=>{const h=await io.open(tmp,'wx');try{await h.writeFile(bytes(text));await h.sync()}finally{await h.close()}
        if(!sameBytes(await io.readFile(tmp),text))throw Error('Canvas 임시 저장 검증 실패');})()
    ]);
    for(const result of results)if(result.status==='rejected')throw result.reason;
    if(unchanged){if(!await unchanged())throw concurrent();}
    else{
      let current;try{current=await io.readFile(full)}catch(e){if(e.code!=='ENOENT'||before!==null)throw e;current=null}
      if(current===null?before!==null:before===null||!sameBytes(current,before))throw concurrent();
    }
    await io.rename(tmp,full);moved=true;return true;
  }finally{if(!moved)await io.unlink(tmp).catch(()=>{})}
}
// Recovery-copy policy. The atomic replace and the "portal data must not disappear" check run on
// every save. A full recovery copy (a second full write of the Canvas) is made when:
//   - this session has not saved the file yet, or the file on disk is not what this session wrote;
//   - the save changes the portal registry (create, delete, unportal, clone, move);
//   - the last copy is older than `copyIntervalMs` (5 minutes).
// Between those, the destination is checked by size and modification time instead of being read.
const unwrapped=Symbol('uct-safety-original');
function install(adapter,base,onError,options={}){
  const store=new SafetyStore(base),undos=[],interval=options.copyIntervalMs??300000,now=options.now??Date.now,receipts=new Map();
  for(const method of ['write','process']){
    // Re-enabling while the previous session's last save is still running would wrap that wrapper; both share
    // adapter.queue, so the inner write would wait forever for the outer one. Wrap the real method instead.
    const previous=adapter[method]?.[unwrapped],original=previous?previous.original:adapter[method],had=previous?previous.had:Object.hasOwn(adapter,method);
    const wrapped=function(file,value,options){
      if(!file.toLowerCase().endsWith('.canvas'))return original.call(this,file,value,options);
      return this.queue(async()=>{
        options?.__uctVerifyCanvas?.();
        const full=this.getFullPath(file),io=this.fsPromises;let before,preservedText,preservedTask,receipt=receipts.get(full)||null;
        const same=async()=>{try{const st=await io.stat(full);return st.size===receipt.size&&st.mtimeMs===receipt.mtimeMs}catch(e){if(e.code==='ENOENT')return false;throw e}};
        if(receipt&&!await same())receipt=null;
        const due=incoming=>!receipt||now()-receipt.copiedAt>=interval||!incoming||!incoming.portal||incoming.registry!==receipt.info.registry;
        let copy=method==='write'?due(parse(value)):!receipt;
        if(method==='write'&&copy&&portal(parse(value))){preservedTask=store.preserve(file,value);preservedTask.catch(()=>{});preservedText=value;}
        if(receipt){before=receipt.text;remember(before,receipt.info);}
        else try{before=decodeKnown(await io.readFile(full))}catch(e){if(e.code!=='ENOENT'||method==='process'){await preservedTask;throw e;}before=null}
        const text=method==='process'?value(before):value;
        if(method==='process'&&text===before)return before;
        if(method==='process')copy=due(parse(text));
        try{
          if(store.tracked.has(file)&&!portal(parse(text))){if(typeof before==='string')await store.preserve(file,before).catch(()=>{});throw Error('포탈 데이터가 사라진 저장을 차단했습니다. UCT 설정 → 포탈 → 안전 사본에서 이전 상태를 확인하세요.');}
          // Reuse only the in-flight verification for this exact immutable string. When no copy
          // is due, the copy this session verified within the interval stands in for it.
          const protection={preserve:(candidate,data)=>candidate===file&&data===preservedText?preservedTask:copy?store.preserve(candidate,data):Promise.resolve()};
          const guarded=await protectedWrite(full,file,before,text,protection,io,receipt?same:undefined);
          if(!guarded)await io.writeFile(full,text,'utf8');
          await this.applyWriteOptions(full,options);
          if(guarded&&typeof text==='string'){
            const info=parse(text);
            try{const st=await io.stat(full);receipts.set(full,{size:st.size,mtimeMs:st.mtimeMs,text,info,copiedAt:copy||!receipt?now():receipt.copiedAt})}catch{receipts.delete(full)}
          }else receipts.delete(full);
          if(method==='process')return text;
        }catch(e){receipts.delete(full);onError(e);throw e}
        finally{await this.reconcileInternalFile(file)}
      });
    };
    if(method==='write')Object.defineProperty(wrapped,guardedWrite,{value:true});
    Object.defineProperty(wrapped,unwrapped,{value:{original,had}});
    adapter[method]=wrapped;
    undos.push(()=>{if(adapter[method]===wrapped){if(had)adapter[method]=original;else delete adapter[method]}});
  }
  return {store,receipts,dispose(){undos.reverse().forEach(fn=>fn());receipts.clear()}};
}
module.exports={SafetyStore,protectedWrite,install,hash,hashAsync,known,decodeKnown};
