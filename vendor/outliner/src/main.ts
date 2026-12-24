import {onEveryWindow} from '../../../src/every-window';
import {hasHiddenContent,outlinerSnapshot,ownSnapshot} from './snapshot';
import {listFormats,nodeFormat,matchesFilter,type OutlinerFilter} from './filter';
import {Plugin,ItemView,WorkspaceLeaf,Menu,Modal,Setting,PluginSettingTab,TFile,Notice,setIcon,normalizePath} from 'obsidian';
import {CanvasIdentity,markerId} from './identity';
import {observeCopies} from './copy';
import {CanvasAdapter} from './adapter';
import {CanvasSettingsFile as SettingsFile} from './partitioned-storage';
import {join} from 'path';
import {CanvasSearch} from './search';
import {addPin} from './pin';
import {VisionGroups} from './vision-group';
import {Store,CanvasState,CanvasDocument,CanvasNode,Collection,Settings,Ref,emptyStore,emptyCanvas,defaultSettings,clone,copyOutlinerHistory,uid,sync,purgeMissing,hierarchy,sorted,nodeName,register,unregister,addRef,moveCollection,deleteCollection,documentKey,SortMode,normalizeCollectionRefs,visibleText,adoptRecords,restoreOutlinerHistory,alwaysListed,placeCollection,collectionCounts,matchesSearch,withoutPortals,keepHidden,pathTo} from './model';
import {portalRows,foldable,findPortals,type PortalTree,type PortalItem} from './portals';
const VIEW='uct-outliner';
const SPACE='#uct-portal:';
const REVEAL_MS=4000,FRESH_MS=2400;
/** What the sidebar and the Remote each remember about their list. */
interface ListView{expanded:Set<string>;query:string;/** Items chosen with Ctrl or Shift. */picked:Set<string>;anchor:string|null;/** Items just registered. */fresh:Set<string>;portals:boolean;closedPortals:Set<string>}
class Prompt extends Modal {constructor(app:any,readonly titleText:string,readonly value:string,readonly done:(v:string)=>void){super(app)}onOpen(){this.contentEl.createEl('h3',{text:this.titleText});let value=this.value;const submit=()=>{if(!value.trim())return;this.done(value.trim());this.close();};new Setting(this.contentEl).addText(t=>{t.setValue(value).onChange(v=>value=v);t.inputEl.setAttribute('aria-label',this.titleText);t.inputEl.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();submit();}});window.setTimeout(()=>{t.inputEl.focus();t.inputEl.select();},0);}).addButton(b=>b.setButtonText('취소').onClick(()=>this.close())).addButton(b=>b.setButtonText('확인').setCta().onClick(submit));} }
class Confirm extends Modal {constructor(app:any,readonly message:string,readonly done:()=>void){super(app)}onOpen(){this.contentEl.createEl('p',{text:this.message});new Setting(this.contentEl).addButton(b=>b.setButtonText('취소').onClick(()=>this.close())).addButton(b=>b.setButtonText('확인').setWarning().onClick(()=>{this.done();this.close()}));}}
export class OutlinerView extends ItemView {
 expanded=new Set<string>();query='';picked=new Set<string>();anchor:string|null=null;fresh=new Set<string>();portals=false;closedPortals=new Set<string>();
 constructor(leaf:WorkspaceLeaf,readonly plugin:CanvasOutliner){super(leaf)}getViewType(){return VIEW}getDisplayText(){return 'Canvas Outliner'}getIcon(){return 'list-tree'}async onOpen(){this.render()}async onClose(){}
 render(){this.plugin.renderOutliner(this.contentEl,this);}
}
class Remote extends Modal {
 expanded=new Set<string>();query='';picked=new Set<string>();anchor:string|null=null;fresh=new Set<string>();portals=false;closedPortals=new Set<string>();resizing=false;cleanupDrag:(()=>void)|null=null;cleanupResize:(()=>void)|null=null;

 /** Opened only to show what was registered: closes by itself unless the user turns to it. */
 private passing=false;private closeTimer:number|undefined;
 constructor(readonly plugin:CanvasOutliner){super(plugin.app);}
 /** Shows the list without taking the keyboard from the Canvas. */
 openBriefly(){
  const focused=document.activeElement as HTMLElement|null,modal=this as any;modal.hasInitialInputFocus=false;modal.shouldRestoreSelection=false;this.passing=true;
  this.open();this.app.keymap.popScope(this.scope);focused?.focus?.({preventScroll:true});
  const canvas=this.plugin.adapter.element()?.getBoundingClientRect(),r=this.modalEl.getBoundingClientRect(),{x}=this.plugin.pointer;
  // Away from the pointer: a popup under it would count as being looked at and never close.
  if(canvas){const right=canvas.right-r.width-64;this.place(x>right-16&&x<right+r.width+16?canvas.left+16:right,canvas.top+16,r.width,Math.min(r.height,canvas.height-32));}
  this.modalEl.addEventListener('pointerenter',()=>window.clearTimeout(this.closeTimer));
  this.modalEl.addEventListener('pointerleave',()=>this.closeLater());
  for(const type of ['pointerdown','keydown','wheel'])this.modalEl.addEventListener(type,()=>{this.passing=false;window.clearTimeout(this.closeTimer);},{passive:true,capture:true});
  this.closeLater();
 }
 closeLater(){window.clearTimeout(this.closeTimer);if(!this.passing)return;this.closeTimer=window.setTimeout(()=>{if(this.passing&&!this.plugin.store.settings.remotePinned)this.close();},REVEAL_MS);}
 position=()=>{const r=this.modalEl.getBoundingClientRect(),w=Math.min(r.width,innerWidth-16),h=Math.min(r.height,innerHeight-16);this.place(r.left,r.top,w,h);};
 place(x:number,y:number,w:number,h:number){Object.assign(this.modalEl.style,{width:w+'px',height:h+'px',left:Math.max(8,Math.min(x,innerWidth-w-8))+'px',top:Math.max(8,Math.min(y,innerHeight-h-8))+'px',right:'auto'});}
 outside=(e:PointerEvent)=>{const target=e.target as HTMLElement;if(this.passing||this.plugin.store.settings.remotePinned||this.resizing||this.modalEl.contains(target)||target.closest('.menu,.suggestion-container,.modal'))return;this.close();};
 onOpen(){this.modalEl.addClass('co-remote');addPin(this.modalEl,()=>!!this.plugin.store.settings.remotePinned,value=>{this.plugin.store.settings.remotePinned=value;void this.plugin.save();});this.modalEl.addEventListener('pointerdown',this.startDrag);const size=this.plugin.store.settings.remoteSize;this.place(this.plugin.pointer.x,this.plugin.pointer.y,Math.min(size?.width??360,innerWidth-16),Math.min(size?.height??500,innerHeight-16));window.addEventListener('resize',this.position);document.addEventListener('pointerdown',this.outside,true);this.plugin.remotes.add(this);this.render();
 for(const direction of ['n','s','e','w','ne','nw','se','sw']){const handle=this.modalEl.createDiv({cls:'co-resize co-resize-'+direction,attr:{'aria-label':'크기 조절 '+direction}});handle.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();const r=this.modalEl.getBoundingClientRect(),x=e.clientX,y=e.clientY;this.resizing=true;handle.setPointerCapture(e.pointerId);
 const move=(ev:PointerEvent)=>{let left=r.left,right=r.right,top=r.top,bottom=r.bottom;const dx=ev.clientX-x,dy=ev.clientY-y;if(direction.includes('e'))right=Math.min(innerWidth-8,Math.max(left+280,r.right+dx));if(direction.includes('w'))left=Math.max(8,Math.min(right-280,r.left+dx));if(direction.includes('s'))bottom=Math.min(innerHeight-8,Math.max(top+220,r.bottom+dy));if(direction.includes('n'))top=Math.max(8,Math.min(bottom-220,r.top+dy));this.place(left,top,right-left,bottom-top);};
 const finish=()=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',finish);handle.removeEventListener('pointercancel',finish);this.resizing=false;this.cleanupResize=null;const rect=this.modalEl.getBoundingClientRect();this.plugin.store.settings.remoteSize={width:Math.round(rect.width),height:Math.round(rect.height)};void this.plugin.save();};this.cleanupResize=finish;handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',finish);handle.addEventListener('pointercancel',finish);};}}
 startDrag=(e:PointerEvent)=>{const target=e.target as HTMLElement;if(e.button!==0||target.closest('summary,label,.co-filter-picker,button,input,textarea,select,a,[contenteditable="true"],[role="button"],[role="slider"],.clickable-icon,.modal-close-button,.co-row,.co-search-result,.co-resize,[draggable="true"]'))return;const bounds=target.getBoundingClientRect();if(target.scrollHeight>target.clientHeight&&e.clientX>=bounds.left+target.clientLeft+target.clientWidth)return;e.preventDefault();const r=this.modalEl.getBoundingClientRect(),x=e.clientX,y=e.clientY;this.modalEl.setPointerCapture(e.pointerId);this.modalEl.addClass('co-moving');const move=(ev:PointerEvent)=>this.place(r.x+ev.clientX-x,r.y+ev.clientY-y,r.width,r.height);const finish=()=>{this.modalEl.removeEventListener('pointermove',move);this.modalEl.removeEventListener('pointerup',finish);this.modalEl.removeEventListener('pointercancel',finish);this.modalEl.removeClass('co-moving');this.cleanupDrag=null;};this.cleanupDrag=finish;this.modalEl.addEventListener('pointermove',move);this.modalEl.addEventListener('pointerup',finish);this.modalEl.addEventListener('pointercancel',finish);};
 render(){this.plugin.renderOutliner(this.contentEl,this)}
 onClose(){window.clearTimeout(this.closeTimer);this.cleanupDrag?.();this.modalEl.removeEventListener('pointerdown',this.startDrag);this.cleanupResize?.();window.removeEventListener('resize',this.position);document.removeEventListener('pointerdown',this.outside,true);this.plugin.remotes.delete(this);if(this.plugin.collectionEdit?.owner===this)this.plugin.finishCollectionEdit();}
}
// Obsidian creates a new Canvas as an empty file, then saves it as "{}", and opens both as an empty board;
// read them the same way so a fresh Canvas does not show "구성 저장을 완료하지 못했습니다".
const canvasText=(text:string):CanvasDocument=>{const doc=text.trim()?JSON.parse(text):{};doc.nodes??=[];doc.edges??=[];return doc;};
export default class CanvasOutliner extends Plugin {
 private filters=new WeakMap<object,OutlinerFilter>();
 private remoteFilterOwner={};
 private filterFor(view:object){if(view instanceof Remote)view=this.remoteFilterOwner;let f=this.filters.get(view);if(!f){f={types:new Set(listFormats.map(x=>x[0])),labels:new Set()};this.filters.set(view,f);}return f;}
 private formatOf(n:CanvasNode,s:CanvasState){const ref=n.canvasPortalRef as any;return nodeFormat(n,!!ref&&(this as any).uctPortalKind?.(ref.id)==='link',!!s.visionGroups?.some(v=>v.id===n.id));}

 toggleRemote(){if(this.remotes.size){for(const remote of [...this.remotes])remote.close();return;}new Remote(this).open();}
 collectionEdit:{id:string;path:string;draft:string;owner:object}|null=null;
 pointer={x:300,y:150};
 vision!:VisionGroups;
 copyPending=new Set<string>();
 identity!:CanvasIdentity;identityReady=false;identityStopped=false;identityBootstrap:Promise<void>=Promise.resolve();identityErrors=new Map<string,string>();identityRetryAt=0;
 settingsFile!:SettingsFile;saveFailureNotified=false;
 searches=new Set<CanvasSearch>();saveScheduled=false;iconSignature='';scheduledSave:Promise<void>|null=null;
 openCanvasPaths=new Set<string>();closedReads=new Map<string,Promise<void>>();
 canvasPaths(){return new Set<string>(this.app.workspace.getLeavesOfType('canvas').map(l=>(l.view as any).file?.path??l.getViewState().state?.file).filter((p):p is string=>typeof p==='string'));}
 handleLayout(){const previous=this.adapter.leaf;this.adapter.reconcileLeaves(this.app.workspace.getLeavesOfType('canvas'));if(previous!==this.adapter.leaf||!this.adapter.canvas)this.renderAll();this.vision?.render();const open=this.canvasPaths();for(const path of this.openCanvasPaths)if(!open.has(path))void this.reconcileClosed(path);this.openCanvasPaths=open;void this.refresh();}
 reconcileClosed(path:string):Promise<void>{const existing=this.closedReads.get(path);if(existing)return existing;if(this.canvasPaths().has(path))return Promise.resolve();
  const task=(async()=>{try{const state=this.store.canvases[path],file=this.app.vault.getAbstractFileByPath(path),spaces=Object.keys(this.store.canvases).filter(k=>k.startsWith(path+SPACE));if((!state&&!spaces.length)||!(file instanceof TFile))return;
   const doc=JSON.parse(await this.app.vault.read(file)) as CanvasDocument;
   if(this.canvasPaths().has(path)||this.store.canvases[path]!==state||!Array.isArray(doc.nodes)||!Array.isArray(doc.edges))return;
   const portals=(doc as any).canvasPortal?.portals;
   this.followCards(path,[{key:path,ids:new Set(doc.nodes.map(n=>n.id))},...Object.entries<any>(portals??{}).filter(([,p])=>Array.isArray(p?.graph?.nodes)).map(([id,p])=>({key:path+SPACE+id,ids:new Set<string>(p.graph.nodes.map((n:CanvasNode)=>n.id))}))]);
   // Read the final saved file, never an unload-time empty graph.
   if(state){sync(state,doc);purgeMissing(state);}
   // Portal spaces keep their own records; prune them against that portal's saved graph.
   if(portals&&typeof portals==='object')for(const key of spaces){const graph=portals[key.slice(path.length+SPACE.length)]?.graph;if(!Array.isArray(graph?.nodes)){delete this.store.canvases[key];continue;}purgeMissing(this.store.canvases[key],new Set(graph.nodes.map((n:CanvasNode)=>n.id)));}
   await this.save();
  }catch(e){console.error('Canvas Outliner close reconciliation',e);}finally{this.closedReads.delete(path);}})();this.closedReads.set(path,task);return task;}
 private followCards(path:string,spaces:{key:string;ids:Set<string>}[]){return adoptRecords(this.store.canvases,spaces,Object.keys(this.store.canvases).filter(k=>k===path||k.startsWith(path+SPACE)));}
 prompt(title:string,value:string,done:(v:string)=>void){new Prompt(this.app,title,value,done).open();}
 confirm(message:string,done:()=>void){new Confirm(this.app,message,done).open();}
 outlinerDrag:any=null;store:Store=emptyStore();adapter!:CanvasAdapter;remotes=new Set<Remote>();busy=false;timer:number=0;saveTimer:number=0;lastSelection='';lastDoc='';lastDocValue:any=null;lastToken='';canvasRevisions=new WeakMap<object,{revision:number;at:number}>();knownPath='';history=new Map<string,CanvasState[]>();future=new Map<string,CanvasState[]>();icons=new Set<HTMLElement>();saveQueue=Promise.resolve();corrupt=false;
 async onload(){this.registerDomEvent(document,'pointerdown',e=>{document.querySelectorAll<HTMLDetailsElement>('.co-filter-picker[open]').forEach(d=>{if(!d.contains(e.target as Node))d.open=false;});},true);this.registerDomEvent(document,'pointermove',e=>{this.pointer={x:e.clientX,y:e.clientY};});try{this.settingsFile=new SettingsFile(join((this.app.vault.adapter as any).getBasePath(),this.manifest.dir!));const recovered=await this.settingsFile.load();const loaded=recovered.data;if(recovered.recovered)new Notice('Canvas Outliner 설정을 정상 백업에서 복구했습니다. 기존 파일은 별도로 보존했습니다.');if(loaded){if(loaded.version!==1)throw Error('지원하지 않는 설정 형식');this.store={...emptyStore(),...loaded,settings:{...defaultSettings,...loaded.settings}};for(const s of Object.values(this.store.canvases)){if(s.snapshot){if(hasHiddenContent(s.snapshot))this.snapshotCompacted=true;s.snapshot=ownSnapshot(outlinerSnapshot(s.snapshot));purgeMissing(s);}s.visionGroups??=[];}}}catch(e){this.corrupt=true;new Notice('Canvas Outliner 설정을 읽지 못했습니다. 기존 설정을 덮어쓰지 않습니다.');console.error(e)}
 if(!this.store.settings.customOnly){for(const state of Object.values(this.store.canvases)){state.collections.sort((a,b)=>a.name.localeCompare(b.name));if(state.snapshot){const groups=hierarchy(state.snapshot,state).parents;for(const parent of ['root',...state.snapshot.nodes.filter(n=>n.type==='group').map(n=>n.id),...state.collections.map(c=>c.id)]){const c=state.collections.find(c=>c.id===parent);const nodes=state.snapshot.nodes.filter(n=>c?c.refs.some(r=>r.id===n.id):(groups.get(n.id)??'root')===parent);state.custom[parent]=sorted(nodes,state,this.store.settings,parent).map(n=>n.id);}}}this.store.settings.customOnly=true;}this.store.settings.sort='custom';this.store.settings.descending=false;
 this.adapter=new CanvasAdapter(this.app);this.openCanvasPaths=this.canvasPaths();this.vision=new VisionGroups(this);this.registerView(VIEW,l=>new OutlinerView(l,this));this.addSettingTab(new OutlinerSettings(this));
 this.identity=new CanvasIdentity({store:()=>this.store,revision:path=>{const f=this.app.vault.getAbstractFileByPath(path);return f instanceof TFile&&Number.isFinite(f.stat.mtime)&&Number.isFinite(f.stat.size)?`${f.stat.ctime}:${f.stat.mtime}:${f.stat.size}`:null;},read:async path=>{const f=this.app.vault.getAbstractFileByPath(path);if(!(f instanceof TFile))throw Error('Canvas missing: '+path);return canvasText(await this.app.vault.read(f));},write:(path,previous,id)=>this.writeIdentity(path,previous,id),save:()=>this.save()});
 this.addRibbonIcon('list-tree','Canvas Outliner',()=>this.openSidebar());
 this.addCommand({id:'open-outliner',name:'Sidebar Outliner 열기',callback:()=>this.openSidebar()});this.addCommand({id:'open-remote',name:'Remote Outliner 열기/닫기',callback:()=>this.toggleRemote()});
 this.addCommand({id:'register-selection',name:'Outliner에 넣기',checkCallback:checking=>{if(!this.adapter.canvas)return false;if(!checking)this.registerSelected();return true}});
 this.addCommand({id:'unregister-selection',name:'Outliner에서 빼기',callback:()=>this.removeSelected()});
 this.addCommand({id:'make-collection',name:'Collection 만들기',callback:async()=>{await this.openSidebar();this.makeCollection(null);}});
 onEveryWindow(this,win=>this.registerDomEvent(win,'keydown',e=>this.shortcutKey(e),true));
 this.addCommand({id:'canvas-search',name:'Canvas Search 열기',callback:()=>this.openCanvasSearch()});
 this.addRibbonIcon('search','Canvas Search',()=>this.openCanvasSearch());
 this.addCommand({id:'undo',name:'Outliner 실행 취소',hotkeys:[{modifiers:['Mod'],key:'z'}],checkCallback:checking=>{if(!this.outlinerFocused())return false;if(!checking)this.undo();return true}});
 this.addCommand({id:'redo',name:'Outliner 다시 실행',hotkeys:[{modifiers:['Mod','Shift'],key:'z'}],checkCallback:checking=>{if(!this.outlinerFocused())return false;if(!checking)this.undo(true);return true}});
 this.registerEvent(this.app.workspace.on('active-leaf-change',leaf=>{const previous=this.adapter.leaf,path=this.adapter.file?.path;this.adapter.activate(leaf);if(previous!==this.adapter.leaf||path!==this.adapter.file?.path)this.renderAll();void this.refresh()}));
 this.registerEvent(this.app.workspace.on('layout-change',()=>this.handleLayout()));
 this.registerEvent(this.app.workspace.on('file-menu',(menu,file)=>{if(file instanceof TFile&&file.extension==='canvas')menu.addItem(i=>i.setTitle('Canvas Outliner 열기').setIcon('list-tree').onClick(()=>void this.openSidebar()));}));
 this.registerEvent((this.app.workspace as any).on('canvas:node-menu',(menu:Menu,node:any)=>this.nodeMenu(menu,node)));
 this.registerEvent((this.app.workspace as any).on('canvas:selection-menu',(menu:Menu)=>this.selectionMenu(menu)));
 this.registerEvent(this.app.vault.on('rename',(file,old)=>{const keys=Object.keys(this.store.canvases).filter(k=>k===old||k.startsWith(old+SPACE));if(keys.length){for(const k of keys){this.store.canvases[file.path+k.slice(old.length)]=this.store.canvases[k];delete this.store.canvases[k];}if(this.store.identityTransfers?.[old]){this.store.identityTransfers[file.path]=this.store.identityTransfers[old];delete this.store.identityTransfers[old];}this.save();}}));
 const copies=observeCopies<TFile,CanvasState>(this.app.vault,{normalize:normalizePath,
  capture:file=>clone(this.store.canvases[file.path]??emptyCanvas()),
  complete:async(file,state)=>{await this.identityBootstrap;await this.identity.ensure(file.path,state);this.lastDoc='';
  },error:error=>{console.error('Canvas Outliner copy configuration',error);new Notice('Canvas는 복사됐지만 구성 저장에 실패했습니다. 원본 구성은 유지됩니다.');}});
 this.copyPending=copies.pending;this.register(()=>copies.dispose());
 this.registerEvent(this.app.vault.on('rename',(file,old)=>{this.identity.invalidate(old);this.identity.invalidate(file.path);}));
 this.registerEvent(this.app.vault.on('delete',file=>this.identity.invalidate(file.path)));
 this.registerEvent(this.app.vault.on('create',file=>{this.identity.invalidate(file.path);if(file instanceof TFile&&file.extension==='canvas')void this.inherit(file)}));
 this.registerEvent(this.app.vault.on('modify',file=>{this.identity.invalidate(file.path);if(file.path===this.adapter.file?.path)void this.refresh(false);for(const search of this.searches)search.schedule()}));
 this.registerInterval(window.setInterval(()=>{void this.refresh(false);if(this.identityReady&&this.identityErrors.size&&Date.now()>this.identityRetryAt){this.identityRetryAt=Date.now()+30000;for(const path of this.identityErrors.keys()){const file=this.app.vault.getAbstractFileByPath(path);if(file instanceof TFile)void this.inherit(file);}}},350));
 this.app.workspace.onLayoutReady(()=>{if(this.identityStopped)return;this.adapter.activate(this.app.workspace.getMostRecentLeaf());this.identityBootstrap=this.prepareIdentities();void this.identityBootstrap.then(()=>{if(this.identityStopped)return;void this.refresh();void this.openSidebar(false)}).catch(console.error);});
 }
 onunload(){for(const search of [...this.searches])search.close();this.identityStopped=true;window.clearTimeout(this.saveTimer);for(const el of this.icons)el.remove();this.icons.clear();for(const r of this.remotes)r.close();}
 private inputFocused(e:KeyboardEvent){return !!(e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable=true],.cm-editor,.modal-container,.suggestion-container');}
 /** O toggles the Remote from the Canvas or the Remote itself; Alt+F toggles Canvas Search. */
 private shortcutKey(e:KeyboardEvent){
  if(e.ctrlKey||e.metaKey||e.shiftKey||e.isComposing)return;
  const target=e.target as HTMLElement,onCanvas=!!this.adapter.element()?.contains(target)&&!this.inputFocused(e);let action:(()=>void)|null=null;
  if(!e.altKey&&e.key.toLowerCase()==='o'&&(onCanvas||!!target.closest('.co-remote')&&!target.closest('input,textarea,select,[contenteditable=true]')))action=()=>this.toggleRemote();
  else if(e.altKey&&(e.code==='KeyF'||e.key.toLowerCase()==='f')&&(onCanvas||!!target.closest('.co-canvas-search')))action=()=>this.openCanvasSearch();
  if(!action)return;e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)action();
 }
 openCanvasSearch(){const existing=[...this.searches][0];if(existing){existing.close();return;}new CanvasSearch(this).open();}
 outlinerFocused(){return !!document.activeElement?.closest('.co-outliner')&&!document.activeElement?.matches('input,textarea,[contenteditable=true]');}
 uctSpaceKey?:(path:string)=>string;
 uctSpaces?:()=>import('./search').SearchSpace[]|null;
 uctSpaceIds?:()=>{key:string;ids:Set<string>}[]|null;
 uctPortalTree?:()=>PortalTree|null;
 uctGoToSpace?:(id:string|null)=>Promise<boolean>;
 uctBeforeSave?:()=>Promise<void>;
 state(){const physical=this.adapter.file?.path;const path=physical?(this.uctSpaceKey?.(physical)??physical):undefined;if(!path||!this.identityReady||this.identity?.pending.has(path)||this.identityErrors.has(path))return null;return this.store.canvases[path]??(this.store.canvases[path]=emptyCanvas());}
 document(){const doc=this.adapter.document();return doc?outlinerSnapshot(doc):null;}
 hasDocument(){const v=this.adapter.view;return !!this.adapter.canvas?.getData&&typeof v?.data==='string'&&typeof v?.lastSavedData==='string';}
 // Every Canvas edit goes through requestSave, and loads/undo go through setData/importData/applyHistory.
 // Count them so the periodic refresh can skip unchanged Canvases without serializing them.
 watchCanvas(canvas:any){let change=this.canvasRevisions.get(canvas);if(change)return change;const entry={revision:0,at:0};change=entry;this.canvasRevisions.set(canvas,entry);
  const bump=()=>{entry.revision++;entry.at=Date.now();};
  for(const key of ['requestSave','importData','setData','clear','applyHistory']){const original=canvas[key];if(typeof original!=='function')continue;const had=Object.prototype.hasOwnProperty.call(canvas,key);const wrapper=function(this:any,...args:any[]){bump();return original.apply(this,args);};canvas[key]=wrapper;this.register(()=>{if(canvas[key]!==wrapper)return;if(had)canvas[key]=original;else delete canvas[key];});}
  return entry;}
 async inherit(file:TFile){if(this.identityStopped||this.corrupt||!this.identityReady||this.copyPending.has(normalizePath(file.path)))return;try{await this.identity.ensure(file.path);this.identityErrors.delete(file.path);}catch(e){this.identityFailure(file.path,e);}}
 identityFailure(path:string,error:unknown){console.error('Canvas Outliner identity',path,error);const message=String(error);this.identityRetryAt=Date.now()+30000;if(this.identityErrors.get(path)!==message)new Notice('Canvas 구성 저장을 완료하지 못했습니다. 기존 구성과 복구 정보를 보존했습니다.');this.identityErrors.set(path,message);}
 async prepareIdentities(){if(this.corrupt)return;
  // First assign known configurations, then resolve copies made while Obsidian was closed.
  const paths=[...new Set([...Object.keys(this.store.identityTransfers??{}),...Object.keys(this.store.canvases),...this.app.vault.getFiles().filter(f=>f.extension==='canvas').map(f=>f.path)])];
  for(const path of paths){if(this.identityStopped)return;const candidate=this.app.vault.getAbstractFileByPath(path);if(!(candidate instanceof TFile)||candidate.extension!=='canvas')continue;try{
   // Unopened, unrelated canvases have no configuration to recover. Import only
   // known files, pending transfers, or marked copies; activate new files on open.
   if(!this.store.canvases[path]&&!this.store.identityTransfers?.[path]&&!markerId(canvasText(await this.app.vault.read(candidate))))continue;
   await this.identity.ensure(path);this.identityErrors.delete(path);
  }catch(error){this.identityFailure(path,error);}}
  this.identityReady=true;this.dropMissingCanvases();this.sweepRevisions();
 }
 // Only after identities resolve: a canvas moved while Obsidian was closed adopts its old record by marker first.
 dropMissingCanvases(){let dropped=0;for(const key of Object.keys(this.store.canvases)){const path=key.split(SPACE)[0];if(this.store.identityTransfers?.[path]||this.identityErrors.has(path)||this.app.vault.getAbstractFileByPath(path) instanceof TFile)continue;delete this.store.canvases[key];dropped++;}if(dropped){console.info('Canvas Outliner: removed records of '+dropped+' missing canvases');void this.save();}}
 sweepRevisions(){void this.settingsFile.sweep().then(n=>{if(n)console.info('Canvas Outliner: removed '+n+' unreferenced revision files');}).catch(e=>console.error('Canvas Outliner revision sweep',e));}
 async writeIdentity(path:string,previous:string|null,id:string):Promise<CanvasDocument>{
  const file=this.app.vault.getAbstractFileByPath(path);if(!(file instanceof TFile))throw Error('Canvas missing: '+path);
  const views=this.app.workspace.getLeavesOfType('canvas').map(l=>l.view as any).filter(v=>v.file?.path===path&&v.canvas&&typeof v.data==='string');
  for(const view of views){await view.save();for(let i=0;view.saving&&i<100;i++)await new Promise(r=>window.setTimeout(r,20));if(view.saving)throw Error('Canvas save still pending');}
  await this.app.vault.process(file,raw=>{const doc=canvasText(raw);const current=markerId(doc);if(current!==previous&&current!==id)throw Error('Canvas identity changed during copy');if(current===id)return raw;doc.canvasOutliner={version:1,id};return JSON.stringify(doc,null,2);});
  for(const view of views)if(view.file===file&&view.canvas?.data)view.canvas.data.canvasOutliner={version:1,id};
  const written=canvasText(await this.app.vault.read(file));if(markerId(written)!==id)throw Error('Canvas identity write verification failed');return written;
 }
 snapshotCompacted=false;
 async refresh(force=true){if(this.busy||!this.identityReady||this.identityStopped)return;this.busy=true;try{const file=this.adapter.file,path=file?.path,canvas=this.adapter.canvas;if(!canvas||!this.hasDocument()||!file||!path||this.copyPending.has(normalizePath(path))||this.identity.pending.has(path)||this.identityErrors.has(path))return;if(path!==this.knownPath){if(this.knownPath)void this.reconcileClosed(this.knownPath);await this.inherit(file);if(this.identityErrors.has(path))return;
 if(this.adapter.file!==file||this.adapter.canvas!==canvas||!this.hasDocument())return;this.knownPath=path;this.lastDoc='';}
 const change=this.watchCanvas(canvas),token=path+'|'+(this.uctSpaceKey?.(path)??path)+'|'+change.revision;
 if(!force&&this.lastDoc&&this.lastDocValue&&token===this.lastToken){const s0=this.state();if(!s0)return;const selection=JSON.stringify(this.adapter.selection());if(selection!==this.lastSelection)this.renderAll();this.lastSelection=selection;this.renderIcons(this.lastDocValue,s0);return;}
 // While the user keeps editing, wait for a short pause instead of serializing the whole Canvas on every tick.
 if(!force&&this.lastDoc&&this.lastDocValue&&Date.now()-change.at<600)return;
 const doc=this.document();if(!doc||this.adapter.file!==file||this.adapter.canvas!==canvas)return;this.lastToken=token;this.lastDocValue=doc;
 const s=this.state();if(!s)return;const key=JSON.stringify(doc);const selection=JSON.stringify(this.adapter.selection());if(key!==this.lastDoc){const spaces=this.uctSpaceIds?.(),followed=!!spaces&&this.followCards(path,spaces);let dirty=sync(s,doc,undefined,key)||followed||this.snapshotCompacted;this.snapshotCompacted=false;this.lastDoc=key;for(const search of this.searches)search.schedule();if(dirty)this.save();this.renderAll();}else if(selection!==this.lastSelection)this.renderAll();this.lastSelection=selection;this.renderIcons(doc,s);
 }finally{this.busy=false}}
 save():Promise<void>{if(this.corrupt){const rejected=Promise.reject<void>(Error('설정이 손상되어 저장하지 않습니다.'));void rejected.catch(()=>{});return rejected;}if(this.scheduledSave)return this.scheduledSave;
  // Keep at most one pending save. Snapshot only when its turn starts, so slow
  // storage cannot accumulate many full copies of a large configuration in RAM.
  const operation=this.saveQueue.catch(()=>{}).then(async()=>{try{await this.uctBeforeSave?.();}finally{this.scheduledSave=null;}await this.settingsFile.save(this.store);this.saveFailureNotified=false;});this.saveQueue=operation;this.scheduledSave=operation;void operation.catch(e=>{console.error(e);if(!this.saveFailureNotified){this.saveFailureNotified=true;new Notice('Canvas Outliner 저장 실패: 기존 설정 파일을 보존했습니다.');}});return operation;
 }
 change(fn:(s:CanvasState)=>void){if(this.vision)this.vision.nativeActionPath='';const s=this.state(),physical=this.adapter.file?.path,path=physical?(this.uctSpaceKey?.(physical)??physical):undefined;if(!s||!path)return;const history=this.history.get(path)??[];history.push(copyOutlinerHistory(s));if(history.length>60)history.shift();this.history.set(path,history);try{fn(s);const doc=this.document();if(doc)normalizeCollectionRefs(s,doc);}catch(e){Object.assign(s,history.pop());new Notice(e instanceof Error?e.message:String(e));return;}this.future.set(path,[]);this.save();this.renderAll();}
 undo(redo=false){if(this.vision?.undoNative(redo))return;const physical=this.adapter.file?.path,path=physical?(this.uctSpaceKey?.(physical)??physical):undefined,s=this.state();if(!path||!s)return;const source=(redo?this.future:this.history).get(path)??[],dest=(redo?this.history:this.future).get(path)??[];const previous=source.pop();if(!previous)return;dest.push(copyOutlinerHistory(s));const changed=restoreOutlinerHistory(s,previous);const doc=this.document();if(doc)normalizeCollectionRefs(s,doc);(redo?this.future:this.history).set(path,source);(redo?this.history:this.future).set(path,dest);this.save();this.renderAll();if(changed.length)new Notice(`Outliner ${redo?'다시 실행':'실행 취소'}: ${changed.join(', ')}`);}
 private sidebarOpening:Promise<void>|null=null;
 async openSidebar(reveal=true){if(this.identityStopped)return;if(this.sidebarOpening){await this.sidebarOpening;if(reveal&&!this.identityStopped){const leaf=this.app.workspace.getLeavesOfType(VIEW)[0];if(leaf)this.app.workspace.revealLeaf(leaf);}return;}
  const operation=(async()=>{let leaf=this.app.workspace.getLeavesOfType(VIEW)[0];if(!leaf)this.app.workspace.iterateAllLeaves(candidate=>{if(!leaf&&candidate.getViewState().type===VIEW)leaf=candidate;});if(!leaf){leaf=this.app.workspace.getRightLeaf(false)!;await leaf.setViewState({type:VIEW,active:false});}else if(leaf.view.getViewType()!==VIEW)await leaf.setViewState({...leaf.getViewState(),type:VIEW,active:false});await leaf.loadIfDeferred();if(this.identityStopped)return;if(reveal)this.app.workspace.revealLeaf(leaf);this.renderAll();})();this.sidebarOpening=operation;try{await operation;}finally{if(this.sidebarOpening===operation)this.sidebarOpening=null;}
 }
 renderAll(){this.vision?.render();for(const leaf of this.app.workspace.getLeavesOfType(VIEW)){const view=leaf.view as OutlinerView;if(typeof view.render==='function')view.render();else void leaf.loadIfDeferred().then(()=>{if(typeof (leaf.view as OutlinerView).render==='function')(leaf.view as OutlinerView).render()});}for(const r of this.remotes)r.render();}
 registerSelected(){const doc=this.document();if(!doc)return;const ids=this.adapter.selection().filter(id=>doc.nodes.find(x=>x.id===id)?.type!=='group');this.change(s=>register(s,ids));this.showRegistered(ids);void this.refresh();}
 removeSelected(){this.askRemove(this.adapter.selection());}
 private askRemove(ids:string[]){new Confirm(this.app,'모든 Collection 참조를 제거합니다. Canvas 원본은 유지됩니다.',()=>{this.change(s=>ids.forEach(id=>unregister(s,id)));
  const doc=this.document(),kept=doc&&withoutPortals(doc).nodes.filter(n=>ids.includes(n.id)&&alwaysListed(n)).length;if(kept)new Notice(`그룹과 라벨이 있는 카드는 Outliner에 자동으로 표시되어 ${kept}개가 목록에 남습니다. 등록과 Collection 소속은 해제했습니다.`);}).open();}
 makeCollection(parent:string|null,owner?:{query:string;expanded:Set<string>}){const state=this.state(),path=this.adapter.file?.path;if(!state||!path)return;owner??=this.app.workspace.getLeavesOfType(VIEW)[0]?.view as OutlinerView;if(!owner)return;const name=this.freeCollectionName(state),id=uid();this.collectionEdit={id,path,draft:name,owner};owner.query='';if(parent)owner.expanded.add(parent);this.change(s=>s.collections.push({id,name,parent,refs:[]}));}
 private freeCollectionName(state:CanvasState){let name='Collection',n=2;while(state.collections.some(c=>c.name===name))name='Collection '+n++;return name;}
 /** One undo step: a new Collection holding the items, with its name ready to be typed. */
 private collectIntoNew(ids:string[],view:ListView){
  const doc=this.document(),state=this.state(),path=this.adapter.file?.path;if(!doc||!state||!path)return;
  const {free,grouped}=this.splitGrouped(doc,state,ids);
  if(free.length){const id=uid(),name=this.freeCollectionName(state);this.collectionEdit={id,path,draft:name,owner:view};view.query='';view.expanded.add(id);
   this.change(s=>{s.collections.push({id,name,parent:null,refs:[]});this.addItems(s,doc,id,free);});}
  this.noticeGrouped(grouped);
 }
 private leaveCollections(ids:string[]){const out=new Set(ids);this.change(s=>{for(const c of s.collections)c.refs=c.refs.filter(r=>r.kind!=='node'||!out.has(r.id));});}
 private pickedMenu(e:MouseEvent,view:ListView){
  const ids=[...view.picked],s=this.state();if(!s)return;const menu=new Menu();
  menu.addItem(item=>{item.setTitle(`선택한 아이템 컬렉션으로 넣기 (${ids.length}개)`).setIcon('folder-input');const sub:Menu=(item as any).setSubmenu();
   sub.addItem(i=>i.setTitle('새 컬렉션 만들어 넣기').setIcon('plus').onClick(()=>{view.picked.clear();this.collectIntoNew(ids,view);}));
   if(s.collections.length)sub.addSeparator();
   for(const c of s.collections)sub.addItem(i=>i.setTitle(this.collectionPath(s,c.id).join(' → ')).setIcon('folder').onClick(()=>{view.picked.clear();for(const id of [c.id,...this.collectionAncestors(s,c.id)])view.expanded.add(id);this.addToCollection(c.id,ids);this.renderAll();}));});
  if(s.collections.some(c=>c.refs.some(r=>r.kind==='node'&&view.picked.has(r.id))))menu.addItem(i=>i.setTitle('컬렉션 밖으로 이동').setIcon('folder-output').onClick(()=>{view.picked.clear();this.leaveCollections(ids);}));
  menu.addItem(i=>i.setTitle('선택 해제').onClick(()=>{view.picked.clear();this.renderAll();}));menu.showAtMouseEvent(e);
 }
 private collectionAncestors(s:CanvasState,id:string){const ids:string[]=[];let c=s.collections.find(x=>x.id===id);while(c?.parent&&!ids.includes(c.parent)){ids.push(c.parent);const parent=c.parent;c=s.collections.find(x=>x.id===parent);}return ids;}
 private collectionPath(s:CanvasState,id:string){return [...this.collectionAncestors(s,id).reverse(),id].map(x=>s.collections.find(c=>c.id===x)?.name??'');}
 editCollection(id:string,owner:object){const c=this.state()?.collections.find(c=>c.id===id),path=this.adapter.file?.path;if(!c||!path)return;this.collectionEdit={id,path,draft:c.name,owner};this.renderAll();}
 finishCollectionEdit(cancel=false){const edit=this.collectionEdit;if(!edit)return;this.collectionEdit=null;const c=this.state()?.collections.find(c=>c.id===edit.id);if(!cancel&&edit.path===this.adapter.file?.path&&c&&edit.draft.trim()&&c.name!==edit.draft.trim())this.change(s=>{s.collections.find(c=>c.id===edit.id)!.name=edit.draft.trim();});else this.renderAll();}

 // Menu sections keep Outliner items in their own group, with separators between groups.
 // addSections places these groups before Obsidian's default and "delete" groups, so delete stays last.
 // The same list is in src/card-tools.ts: whichever menu handler runs first sets the order.
 uctSections(menu:Menu){(menu as any).addSections?.(['uct-outliner','uct-card-tools']);}
 nodeMenu(menu:Menu,node:any){if(!this.adapter.canvas)return;const id=node.id;this.uctSections(menu);menu.addItem(i=>i.setTitle('Outliner에 넣기').setIcon('list-tree').setSection('uct-outliner').onClick(()=>{this.change(s=>register(s,[id]));this.showRegistered([id]);}));menu.addItem(i=>i.setTitle('Outliner에서 빼기').setSection('uct-outliner').onClick(()=>this.askRemove([id])));this.collectionMenu(menu,()=>[id]);}
 selectionMenu(menu:Menu){this.uctSections(menu);menu.addItem(i=>i.setTitle('Outliner에 넣기').setSection('uct-outliner').onClick(()=>this.registerSelected()));this.collectionMenu(menu,()=>this.adapter.selection());}
 // One item whose submenu lists the collections, instead of one item per collection.
 collectionMenu(menu:Menu,targets:()=>string[]){const collections=this.state()?.collections??[];if(!collections.length)return;menu.addItem(i=>{i.setTitle('Outliner 등록 후 Collection에 추가').setSection('uct-outliner');const sub:Menu=(i as any).setSubmenu();for(const c of collections)sub.addItem(j=>j.setTitle(c.name).onClick(()=>{const ids=targets();this.addToCollection(c.id,ids);this.showRegistered(ids);}));});}
 /** Opens the way to items that were just registered and marks them, in the sidebar when it is in view, otherwise in a Remote that closes again. */
 private showRegistered(ids:string[]){
  const full=this.document(),s=this.state();if(!full||!s||!ids.length)return;
  const doc=withoutPortals(full),listed=ids.filter(id=>doc.nodes.some(n=>n.id===id)&&(s.registered.includes(id)||alwaysListed(doc.nodes.find(n=>n.id===id)!)));
  if(!listed.length){if(ids.some(id=>full.nodes.find(n=>n.id===id)?.canvasPortalRef))new Notice('등록했습니다. 포탈은 Outliner의 포탈 보기에 표시됩니다.');return;}
  const sidebar=this.app.workspace.getLeavesOfType(VIEW).map(leaf=>leaf.view).find((view):view is OutlinerView=>view instanceof OutlinerView&&view.contentEl.isShown());
  let views:(OutlinerView|Remote)[]=sidebar?[sidebar]:[...this.remotes];
  if(!views.length){const remote=new Remote(this);remote.openBriefly();views=[remote];}
  const open=pathTo(doc,s,listed);
  for(const view of views){
   view.portals=false;view.query='';view.picked.clear();const filter=this.filterFor(view);filter.types=new Set(listFormats.map(x=>x[0]));filter.labels=new Set();
   for(const id of open)view.expanded.add(id);view.fresh=new Set(listed);view.render();if(view instanceof Remote)view.closeLater();
   const rows=[...view.contentEl.querySelectorAll<HTMLElement>('.co-row.is-fresh')];rows[0]?.scrollIntoView({block:'nearest'});
   const shown=view.fresh;window.setTimeout(()=>{if(view.fresh!==shown)return;view.fresh=new Set();for(const row of view.contentEl.querySelectorAll('.co-row.is-fresh'))row.removeClass('is-fresh');},FRESH_MS);
  }
 }
 private addToCollection(collection:string,ids:string[]){const doc=this.document(),s=this.state();if(!doc||!s)return;const {free,grouped}=this.splitGrouped(doc,s,ids);
  if(free.length)this.change(s=>this.addItems(s,doc,collection,free));
  this.noticeGrouped(grouped);}
 private splitGrouped(doc:CanvasDocument,s:CanvasState,ids:string[]){const {parents}=hierarchy(doc,s),free=ids.filter(id=>!parents.get(id));return {free,grouped:ids.length-free.length};}
 private addItems(s:CanvasState,doc:CanvasDocument,collection:string,ids:string[]){register(s,ids.filter(id=>doc.nodes.find(n=>n.id===id)?.type!=='group'));for(const id of ids)addRef(s,collection,id);}
 private noticeGrouped(grouped:number){if(grouped)new Notice(`그룹 안에 있는 ${grouped}개는 Collection에 넣지 않았습니다. 그룹 안 카드는 그 그룹 아래에만 표시됩니다.`);}
 renderIcons(doc:CanvasDocument,s:CanvasState){const registered=new Set(s.registered),eligible=new Set(doc.nodes.filter(n=>registered.has(n.id)&&n.type!=='group').map(n=>n.id));const signature=JSON.stringify([this.adapter.file?.path,this.store.settings.icons,this.store.settings.iconPosition]);if(this.iconSignature!==signature){for(const el of this.icons)el.remove();this.icons.clear();this.iconSignature=signature;}if(!this.store.settings.icons)return;
 const existing=new Set<HTMLElement>();for(const icon of this.icons){const id=icon.dataset.nodeId!,host=this.adapter.nodeElement(id);if(!eligible.has(id)||!icon.isConnected||icon.parentElement!==host){icon.remove();this.icons.delete(icon);}else existing.add(host!);}
 const added:{icon:HTMLElement;host:HTMLElement}[]=[];for(const id of eligible){const host=this.adapter.nodeElement(id);if(!host?.isConnected||existing.has(host))continue;const icon=host.createDiv({cls:'co-registration '+(this.store.settings.iconPosition==='left'?'co-left':'')});icon.dataset.nodeId=id;icon.setAttribute('aria-label','Outliner에 등록된 Item');setIcon(icon,'list-tree');this.icons.add(icon);added.push({icon,host});}
 // Batch reads after insertion, then writes: avoid a Canvas layout for every card.
 const positions=added.map(({icon,host})=>{const box=icon.getBoundingClientRect();const collides=[...host.querySelectorAll<HTMLElement>('button,.clickable-icon')].some(other=>{const r=other.getBoundingClientRect();return r.width&&r.height&&r.left<box.right&&r.right>box.left&&r.top<box.bottom&&r.bottom>box.top});return {icon,collides};});for(const {icon,collides} of positions)if(collides)icon.classList.toggle('co-left',this.store.settings.iconPosition==='right');}
 bindNameEdit(row:HTMLElement,label:HTMLElement,id:string){
 const click=row.onclick;let timer:number|undefined;row.onclick=e=>{if((e.target as HTMLElement).closest('input'))return;if(timer)window.clearTimeout(timer);timer=window.setTimeout(()=>{if(row.isConnected)click?.call(row,e);},240);};
 row.ondblclick=e=>{if((e.target as HTMLElement).closest('button,input'))return;e.preventDefault();e.stopPropagation();if(timer)window.clearTimeout(timer);const state=this.state(),path=this.adapter.file?.path;if(!state||!path)return;if(e.ctrlKey||e.metaKey||e.shiftKey)return;const value=nodeName(this.document()!.nodes.find(n=>n.id===id)!,state);
 const input=document.createElement('input');input.className='co-inline-name co-item-name';input.value=value;input.setAttribute('aria-label','표시 이름');label.replaceWith(input);row.draggable=false;let done=false;const finish=(cancel=false)=>{if(done)return;done=true;const name=input.value.trim();input.remove();if(!cancel&&name&&this.adapter.file?.path===path)this.change(s=>{if(s.meta[id])s.meta[id].name=name;});else this.renderAll();};input.onclick=e=>e.stopPropagation();input.ondblclick=e=>e.stopPropagation();input.onkeydown=e=>{e.stopPropagation();if(e.isComposing)return;if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();finish(e.key==='Escape');}};input.onblur=()=>finish();input.focus();input.select();};
 }
 renderOutliner(el:HTMLElement,view:ListView){if(el.querySelector('.co-item-name')===document.activeElement)return;if(this.collectionEdit?.path===this.adapter.file?.path&&el.querySelector('.co-inline-name')===document.activeElement)return;const focused=el.contains(document.activeElement)?document.activeElement?.closest<HTMLElement>('.co-row'):null,focusKey=focused&&this.rowKey(focused);el.empty();el.addClass('co-outliner');el.addClass('co-sidebar');el.tabIndex=0;const full=this.document(),doc=full&&withoutPortals(full),s=this.state(),portals=this.uctPortalTree?.()??null;el.createEl('h2',{text:view instanceof OutlinerView?'Canvas Outliner':'Remote Outliner',cls:'co-sidebar-title'});if(!doc||!s){el.createEl('p',{text:'Canvas를 열어 주세요.'});return;}
 if(view.portals&&portals){this.renderPortalView(el,view,portals);if(focusKey)this.focusRow(el,focusKey);return;}
 const controls=el.createDiv({cls:'co-controls'});controls.createSpan({text:'직접 정한 순서',cls:'co-custom-label'});const expandable=[...s.collections.map(c=>c.id),...doc.nodes.filter(n=>n.type==='group'&&!s.visionGroups?.some(a=>a.id===n.id)).map(n=>n.id)];const allOpen=expandable.length>0&&expandable.every(id=>view.expanded.has(id));const toggleAll=controls.createEl('button',{cls:'co-toggle-all',attr:{'aria-label':allOpen?'전체 접기':'전체 펴기','aria-expanded':String(allOpen)}});setIcon(toggleAll,allOpen?'chevrons-down-up':'chevrons-up-down');toggleAll.title=allOpen?'전체 접기':'전체 펴기';toggleAll.disabled=expandable.length===0;toggleAll.onclick=()=>{for(const id of expandable)allOpen?view.expanded.delete(id):view.expanded.add(id);this.renderOutliner(el,view);};const vg=controls.createEl('button',{text:'VG Vision '+(this.vision.visible?'ON':'OFF'),cls:'co-vg-outliner-toggle',attr:{'aria-pressed':String(this.vision.visible)}});vg.onclick=()=>this.vision.toggle();if(portals)this.portalToggle(controls,view);const add=controls.createEl('button',{text:'＋',attr:{'aria-label':'Collection 만들기'}});add.onclick=()=>this.makeCollection(null,view);
 const searchBox=el.createDiv({cls:'co-search-box'});{const icon=searchBox.createSpan({cls:'co-search-icon'});setIcon(icon,'search');el.insertBefore(searchBox,controls);controls.addClass('co-sidebar-controls');add.addClass('co-make-collection');add.setText('');setIcon(add.createSpan(),'plus');add.createSpan({text:'Collection 만들기'});}const input=searchBox.createEl('input',{cls:'co-search',attr:{placeholder:'Outliner 검색','aria-label':'Outliner 검색'}});input.value=view.query;input.oninput=()=>{view.query=input.value;this.renderRows(list,doc,s,view)};this.renderFilters(el,doc,view,()=>this.renderRows(list,doc,s,view));const list=el.createDiv({cls:'co-tree'});this.renderRows(list,doc,s,view);
 el.oncontextmenu=e=>{if(e.target===el||e.target===list){const m=new Menu();m.addItem(i=>i.setTitle('Collection 만들기').onClick(()=>this.makeCollection(null,view)));m.showAtMouseEvent(e)}};
  el.createDiv({cls:'co-status'});this.updateStatus(el,view);
  // Rendering replaces the rows, so give the keyboard its place back.
  if(focusKey)this.focusRow(list,focusKey);
 }
 private focusRow(el:HTMLElement,key:string){[...el.querySelectorAll<HTMLElement>('.co-row')].find(row=>this.rowKey(row)===key)?.focus({preventScroll:true});}
 private portalToggle(controls:HTMLElement,view:ListView){
  const button=controls.createEl('button',{cls:'co-portal-toggle',attr:{'aria-pressed':String(view.portals)}});setIcon(button.createSpan(),'door-open');button.createSpan({text:'포탈 보기'});
  button.onclick=()=>{view.portals=!view.portals;view.query='';view.picked.clear();this.renderAll();};
 }
 /** Every portal of the Canvas file as a tree. Double-click goes there. */
 private renderPortalView(el:HTMLElement,view:ListView,tree:PortalTree){
  const box=el.createDiv({cls:'co-search-box'});setIcon(box.createSpan({cls:'co-search-icon'}),'search');
  const input=box.createEl('input',{cls:'co-search',attr:{placeholder:'포탈 검색','aria-label':'포탈 검색'}});input.value=view.query;
  const controls=el.createDiv({cls:'co-controls co-sidebar-controls'}),fold=controls.createEl('button',{cls:'co-toggle-all'});this.portalToggle(controls,view);
  const list=el.createDiv({cls:'co-tree'});el.createDiv({cls:'co-status',text:'더블클릭하면 그 포탈로 이동합니다'});el.oncontextmenu=null;
  const targets=foldable(tree.portals);
  const draw=()=>{
   const searching=!!view.query.trim(),allOpen=targets.some(id=>!view.closedPortals.has(id)),title=allOpen?'전체 접기':'전체 펼치기';
   fold.empty();setIcon(fold,allOpen?'chevrons-down-up':'chevrons-up-down');fold.title=title;fold.setAttribute('aria-label',title);fold.setAttribute('aria-expanded',String(allOpen));fold.disabled=searching||!targets.length;
   fold.onclick=()=>{for(const id of targets)allOpen?view.closedPortals.add(id):view.closedPortals.delete(id);draw();};
   list.empty();
   if(searching){
    const found=findPortals(tree.portals,view.query);for(const portal of found)this.portalRow(list,tree,portal,0);
    if(!found.length)list.createDiv({cls:'co-search-empty',text:'일치하는 포탈이 없습니다',attr:{role:'status'}});
   }else{
    this.portalRow(list,tree,null,0);
    for(const row of portalRows(tree.portals,view.closedPortals))this.portalRow(list,tree,row,row.depth,row.hasChildren?{open:row.open,toggle:()=>{row.open?view.closedPortals.add(row.id):view.closedPortals.delete(row.id);draw();this.focusRow(list,this.portalKey(row.id));}}:undefined);
   }
   this.describeTree(list);
  };
  input.oninput=()=>{view.query=input.value;draw();};draw();
 }
 private portalKey(id:string){return ['','','','',id].join('|');}
 /** `portal` null is the Canvas itself. */
 private portalRow(list:HTMLElement,tree:PortalTree,portal:PortalItem|null,depth:number,fold?:{open:boolean;toggle:()=>void}){
  const id=portal?.id??null,here=tree.current===id,row=list.createDiv({cls:'co-row co-portal-row'+(here?' is-selected':'')});row.dataset.portalId=id??'';row.style.paddingLeft=4+depth*16+'px';row.setAttribute('aria-level',String(depth+1));
  const toggle=row.createEl('button',{text:fold?(fold.open?'⌄':'›'):'',cls:'co-expand'+(fold?'':' is-empty'),attr:{'aria-label':'포탈 펼침','aria-expanded':String(!!fold?.open)}});toggle.disabled=!fold;toggle.onclick=e=>{e.stopPropagation();fold?.toggle();};toggle.ondblclick=e=>e.stopPropagation();
  const icon=row.createSpan({cls:'co-node-icon'});setIcon(icon,portal?'door-open':'layout-dashboard');if(portal?.link)setIcon(icon.createSpan({cls:'uct-portal-chain'}),'link');
  row.createSpan({cls:'co-label',text:portal?.name??tree.file});row.createSpan({cls:here?'co-portal-here':'co-count',text:here?'현재 위치':portal?.code??'맨 위 캔버스'});
  const go=()=>{if(!here)void this.uctGoToSpace?.(id);};
  row.onclick=()=>row.focus();row.ondblclick=e=>{e.preventDefault();e.stopPropagation();go();};
  row.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();const menu=new Menu();menu.addItem(i=>i.setTitle(portal?'포탈로 이동':'맨 위 캔버스로 이동').setIcon('log-in').setDisabled(here).onClick(go));menu.showAtMouseEvent(e);};
 }
 renderFilters(el:HTMLElement,doc:CanvasDocument,view:object,changed:()=>void){
 const filter=this.filterFor(view),bar=el.createDiv({cls:'co-filter-bar'});
 const build=(kind:'types'|'labels',title:string,options:readonly (readonly string[])[])=>{
  const details=bar.createEl('details',{cls:'co-filter-picker'}),summary=details.createEl('summary');
  const caption=()=>summary.setText(title+': '+(kind==='types'?(filter.types.size===listFormats.length?'전체':filter.types.size+'개'):(filter.labels.size?[...filter.labels].join(', '):'전체')));
  const panel=details.createDiv({cls:'co-filter-options'});const search=panel.createEl('input',{attr:{type:'search',placeholder:title+' 검색','aria-label':title+' 검색'}});
  const all=panel.createEl('button',{text:'전체 보기'});all.onclick=()=>{filter[kind]=kind==='types'?new Set(listFormats.map(x=>x[0])):new Set();draw();caption();changed();};
  const list=panel.createDiv({cls:'co-filter-checks'});
  const draw=()=>{list.empty();for(const [id,name,icon] of options.filter(x=>x[1].toLocaleLowerCase().includes(search.value.toLocaleLowerCase()))){const label=list.createEl('label');const check=label.createEl('input',{type:'checkbox'});check.checked=filter[kind].has(id);check.setAttribute('aria-label',name);if(icon)setIcon(label.createSpan(),icon);label.createSpan({text:name});check.onchange=()=>{check.checked?filter[kind].add(id):filter[kind].delete(id);caption();changed();};}if(!list.childElementCount)list.createDiv({text:'표시할 항목이 없습니다.'});};
  search.oninput=draw;draw();caption();details.ontoggle=()=>{if(details.open){bar.querySelectorAll('details').forEach(d=>{if(d!==details)d.open=false;});search.focus();}};
  details.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();details.open=false;summary.focus();}});

 };
 build('types','형식',listFormats);build('labels','라벨',[...new Set(doc.nodes.map(n=>String(n.uctLabel??'').trim()).filter(Boolean))].sort().map(label=>[label,label]));
 }
 updateStatus(el:HTMLElement,view:ListView){const status=el.querySelector('.co-status');if(status)status.textContent=view.picked.size?`${view.picked.size}개 선택됨 · 우클릭해 컬렉션으로 넣기`:'Ctrl·Shift 클릭으로 여러 개 선택';}
 /** Ctrl adds or removes one item, Shift takes everything from the last one. Neither moves the Canvas. */
 private pick(el:HTMLElement,view:ListView,id:string,e:MouseEvent){
  const ids=[...new Set([...el.querySelectorAll<HTMLElement>('.co-row[data-id]')].map(row=>row.dataset.id!))],from=view.anchor?ids.indexOf(view.anchor):-1;
  if(e.shiftKey&&from>=0){const to=ids.indexOf(id);if(!e.ctrlKey&&!e.metaKey)view.picked.clear();for(const x of ids.slice(Math.min(from,to),Math.max(from,to)+1))view.picked.add(x);}
  else{if(!view.picked.size&&from>=0&&view.anchor!==id)view.picked.add(view.anchor!);if(!view.picked.delete(id))view.picked.add(id);view.anchor=id;}
  this.markPicked(el,view);
 }
 private markPicked(el:HTMLElement,view:ListView){const selection=new Set(this.adapter.selection());for(const row of el.querySelectorAll<HTMLElement>('.co-row[data-id]')){const on=view.picked.size?view.picked.has(row.dataset.id!):selection.has(row.dataset.id!);row.toggleClass('is-selected',on);row.toggleClass('is-picked',view.picked.has(row.dataset.id!));row.setAttribute('aria-selected',String(on));}if(el.parentElement)this.updateStatus(el.parentElement,view);}
 renderRows(el:HTMLElement,doc:CanvasDocument,s:CanvasState,view:ListView){el.empty();for(const id of view.picked)if(!doc.nodes.some(n=>n.id===id))view.picked.delete(id);const {parents,counts}=hierarchy(doc,s);const totals=collectionCounts(doc,s,parents);const renderTotal=(row:HTMLElement,id:string)=>{const total=totals.get(id)??{groups:0,items:0},badge=row.createSpan({cls:"co-collection-count"});badge.createSpan({text:"Group "});badge.createSpan({text:String(total.groups),cls:"co-group-number"});badge.createSpan({text:"개 · Item "});badge.createSpan({text:String(total.items),cls:"co-item-number"});badge.createSpan({text:"개"});};const selection=new Set(this.adapter.selection());const eligible=doc.nodes.filter(x=>alwaysListed(x)||s.registered.includes(x.id));const hasRefs=new Set(s.collections.flatMap(c=>c.refs.filter(x=>x.kind==='node').map(x=>x.id)));
 const filter=this.filterFor(view),filterActive=filter.types.size!==listFormats.length||filter.labels.size>0;
 const visibleIds=new Set(eligible.filter(n=>matchesFilter(this.formatOf(n,s),String(n.uctLabel??''),filter)).map(n=>n.id));
 // Preserve the original ancestors of matching rows instead of flattening filtered results.
 for(const id of [...visibleIds]){let parent=parents.get(id);const seen=new Set<string>();while(parent&&!seen.has(parent)){seen.add(parent);visibleIds.add(parent);parent=parents.get(parent);}}
 let rootDrag:any=null;let rootDrop:HTMLElement;
 const canDropRoot=(data:any)=>{if(!data)return false;if(data.kind==='collection')return !!s.collections.find(c=>c.id===data.id)?.parent;if(data.kind!=='node'||!data.from)return false;const live=this.document();return !!live?.nodes.some(n=>n.id===data.id)&&!hierarchy(live!,s).parents.get(data.id)&&s.collections.some(c=>c.id===data.from&&c.refs.some(r=>r.kind==='node'&&r.id===data.id));};
 const clearDrop=()=>document.querySelectorAll('.co-drop-before,.co-drop-after,.co-drop-inside,.co-drop-root.is-over').forEach(x=>x.removeClass('co-drop-before','co-drop-after','co-drop-inside','is-over'));const beginDrag=(data:any)=>{this.outlinerDrag=data;rootDrag=data;};const endDrag=()=>{this.outlinerDrag=null;rootDrag=null;clearDrop();el.querySelectorAll('.co-drop-before,.co-drop-after,.co-drop-inside').forEach(x=>x.removeClass('co-drop-before','co-drop-after','co-drop-inside'));document.querySelectorAll<HTMLElement>('.co-drop-root').forEach(zone=>{zone.removeClass('is-over','is-available');});};
 const dropRoot=(e:DragEvent)=>{const data=this.dragData(e)??this.outlinerDrag??rootDrag;if(!canDropRoot(data))return;e.preventDefault();e.stopPropagation();this.change(state=>{if(data.kind==='collection')moveCollection(state,data.id,null);else for(const c of state.collections)c.refs=c.refs.filter(r=>r.kind!=='node'||r.id!==data.id);});endDrag();};
 const makeNode=(n:CanvasNode,target:HTMLElement,parent:string,collection:string|null=null,groupRef=false)=>{if(!groupRef&&!visibleIds.has(n.id))return;const vision=s.visionGroups?.find(a=>a.id===n.id);let row:HTMLElement;if(vision){this.vision.renderRows(target,[vision],'');row=target.lastElementChild as HTMLElement;}else row=target.createDiv({cls:'co-row'+(selection.has(n.id)?' is-selected':'')+(view.fresh.has(n.id)?' is-fresh':'')});row.dataset.id=n.id;row.dataset.collection=collection??'';const isGroup=n.type==='group'&&!vision;const hasChildren=isGroup&&!groupRef&&eligible.some(x=>visibleIds.has(x.id)&&parents.get(x.id)===n.id&&!(x.type==='group'&&hasRefs.has(x.id)));if(!vision){const toggle=row.createEl('button',{text:hasChildren?(view.expanded.has(n.id)?'⌄':'›'):'',cls:'co-expand'+(!hasChildren?' is-empty':''),attr:{'aria-label':isGroup?'Group 펼침':'Item'}});toggle.disabled=!hasChildren;toggle.tabIndex=hasChildren?0:-1;toggle.setAttribute('aria-expanded',String(isGroup&&!groupRef&&view.expanded.has(n.id)));toggle.onclick=e=>{e.stopPropagation();view.expanded.has(n.id)?view.expanded.delete(n.id):view.expanded.add(n.id);this.renderAll()};const glyph=row.createSpan({cls:'co-node-icon'});const portal=(n as any).canvasPortalRef;const linked=portal&&(this as any).uctPortalKind?.(portal.id)==='link';glyph.setAttribute('aria-label',portal?(linked?'링크 포탈':'포탈'):'일반 항목');setIcon(glyph,portal?'door-open':isGroup?'group':'file');if(linked)setIcon(glyph.createSpan({cls:'uct-portal-chain'}),'link');const nameLabel=row.createSpan({text:nodeName(n,s),cls:'co-label'});if(n.uctLabel)row.createSpan({text:String(n.uctLabel),cls:'uct-outline-label'});if(n.uctCaption)row.createSpan({text:String(n.uctCaption),cls:'uct-outline-caption'});if(isGroup)row.createSpan({text:`등록 ${counts.get(n.id)??0}개`,cls:'co-count'});row.onclick=()=>this.adapter.select(n.id,this.store.settings.fitPadding);this.bindNameEdit(row,nameLabel,n.id);const open=row.onclick;row.onclick=e=>{if((e.target as HTMLElement).closest('input'))return;if(e.ctrlKey||e.metaKey||e.shiftKey){e.preventDefault();this.pick(el,view,n.id,e);return;}view.anchor=n.id;if(view.picked.size){view.picked.clear();this.markPicked(el,view);}open?.call(row,e as any);};row.oncontextmenu=e=>{e.preventDefault();if(view.picked.has(n.id)){this.pickedMenu(e,view);return;}const m=new Menu();m.addItem(i=>i.setTitle('표시 이름 변경').onClick(()=>new Prompt(this.app,'표시 이름',nodeName(n,s),name=>this.change(s=>s.meta[n.id].name=name)).open()));m.addItem(i=>i.setTitle('자동 이름으로 복귀').onClick(()=>this.change(s=>delete s.meta[n.id].name)));if(collection)m.addItem(i=>i.setTitle('이 Collection에서 참조 제거').onClick(()=>this.change(s=>{const c=s.collections.find(c=>c.id===collection);if(c)c.refs=c.refs.filter(r=>r.id!==n.id)})));m.addItem(i=>i.setTitle('Outliner에서 빼기').onClick(()=>this.askRemove([n.id])));m.showAtMouseEvent(e)};}
 row.draggable=true;row.ondragstart=e=>{const data={kind:'node',id:n.id,from:collection,parent};e.dataTransfer?.setData('application/canvas-outliner',JSON.stringify(data));beginDrag(data);};row.ondragend=endDrag;const validNode=(data:any)=>data?.kind==='node'&&data.id!==n.id&&data.parent===parent&&parent!=='search'&&this.store.settings.sort==='custom';const afterNode=(e:DragEvent)=>e.clientY>row.getBoundingClientRect().top+row.getBoundingClientRect().height/2;row.ondragover=e=>{e.stopPropagation();clearDrop();const data=this.outlinerDrag??rootDrag;if(parent==='root'&&canDropRoot(data)){e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect='move';row.addClass('co-drop-before');return;}if(!validNode(data)){if(e.dataTransfer)e.dataTransfer.dropEffect='none';return;}e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect='move';row.addClass(afterNode(e)?'co-drop-after':'co-drop-before');};row.ondragleave=e=>{if(!row.contains(e.relatedTarget as Node|null))row.removeClass('co-drop-before','co-drop-after');};const dropNode=(e:DragEvent,isAfter:boolean)=>{e.preventDefault();e.stopPropagation();const data=this.dragData(e)??this.outlinerDrag??rootDrag;if(parent==='root'&&canDropRoot(data)){dropRoot(e);return;}if(validNode(data)){this.change(s=>{const collection=s.collections.find(x=>x.id===parent);const ids=sorted(eligible.filter(x=>collection?collection.refs.some(r=>r.kind==='node'&&r.id===x.id):parents.get(x.id)===parents.get(n.id)),s,this.store.settings,parent).map(x=>x.id);const from=ids.indexOf(data.id);if(from>=0&&ids.includes(n.id)){ids.splice(from,1);ids.splice(ids.indexOf(n.id)+(isAfter?1:0),0,data.id);s.custom[parent]=keepHidden(ids,s.custom[parent])}})}endDrag();};row.ondrop=e=>dropNode(e,afterNode(e));
 if(isGroup&&!groupRef&&view.expanded.has(n.id)){const child=target.createDiv({cls:'co-children co-group-children'});child.dataset.groupEnd=n.id;for(const x of sorted(eligible.filter(x=>parents.get(x.id)===n.id&&!(x.type==='group'&&hasRefs.has(x.id))),s,this.store.settings,n.id))makeNode(x,child,n.id);const atEnd=(e:DragEvent)=>validNode(this.outlinerDrag??rootDrag)&&e.clientY>=child.getBoundingClientRect().bottom-18;child.addEventListener('dragover',e=>{if(!atEnd(e))return;e.preventDefault();e.stopPropagation();clearDrop();child.addClass('co-drop-after');if(e.dataTransfer)e.dataTransfer.dropEffect='move';},true);child.addEventListener('drop',e=>{if(atEnd(e))dropNode(e,true);},true);child.ondragleave=e=>{if(!child.contains(e.relatedTarget as Node|null))child.removeClass('co-drop-after');};}
 };
 const makeCollection=(c:Collection,target:HTMLElement)=>{const row=target.createDiv({cls:'co-row co-collection'});row.dataset.collectionId=c.id;row.tabIndex=0;row.onclick=()=>row.focus();row.ondblclick=e=>{if((e.target as HTMLElement).closest('button,input'))return;e.preventDefault();e.stopPropagation();this.editCollection(c.id,view);};const hasChildren=s.collections.some(x=>x.parent===c.id)||c.refs.some(r=>r.kind==='node'&&eligible.some(n=>n.id===r.id));const t=row.createEl('button',{text:hasChildren?(view.expanded.has(c.id)?'⌄':'›'):'',cls:'co-expand'+(!hasChildren?' is-empty':''),attr:{'aria-label':'Collection 펼침','aria-expanded':String(view.expanded.has(c.id))}});t.disabled=!hasChildren;t.tabIndex=hasChildren?0:-1;t.onclick=()=>{view.expanded.has(c.id)?view.expanded.delete(c.id):view.expanded.add(c.id);this.renderAll()};setIcon(row.createSpan({cls:'co-node-icon'}),'folder');if(this.collectionEdit?.owner===view&&this.collectionEdit.id===c.id&&this.collectionEdit.path===this.adapter.file?.path){const edit=this.collectionEdit;const input=row.createEl('input',{cls:'co-inline-name',value:edit.draft,attr:{'aria-label':'Collection 이름'}});input.oninput=()=>edit.draft=input.value;input.onclick=e=>e.stopPropagation();input.onkeydown=e=>{e.stopPropagation();if(e.isComposing)return;if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();this.finishCollectionEdit(e.key==='Escape');el.closest<HTMLElement>('.co-outliner')?.focus();}};input.onblur=()=>{if(this.collectionEdit===edit)this.finishCollectionEdit();};window.setTimeout(()=>{if(input.isConnected&&this.collectionEdit===edit){input.focus();input.select();}},0);}else row.createSpan({text:c.name,cls:'co-label'});row.draggable=this.collectionEdit?.id!==c.id;row.ondragstart=e=>{const data={kind:'collection',id:c.id};e.dataTransfer?.setData('application/canvas-outliner',JSON.stringify(data));beginDrag(data);};row.ondragend=endDrag;const position=(e:DragEvent)=>{const r=row.getBoundingClientRect(),y=(e.clientY-r.top)/r.height;return y<.25?'before':y>.75?'after':'inside';};const validCollection=(data:any,where:string)=>{if(!data)return false;if(data.kind==='node')return !parents.get(data.id)&&eligible.some(n=>n.id===data.id);if(data.kind!=='collection'||data.id===c.id)return false;let id=where==='inside'?c.id:c.parent;const seen=new Set<string>();while(id&&!seen.has(id)){if(id===data.id)return false;seen.add(id);id=s.collections.find(x=>x.id===id)?.parent??null;}return true;};row.ondragover=e=>{e.stopPropagation();clearDrop();const data=this.outlinerDrag??rootDrag,where=data?.kind==='collection'?position(e):'inside';if(!validCollection(data,where)){if(e.dataTransfer)e.dataTransfer.dropEffect='none';return;}e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect='move';row.addClass('co-drop-'+where);};row.ondragleave=e=>{if(!row.contains(e.relatedTarget as Node|null))row.removeClass('co-drop-before','co-drop-after','co-drop-inside');};row.ondrop=e=>{e.preventDefault();e.stopPropagation();const data=this.dragData(e)??this.outlinerDrag??rootDrag;const where=data?.kind==='collection'?position(e):'inside';if(!validCollection(data,where)){endDrag();return;}this.change(s=>{if(data.kind==='collection')placeCollection(s,data.id,c.id,where);else addRef(s,c.id,data.id,data.from,e.ctrlKey)});if(data.kind!=='collection'||where==='inside')view.expanded.add(c.id);endDrag();this.renderAll()};row.oncontextmenu=e=>{e.preventDefault();const m=new Menu();m.addItem(i=>i.setTitle('Collection 만들기').onClick(()=>this.makeCollection(c.id,view)));m.addItem(i=>i.setTitle('이름 변경').onClick(()=>this.editCollection(c.id,view)));m.addItem(i=>i.setTitle('Collection만 삭제').onClick(()=>new Confirm(this.app,'「'+c.name+'」만 삭제합니다. 안의 Collection·Group·Item은 한 단계 위로 나옵니다. Canvas 원본과 Item 등록은 유지됩니다.',()=>this.change(s=>deleteCollection(s,c.id,false))).open()));m.addItem(i=>i.setTitle('하위 Collection·참조까지 삭제').onClick(()=>new Confirm(this.app,'「'+c.name+'」와 그 안의 하위 Collection을 삭제합니다. Group·Item의 Collection 소속만 해제하며 Canvas 원본과 Item 등록은 유지됩니다.',()=>this.change(s=>deleteCollection(s,c.id,true))).open()));m.showAtMouseEvent(e)};
 renderTotal(row,c.id);
 if(view.expanded.has(c.id)){const child=target.createDiv({cls:'co-children'});for(const sub of s.collections.filter(x=>x.parent===c.id))makeCollection(sub,child);for(const n of sorted(doc.nodes.filter(x=>c.refs.some(r=>r.kind==='node'&&r.id===x.id)&&(alwaysListed(x)||s.registered.includes(x.id))),s,this.store.settings,c.id))makeNode(n,child,c.id,c.id);}
 };
 if(view.query.trim()){
 const q=view.query.trim().toLocaleLowerCase();let matches=0;
 const collectionPath=(id:string|null)=>{const names:string[]=[],seen=new Set<string>();let c=s.collections.find(x=>x.id===id);while(c&&!seen.has(c.id)){seen.add(c.id);names.unshift(c.name);c=s.collections.find(x=>x.id===c!.parent);}return names;};
 for(const c of s.collections.filter(x=>!filterActive&&matchesSearch(x.name,q))){matches++;const row=el.createDiv({cls:'co-row'});row.dataset.searchCollectionId=c.id;setIcon(row.createSpan({cls:'co-node-icon'}),'folder');row.createSpan({cls:'co-label',text:c.name});renderTotal(row,c.id);const path=collectionPath(c.parent);if(path.length)el.createDiv({cls:'co-membership',text:path.join(' → ')});row.onclick=()=>{const host=el.parentElement;view.query='';let current:Collection|undefined=c;const seen=new Set<string>();while(current&&!seen.has(current.id)){seen.add(current.id);view.expanded.add(current.id);current=s.collections.find(x=>x.id===current!.parent);}this.renderAll();window.requestAnimationFrame(()=>{const target=host?.querySelector<HTMLElement>('[data-collection-id="'+CSS.escape(c.id)+'"]');target?.scrollIntoView({block:'nearest'});target?.focus({preventScroll:true});});};}
 for(const n of eligible.filter(x=>matchesFilter(this.formatOf(x,s),String(x.uctLabel??''),filter)&&matchesSearch(nodeName(x,s)+' '+visibleText(x.text??x.file??x.url??'')+' '+(x.uctLabel??''),q))){matches++;makeNode(n,el,'search',null,true);const groupNames:string[]=[],seen=new Set<string>();let root=n.id,parent=parents.get(root);while(parent&&!seen.has(parent)){seen.add(parent);const group=doc.nodes.find(x=>x.id===parent);if(group)groupNames.unshift(nodeName(group,s));root=parent;parent=parents.get(root);}const owner=s.collections.find(c=>c.refs.some(r=>r.kind==='node'&&r.id===root));const path=[...collectionPath(owner?.id??null),...groupNames];el.createDiv({cls:'co-membership',text:path.length?path.join(' → '):'최상위'});}
 if(!matches)el.createDiv({cls:'co-search-empty',text:'일치하는 항목이 없습니다',attr:{role:'status'}});this.describeTree(el);this.markPicked(el,view);return;
 }
 for(const c of s.collections.filter(x=>!x.parent))makeCollection(c,el);for(const n of sorted(eligible.filter(x=>!parents.get(x.id)&&!hasRefs.has(x.id)),s,this.store.settings))makeNode(n,el,'root');
 rootDrop=el.createDiv({cls:'co-drop-root',text:'여기에 놓으면 Collection 밖으로 이동'});rootDrop.setText('여기에 놓으면 Collection 밖으로 이동');el.prepend(rootDrop);rootDrop.hidden=false;rootDrop.setAttribute('aria-label','Collection 밖으로 꺼내기');rootDrop.ondragover=e=>{if(canDropRoot(this.outlinerDrag??rootDrag)){e.preventDefault();e.stopPropagation();clearDrop();rootDrop.addClass('is-over');if(e.dataTransfer)e.dataTransfer.dropEffect='move';}};rootDrop.ondragleave=()=>rootDrop.removeClass('is-over');rootDrop.ondrop=dropRoot;el.ondragover=e=>{clearDrop();if(canDropRoot(this.outlinerDrag??rootDrag)){e.preventDefault();rootDrop.addClass('is-over');if(e.dataTransfer)e.dataTransfer.dropEffect='move';}};el.ondrop=dropRoot;this.describeTree(el);this.markPicked(el,view);
 }
 private rowKey(row:HTMLElement){const d=row.dataset;return [d.id,d.collection,d.collectionId,d.searchCollectionId,...(d.portalId===undefined?[]:[d.portalId])].join('|');}
 private describeTree(tree:HTMLElement){tree.setAttribute('role','tree');tree.setAttribute('aria-label','Outliner 목록');
  for(const child of tree.querySelectorAll('.co-children'))child.setAttribute('role','group');
  for(const row of tree.querySelectorAll<HTMLElement>('.co-row')){row.tabIndex=0;row.setAttribute('role','treeitem');row.setAttribute('aria-selected',String(row.hasClass('is-selected')));const toggle=row.querySelector<HTMLButtonElement>('.co-expand');if(toggle){toggle.tabIndex=-1;if(!toggle.disabled)row.setAttribute('aria-expanded',toggle.getAttribute('aria-expanded')??'false');}}
  tree.onkeydown=e=>this.treeKey(e,tree);}
 /** Everything a row does with the mouse: move, open and close, show on the Canvas, rename. The menu key opens the same menu as a right-click. */
 private treeKey(e:KeyboardEvent,tree:HTMLElement){const row=e.target as HTMLElement;if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||!row.matches('.co-row'))return;
  const rows=[...tree.querySelectorAll<HTMLElement>('.co-row')],at=rows.indexOf(row),toggle=row.querySelector<HTMLButtonElement>('.co-expand:not(:disabled)'),open=toggle?.getAttribute('aria-expanded')==='true';
  const actions:Record<string,()=>void>={ArrowDown:()=>rows[at+1]?.focus(),ArrowUp:()=>rows[at-1]?.focus(),Home:()=>rows[0].focus(),End:()=>rows[rows.length-1].focus(),
   ArrowRight:()=>{if(!open)toggle?.click();},ArrowLeft:()=>{if(open)toggle?.click();},Enter:()=>row.dataset.portalId!==undefined?void row.dispatchEvent(new MouseEvent('dblclick')):row.dataset.collectionId?toggle?.click():row.click(),F2:()=>row.dataset.portalId===undefined&&void row.dispatchEvent(new MouseEvent('dblclick'))};
  const action=actions[e.key];if(!action)return;e.preventDefault();e.stopPropagation();action();}
 dragData(e:DragEvent):any{try{return JSON.parse(e.dataTransfer?.getData('application/canvas-outliner')??'')}catch{return null}}
 async jumpToLine(id:string,line:number,query:string,fullText:string){
  const canvasNode=this.adapter.node(id);if(canvasNode&&!canvasNode.initialized){canvasNode.initialize?.();canvasNode.render?.();canvasNode.mountContent?.();}
  const delay=(ms:number)=>new Promise<void>(resolve=>window.setTimeout(resolve,ms));let renderer:any,child:any;
  for(let i=0;i<12;i++){child=this.adapter.node(id)?.child;renderer=child?.previewMode?.renderer??child?.markdownRenderer??child?.renderer;if(renderer?.sections?.length)break;await delay(80);}
  if(!renderer?.sections?.length)throw Error('Markdown renderer unavailable');
  const text=String(renderer.text??renderer.lastText??'');let base=0;if(text!==fullText){const offset=fullText.indexOf(text);if(offset<0)throw Error('Cannot map source lines to embedded section');base=fullText.slice(0,offset).split('\n').length-1;}
  const local=line-1-base;const section=renderer.sections.find((s:any)=>s.start?.line<=local&&s.end?.line>=local);if(!section)throw Error('Source line not rendered in this embed');
  renderer.showSection?.(section);renderer.applyScrollSection?.(section);renderer.updateVirtualDisplay?.();await delay(80);
  const el=section.el as HTMLElement;if(!el?.isConnected)throw Error('Section not mounted');
  // CSS Highlights decorate DOM ranges without wrapping or changing Markdown content.
  const sourceBefore=fullText.split('\n').slice(base+section.start.line,line-1).join('\n').toLocaleLowerCase();let earlier=0,offset=0;while(query.length&&(offset=sourceBefore.indexOf(query.toLocaleLowerCase(),offset))>=0){earlier++;offset+=query.length;}
  const owner=el.ownerDocument,win=owner.defaultView!;const ranges:Range[]=[];const walker=owner.createTreeWalker(el,NodeFilter.SHOW_TEXT);let node:Node|null;let occurrence=0;while((node=walker.nextNode())){const text=node.textContent??'';let index=text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());while(index>=0&&query.length){if(occurrence++===earlier){const range=owner.createRange();range.setStart(node,index);range.setEnd(node,index+query.length);ranges.push(range);}index=text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase(),index+query.length);}}
  if(ranges.length){const scroller=renderer.previewEl as HTMLElement;const target=ranges[0].getBoundingClientRect(),box=scroller.getBoundingClientRect(),scale=box.height/(scroller.clientHeight||box.height);if(scale>0)scroller.scrollTop+=Math.max(0,(target.top-box.top)/scale-scroller.clientHeight*.35);}
  const css=(win as any).CSS;if(css?.highlights&&(win as any).Highlight&&ranges.length){css.highlights.set('canvas-outliner-search',new (win as any).Highlight(...ranges));let style:HTMLStyleElement|null=null;if(owner!==document){style=owner.createEl('style');style.textContent='::highlight(canvas-outliner-search){background-color:var(--text-highlight-bg, #f4cc61);color:#171717}';owner.head.append(style);}win.setTimeout(()=>{css.highlights.delete('canvas-outliner-search');style?.remove()},1800);}else{el.addClass('co-search-highlight');win.setTimeout(()=>el.removeClass('co-search-highlight'),1800);}
 }
}
class OutlinerSettings extends PluginSettingTab {constructor(readonly plugin:CanvasOutliner){super(plugin.app,plugin)}display(){const el=this.containerEl;el.empty();el.createEl('h2',{text:'Canvas Outliner'});new Setting(el).setName('등록 아이콘').addToggle(t=>t.setValue(this.plugin.store.settings.icons).onChange(v=>{this.plugin.store.settings.icons=v;this.plugin.save();void this.plugin.refresh()}));new Setting(el).setName('등록 아이콘 위치').addDropdown(d=>d.addOptions({right:'우측 상단',left:'좌측 상단'}).setValue(this.plugin.store.settings.iconPosition).onChange(v=>{this.plugin.store.settings.iconPosition=v as 'left'|'right';this.plugin.save()}));new Setting(el).setName('Fit 여백').addText(t=>t.setValue(String(this.plugin.store.settings.fitPadding)).onChange(v=>{const n=Number(v);if(Number.isFinite(n)&&n>=0){this.plugin.store.settings.fitPadding=n;this.plugin.save()}}));el.createEl('h3',{text:'검색 · 단축키'});new Setting(el).setName('Canvas Search 기본 방식').addDropdown(d=>d.addOptions({all:'전체',text:'기본 텍스트',heading:'Heading',line:'Line'}).setValue(this.plugin.store.settings.searchMode).onChange(v=>{this.plugin.store.settings.searchMode=v as any;this.plugin.save()}));new Setting(el).setName('Heading 단계').addDropdown(d=>d.addOptions({'1':'H1','2':'H2','3':'H3','4':'H4','5':'H5','6':'H6'}).setValue(String(this.plugin.store.settings.heading)).onChange(v=>{this.plugin.store.settings.heading=Number(v);this.plugin.save()}));new Setting(el).setName('단축키').setDesc('Obsidian 단축키 설정에서 “UCT Outliner”를 검색해 지정합니다.').addButton(b=>b.setButtonText('단축키 설정 열기').onClick(()=>{(this.app as any).setting.open();(this.app as any).setting.openTabById('hotkeys')}));}}
