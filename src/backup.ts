import {TFile,Notice,Modal,Setting} from 'obsidian';
import {strToU8,strFromU8} from 'fflate/browser';
import {encodeBackup as encode,decodeBackup as decode} from './backup-codec';
import {promises as fs} from 'node:fs';
import {createHash} from 'node:crypto';
import type UctPlugin from './main';
import {uid,validateLibrary,type LibraryData} from './library';
import {repairPortalPresentation} from './item-kind';
import {safeArchivePath} from './archive-path';
export {safeArchivePath} from './archive-path';
export function remap(value:any,map:Map<string,string>):any{if(typeof value==='string')return map.get(value)??value;if(Array.isArray(value))return value.map(v=>remap(v,map));if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,v])=>[key,remap(v,map)]));return value;}
const sha=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
// Obsidian makes a new Canvas as a 0-byte file until it is first edited, so a referenced Canvas may hold no JSON;
// it is still backed up, it just has no links to follow.
export function canvasJson(text:string):any{return text.trim()?JSON.parse(text):null;}
function dialog(){const electron=require('electron');try{return electron.remote??require('@electron/remote');}catch{return electron.remote;}}
function collectPaths(root:UctPlugin,value:any,paths:Set<string>){if(Array.isArray(value)){for(const item of value)collectPaths(root,item,paths);return;}if(!value||typeof value!=='object')return;for(const [key,v]of Object.entries(value)){if(['file','filePath','sourceReferencePath','target'].includes(key)&&typeof v==='string'&&root.app.vault.getAbstractFileByPath(v) instanceof TFile)paths.add(v);else if(typeof v==='object')collectPaths(root,v,paths);}}
export class MiniBackup {
  busy=false;constructor(private root:UctPlugin){}
  open(){const modal=new Modal(this.root.app);modal.setTitle('Mini Palette 백업');modal.contentEl.createEl('p',{text:'UCT를 제거하면 Obsidian이 플러그인 폴더째 지워 Mini 보관함도 함께 사라집니다. 특히 잘라내어 모은 카드는 Mini에만 있습니다. 제거하기 전에 여기서 백업 파일을 만들어 두세요. UCT를 끄기만 하면 지워지지 않습니다.',cls:'mod-warning'});new Setting(modal.contentEl).setName('수동 ZIP 백업').setDesc('폴더·자료·필요 파일을 저장합니다.').addButton(b=>b.setButtonText('백업 파일 만들기').onClick(()=>{modal.close();void this.save();}));new Setting(modal.contentEl).setName('별도 복구 폴더에 복구').setDesc('기존 자료를 덮어쓰지 않습니다.').addButton(b=>b.setButtonText('백업에서 복구').onClick(()=>{modal.close();void this.restore();}));modal.open();}
  async save(){if(this.busy)return;this.busy=true;try{
    const remote=dialog();if(!remote?.dialog)throw Error('파일 저장 창을 열 수 없습니다.');const result=await remote.dialog.showSaveDialog({title:'Mini Palette 백업 저장 위치',defaultPath:'UCT-Mini-'+new Date().toISOString().slice(0,10)+'.zip',filters:[{name:'ZIP 백업',extensions:['zip']}],properties:['showOverwriteConfirmation']});const filePath=result.filePath;if(result.canceled||!filePath)return;
    const library=structuredClone(this.root.library);validateLibrary(library);const paths=new Set<string>();collectPaths(this.root,library,paths);
    const markdownLinks=new Map<string,Record<string,string>>();
    for(const path of paths){const file=this.root.app.vault.getAbstractFileByPath(path);if(!(file instanceof TFile))continue;if(file.extension==='canvas'){collectPaths(this.root,canvasJson(await this.root.app.vault.read(file)),paths);}else if(file.extension==='md'){const cache=this.root.app.metadataCache.getFileCache(file),links:Record<string,string>={};for(const link of [...(cache?.embeds??[]),...(cache?.links??[])]){const dependency=this.root.app.metadataCache.getFirstLinkpathDest(link.link,path);if(dependency){paths.add(dependency.path);links[link.link]=dependency.path;}}markdownLinks.set(path,links);}}
    const files:Record<string,Uint8Array>={},assets:any[]=[];let index=0;
    for(const path of paths){const file=this.root.app.vault.getAbstractFileByPath(path);if(!(file instanceof TFile))throw Error('백업 중 파일이 없어졌습니다: '+path);const bytes=new Uint8Array(await this.root.app.vault.readBinary(file));const archivePath='files/'+String(index++)+'-'+file.name.replace(/[\\/:]/g,'_');files[archivePath]=bytes;assets.push({source:path,path:archivePath,size:bytes.length,sha256:sha(bytes),links:markdownLinks.get(path)});}
    files['manifest.json']=strToU8(JSON.stringify({format:'ultimate-canvas-toolkit-mini',version:1,createdAt:Date.now(),library,assets}));const bytes=await encode(files);const temp=filePath+'.'+uid()+'.tmp';try{await fs.writeFile(temp,bytes);await fs.rename(temp,filePath);}finally{await fs.rm(temp,{force:true}).catch(()=>{});}new Notice('Mini Palette ZIP 백업을 저장했습니다.');
  }catch(error){console.error('UCT backup',error);new Notice(error instanceof Error?error.message:String(error));}finally{this.busy=false;}}
  async restore(){if(this.busy)return;this.busy=true;let created:string[]=[];try{const remote=dialog();if(!remote?.dialog)throw Error('파일 선택 창을 열 수 없습니다.');const result=await remote.dialog.showOpenDialog({title:'Mini Palette ZIP 선택',filters:[{name:'ZIP 백업',extensions:['zip']}],properties:['openFile']});if(result.canceled||!result.filePaths[0])return;const bytes=new Uint8Array(await fs.readFile(result.filePaths[0]));await this.restoreBytes(bytes,created);new Notice('별도 복구 폴더에 복구했습니다.');}catch(error){for(const path of created){const file=this.root.app.vault.getAbstractFileByPath(path);if(file)await this.root.app.vault.delete(file).catch(()=>{});}console.error('UCT restore',error);new Notice(error instanceof Error?error.message:String(error));}finally{this.busy=false;}}
  async restoreBytes(bytes:Uint8Array,created:string[]=[]):Promise<string>{
    const files=await decode(bytes);if(!files['manifest.json'])throw Error('Mini 백업 manifest가 없습니다.');const manifest=JSON.parse(strFromU8(files['manifest.json']));if(manifest.format!=='ultimate-canvas-toolkit-mini'||manifest.version!==1||!Array.isArray(manifest.assets))throw Error('지원하지 않는 백업입니다.');validateLibrary(manifest.library);
    const assetPaths=new Set<string>();for(const asset of manifest.assets){if(typeof asset.source!=='string'||typeof asset.path!=='string'||!safeArchivePath(asset.path)||assetPaths.has(asset.source))throw Error('중복되거나 안전하지 않은 파일 정보입니다.');assetPaths.add(asset.source);const data=files[asset.path];if(!data||data.length!==asset.size||sha(data)!==asset.sha256)throw Error('백업 파일의 무결성을 확인할 수 없습니다: '+asset.source);}
    const mapping=new Map<string,string>();
    const allocate=async(asset:any)=>{const name=asset.source.split('/').at(-1)??'file';const path=await this.root.app.fileManager.getAvailablePathForAttachment('uct-restored-'+uid().slice(0,8)+'-'+name,this.root.canvasView()?.file?.path);mapping.set(asset.source,path);await this.root.app.vault.createBinary(path,files[asset.path].slice().buffer as ArrayBuffer);created.push(path);};
    for(const asset of manifest.assets){const existing=this.root.app.vault.getAbstractFileByPath(asset.source);if(existing instanceof TFile&&sha(new Uint8Array(await this.root.app.vault.readBinary(existing)))===asset.sha256){mapping.set(asset.source,existing.path);continue;}await allocate(asset);}
    // An unchanged Canvas/Markdown parent cannot be reused if one of its
    // dependencies was restored elsewhere: rewriting it would overwrite the
    // user's file, while leaving it unchanged would point at the wrong child.
    const parents=new Map<string,Set<any>>();
    for(const asset of manifest.assets){const dependencies=new Set<string>();
      if(/\.canvas$/i.test(asset.source)){const visit=(value:any)=>{if(typeof value==='string'){if(assetPaths.has(value))dependencies.add(value);}else if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')Object.values(value).forEach(visit);};visit(canvasJson(strFromU8(files[asset.path])));}
      else if(/\.md$/i.test(asset.source)){const text=strFromU8(files[asset.path]);for(const path of Object.values(asset.links??{}))if(typeof path==='string'&&assetPaths.has(path))dependencies.add(path);for(const path of assetPaths)if(text.includes('[['+path+']]')||text.includes('[['+path+'|')||text.includes(']('+path+')'))dependencies.add(path);}
      for(const dependency of dependencies){const list=parents.get(dependency)??new Set();list.add(asset);parents.set(dependency,list);}
    }
    const changed=manifest.assets.filter((asset:any)=>mapping.get(asset.source)!==asset.source).map((asset:any)=>asset.source);
    for(let i=0;i<changed.length;i++)for(const parent of parents.get(changed[i])??[]){if(mapping.get(parent.source)!==parent.source)continue;await allocate(parent);changed.push(parent.source);}
    // Rebuild file-level links after all new paths are allocated.
    for(const asset of manifest.assets){const target=mapping.get(asset.source)!;if(!created.includes(target))continue;const file=this.root.app.vault.getAbstractFileByPath(target);if(!(file instanceof TFile))throw Error('복구 파일이 없습니다.');if(file.extension==='canvas'){const doc=canvasJson(strFromU8(files[asset.path]));if(doc!==null)await this.root.app.vault.modify(file,JSON.stringify(remap(doc,mapping),null,2));}else if(file.extension==='md'){let text=strFromU8(files[asset.path]);const replacements=new Map(mapping);for(const [link,source]of Object.entries(asset.links??{}))if(mapping.has(source as string))replacements.set(link,mapping.get(source as string)!);for(const [old,next]of replacements){text=text.split('[['+old+']]').join('[['+next+']]').split('[['+old+'|').join('[['+next+'|').split(']('+old+')').join(']('+next+')');}await this.root.app.vault.modify(file,text);}}
    const incoming=remap(manifest.library,mapping) as LibraryData;const next=structuredClone(this.root.library);const recovery=uid();next.folders.push({id:recovery,name:'복구 · '+new Date().toLocaleString('sv-SE'),parentId:null});const collect=uid();next.folders.push({id:collect,name:'Collect',parentId:recovery});const folders=new Map(incoming.folders.map(f=>[f.id,uid()]));
    for(const folder of incoming.folders)next.folders.push({id:folders.get(folder.id)!,name:folder.name,parentId:folder.parentId?folders.get(folder.parentId)!:recovery});const itemMap=new Map(Object.keys(incoming.items).map(id=>[id,uid()]));for(const item of Object.values(incoming.items)){const copied=remap(item,itemMap);copied.id=itemMap.get(item.id)!;copied.folderId=item.folderId===null?collect:folders.get(item.folderId)!;repairPortalPresentation(copied);next.items[copied.id]=copied;}validateLibrary(next);const before=this.root.library;this.root.library=next;try{await this.root.saveLibrary();}catch(error){this.root.library=before;this.root.bindLibrary();throw error;}return recovery;
  }
}
