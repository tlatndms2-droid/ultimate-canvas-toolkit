import {paletteSettings} from './performance';
import {queueJsonWrite} from './json-write';
import {Plugin,PluginSettingTab,Setting,TFile,TFolder,Notice,normalizePath} from 'obsidian';
import {promises as fs} from 'node:fs';
import {join} from 'node:path';
import {emptyLibrary,mergeUnclassified,migratePalette,removeSource,renameSource,validateLibrary,type LibraryData} from './library';
import {MetadataEditor} from './metadata-editor';
import {repairPortalPresentation} from './item-kind';
import {UctMini} from './mini';
import {collectSelection} from './snapshot';
import {collectNeedsChoice,showCollectChoice,type CollectMode} from './collect-choice';
import {MiniPlacement} from './placement';
import {registerCardTools} from './card-tools';
import {holdCanvasKeys} from './typing-scope';
import {CanvasOptionStore} from './canvas-options';
import {renderCanvasOptions} from './canvas-options-settings';
import {registerNewCards} from './new-cards';
import {registerTextTool,type TextTool} from './text-tool';
import {registerCardFont} from './card-font';
import {CompositionMode} from './composition';
import {MediaPreview} from './media';
import {CanvasRuntime} from './canvas-runtime';

const Portal=require('../vendor/portal/src/main.cjs');
const Outliner=require('../vendor/outliner/src/main').default;
const Mindmap=require('../vendor/mindmap/src/main').default;
const Pdf=require('../vendor/pdf/src/main').default;
const Palette=require('../vendor/palette/src/main').default;
const Editor=require('../vendor/visibility/src/main').default;
const ImageCopy=require('../vendor/image-copy/src/main').default;

export default class UctPlugin extends Plugin {
  canvasRuntime!:CanvasRuntime;
  composition!:CompositionMode;media!:MediaPreview;cardFont!:ReturnType<typeof registerCardFont>;options!:CanvasOptionStore;textTool!:TextTool;
  previewWindows=new Set<{close:()=>void}>();modules:Record<string,any>={};tabs:{name:string;tab:any}[]=[];library:LibraryData=emptyLibrary();metadataEditor!:MetadataEditor;mini!:UctMini;placement!:MiniPlacement;private queues=new Map<string,Promise<void>>();private savedLibraryJSON?:string;private stopped=false;private lastSpace='';private legacyPalette:any;
  get palette():any{return this.modules.palette;}
  get portal():any{return this.modules.portal;}
  get basePath():string{return (this.app.vault.adapter as any).getBasePath();}
  get rootDir():string{return this.manifest.dir??normalizePath(this.app.vault.configDir+'/plugins/'+this.manifest.id);}
  async readJSON(relative:string,fallback:any=null):Promise<any>{try{return JSON.parse(await fs.readFile(join(this.basePath,relative),'utf8'));}catch(e:any){if(e.code==='ENOENT')return fallback;throw e;}}
  writeJSON(relative:string,data:any):Promise<void>{const raw=JSON.stringify(data,null,2),library=relative===this.rootDir+'/library.json',palette=relative===this.rootDir+'/modules/palette/data.json';if(library&&this.libraryError)return Promise.reject(Error(this.libraryError));const write=queueJsonWrite(this.queues,relative,join(this.basePath,relative),raw,library||palette);return library?write.then(()=>{this.savedLibraryJSON=raw;}):write;}
  /** Bumped on every save so Mini can tell it is stale without turning the whole 50MB+ library into text. */
  libraryRevision=0;
  /** Set when library.json could not be read. Nothing may write that file then, or the damaged original would be replaced by an empty library. */
  libraryError:string|null=null;
  // A write cut off by closing Obsidian leaves library.json.<id>.tmp behind (13~55MB each) and nothing
  // else ever removes it. Clear ones older than a minute so a write in progress is never touched.
  async removeStaleTemps(){const dir=join(this.basePath,this.rootDir);try{for(const name of await fs.readdir(dir)){if(!/^library.json.[0-9a-f-]{36}.tmp$/.test(name))continue;const full=join(dir,name);if(Date.now()-(await fs.stat(full)).mtimeMs>60000)await fs.rm(full,{force:true});}}catch(error){console.warn('UCT: could not clear leftover library temp files',error);}}
  async saveLibrary(){this.libraryRevision++;this.bindLibrary();const before=this.savedLibraryJSON;await this.writeJSON(this.rootDir+'/library.json',this.library);if(before!==this.savedLibraryJSON&&!this.stopped)this.mini?.refresh();}
  /** For actions nobody awaits: a failed save must still reach the user. */
  async saveLibraryOrWarn(){try{await this.saveLibrary();}catch(error){console.error('UCT library save',error);new Notice(this.libraryError??'Mini 보관함을 저장하지 못했습니다. 방금 바꾼 내용이 다음 실행 때 사라질 수 있습니다.');}}
  /** Window size and open state only; there is nothing to keep while the library file is unreadable. */
  async saveLibraryView(){if(!this.libraryError)await this.writeJSON(this.rootDir+'/library.json',this.library).catch(error=>console.error('UCT library view',error));}
  /** A damaged library stops only Mini. The other features load as usual. */
  private async loadLibrary(){try{const persisted=await this.readJSON(this.rootDir+'/library.json');if(persisted){mergeUnclassified(persisted);validateLibrary(persisted);this.library={...emptyLibrary(),...persisted,ui:{...emptyLibrary().ui,...persisted.ui}};}}catch(error){console.error('UCT library load',error);this.libraryError='Mini 보관함 파일(library.json)을 읽지 못해 Mini를 저장하지 않는 상태로 열었습니다. 파일은 그대로 두었습니다. UCT를 끄고 '+this.rootDir+'/library.json을 다른 이름으로 바꾼 뒤 다시 켜면 빈 보관함으로 시작하며, Mini의 “백업 → 백업에서 복구”로 자료를 되살릴 수 있습니다.';new Notice(this.libraryError,15000);}}
  async flushPalette(){const palette=this.palette;if(palette.store.saveTimer!==null)window.clearTimeout(palette.store.saveTimer);palette.store.saveTimer=null;const settingsOnly=palette.store.settingsOnly;palette.store.settingsOnly=true;const data=paletteSettings(palette.store.data);await palette.saveData(data);if(!settingsOnly&&!this.libraryError)await this.saveLibrary();}
  bindLibrary(){if(this.palette){this.palette.store.data.items=this.library.items;this.palette.store.data.pendingItemIds=Object.values(this.library.items).filter(i=>i.folderId===null).map(i=>i.id);}}
  session(view?:any):any{return this.canvasRuntime.session(view);}
  canvasView():any {return this.canvasRuntime.current();}
  spaceKey(path?:string,view?:any):string {return this.canvasRuntime.key(path,view);}
  // Media Extended draws videos inside a shadow root, which querySelector does not enter, so Space did nothing.
  cardMedia(root:ParentNode|null|undefined):HTMLMediaElement|null{if(!root)return null;const direct=root.querySelector('video,audio') as HTMLMediaElement|null;if(direct)return direct;for(const el of Array.from(root.querySelectorAll('*'))){const shadow=(el as HTMLElement).shadowRoot;if(shadow){const found=this.cardMedia(shadow);if(found)return found;}}return null;}
  closeQuickTextEditors(canvas:any){const manager=this.modules.editor?.editorManager;if(!manager)return;for(const editor of [...manager.editors.values()] as any[]){if(editor.target.kind!=='text'||editor.target.node.canvas!==canvas)continue;const text=editor.editor?.getText();if(typeof text==='string'&&text!==editor.lastText){if(editor.adapter.isDeleted(editor.target.node)){editor.adapter.createTextCopy(editor.target.node,text);new Notice('편집하던 카드가 삭제되어 쓰던 글을 새 카드로 저장했습니다.');}else editor.adapter.updateTextNode(editor.target.node,text);editor.lastText=text;}void editor.close(false);}}
  metadata(path:string,id:string,targetView?:any):any {const view=targetView??this.canvasView(),session=this.session(view);return this.palette?.store?.data.canvasNodeMetadata[this.spaceKey(path,view)]?.[id]??(session?.v.file?.path===path?session.root.uctNodeMetadata?.[session.current??'root']?.[id]??session.v.canvas?.nodes?.get(id)?.getData?.().uctMetadata:undefined);}
  async onload(){
    // Canvas tabs can finish restoring while the integrated modules load.
    const startupLayout=this.app.workspace.layoutReady?Promise.resolve(null):this.readJSON(this.app.vault.configDir+'/workspace.json').catch(()=>null);
    this.canvasRuntime=new CanvasRuntime(this.app.workspace,()=>this.portal?.sessions,()=>this.modules.outliner?.adapter?.view);
    this.canvasRuntime.sync();this.register(()=>this.canvasRuntime.dispose());
    this.register(this.canvasRuntime.subscribe(change=>{
      if(this.stopped)return;const out=this.modules.outliner;
      if(out?.adapter?.view===change.view){if(change.kinds.has('space')){out.lastDoc='';out.lastSelection='';}void out.refresh();}
      this.palette?.canvasMetadata.refreshSoon();
      if(change.kinds.has('space')||change.kinds.has('graph'))this.modules.pdf?.scan();
      this.addCaptionButtons(change.view,change.kinds.has('space')||change.kinds.has('graph')?undefined:change.ids);
    }));
    await this.loadLibrary();
    this.savedLibraryJSON=JSON.stringify(this.library,null,2);
    void this.removeStaleTemps();
    this.metadataEditor=new MetadataEditor(this);this.mini=new UctMini(this);this.placement=new MiniPlacement(this);
    // Root capture handlers claim only their node types. Original Portal,
    // Mindmap media and PDF handlers retain their own protected scopes.
    this.registerDomEvent(window,'keydown',(e:KeyboardEvent)=>this.key(e),true);
    const initialLayout=await startupLayout;
    await this.loadFeature('portal',Portal,'canvas-portal',(module:any)=>{module.uctInitialLayout=initialLayout;});
    this.portal.uctCanvasViews=()=>this.canvasRuntime.all();
    const capture=this.portal.capture.bind(this.portal);this.portal.capture=(session:any)=>{const result=capture(session);const capturedPath=session.v.file?.path??session.path;if(this.palette&&capturedPath)for(const [space,graph] of [['root',session.root],...Object.entries(session.root.canvasPortal?.portals??{}).map(([id,p]:[string,any])=>[id,p.graph])] as [string,any][]){const key=space==='root'?capturedPath:capturedPath+'#uct-portal:'+space;for(const node of graph.nodes??[]){const meta=this.palette.store.data.canvasNodeMetadata[key]?.[node.id];if(meta)node.uctMetadata=structuredClone(meta);}}return result;};
    const show=this.portal.show.bind(this.portal);this.portal.show=(session:any,data:any,...rest:any[])=>{if(this.palette){const key=session.current?session.v.file.path+'#uct-portal:'+session.current:session.v.file.path;let changed=false;for(const node of data.nodes??[]){const meta=node.uctMetadata,existing=this.palette.store.data.canvasNodeMetadata[key]?.[node.id];if(meta&&(!existing||meta.modifiedAt>existing.modifiedAt)){this.palette.store.setMetadataRecord(key,node.id,meta,meta.modifiedAt??Date.now());changed=true;}}if(changed)this.palette.store.changed();}const result=show(session,data,...rest);queueMicrotask(()=>this.spaceChanged());return result;};
    await this.loadFeature('outliner',Outliner,'canvas-outliner',(module:any)=>{module.uctSpaceKey=(p:string)=>this.spaceKey(p,module.adapter?.view);module.uctBeforeSave=()=>this.placement.whenIdle();});
    await this.loadFeature('mindmap',Mindmap,'canvas-mindmap',(module:any)=>{module.uctSpaceKey=(p:string,v:any)=>this.spaceKey(p,v);module.uctActiveCanvas=()=>this.canvasRuntime.active()?.canvas??null;});
    await this.loadFeature('pdf',Pdf,'canvas-pdf-viewcard');
    this.modules.pdf.uctSpaceKey=(path:string,view:any)=>this.spaceKey(path,view);
    this.modules.pdf.uctCanvasViews=()=>this.canvasRuntime.all();
    await this.loadFeature('editor',Editor,'canvas-visibility');
    this.modules.editor.settings.closeEditorOnOutsideClick=false;
    this.composition=new CompositionMode(this);await this.composition.load();this.media=new MediaPreview(this);this.media.install();
    this.addCommand({id:'composition-open',name:'컴포지션 모드 전환',hotkeys:[{modifiers:['Ctrl','Shift'],key:'Enter'}],callback:()=>void this.composition.toggle()});
    this.modules.editor.editorManager.getEditorKey=(target:any)=>this.spaceKey(target.canvasPath)+'\0'+target.node.id;
    // Entering or leaving a portal swaps the Canvas cards. A quick editor left open kept writing to the
    // old card, so text typed after the switch vanished. Save and close it before the portal switches.
    const portalFlush=this.modules.portal.flushEditors.bind(this.modules.portal);
    this.modules.portal.flushEditors=(s:any)=>{this.closeQuickTextEditors(s.c);return portalFlush(s);};
    await this.loadFeature('image-copy',ImageCopy,'canvas-image-copy');
    await this.loadFeature('palette',Palette,'canvas-palette',(module:any)=>{
      module.miniPalette=this.mini;
      module.collectCanvasSelection=(anchor?:HTMLElement)=>this.collectFromButton(anchor);module.cutCanvasSelection=()=>this.collect(true);
      module.syncPaletteItemToCanvas=async()=>{};
      module.handleVaultRename=async(file:any,oldPath:string)=>{renameSource(this.library,oldPath,file.path);const records=module.store.data.canvasNodeMetadata;for(const key of Object.keys(records)){if(key===oldPath||key.startsWith(oldPath+'#uct-portal:')||key.startsWith(oldPath+'/')){records[file.path+key.slice(oldPath.length)]=records[key];delete records[key];}}module.store.changed();if(!this.libraryError)await this.saveLibrary();};
      module.store.reconcileDeletedFile=(path:string,folder:boolean)=>{if(this.libraryError)return;removeSource(this.library,path,folder);void this.saveLibraryOrWarn();};
    });
    if(!this.libraryError)migratePalette(this.library,this.legacyPalette??this.palette.store.data);for(const item of Object.values(this.library.items))repairPortalPresentation(item);this.bindLibrary();
    const palette=this.palette;
    palette.canvas.openContexts=()=>this.canvasRuntime.all().map(view=>({file:view.file,view,runtime:view.canvas}));
    palette.canvas.contextForTarget=(target:EventTarget|null)=>{if(!(target instanceof Node))return null;const view=this.canvasRuntime.target(target);return view?{file:view.file,view,runtime:view.canvas}:null;};
    palette.store.flush=()=>this.flushPalette();
    palette.store.getCanvasNodeMetadata=(path:string,id:string,view?:any)=>{const meta=this.metadata(path,id,view);return meta?{...meta,tags:[]}:undefined;};
    palette.store.setCanvasNodeMetadata=(path:string,id:string,meta:any)=>{const view=this.canvasView();palette.store.setMetadataRecord(this.spaceKey(path,view),id,{...meta,tags:[]},Date.now());palette.store.changed();this.canvasRuntime.changed(view,'metadata',[id]);};
    // Mini snapshots never participate in the old source-to-Palette sync graph.
    palette.store.linkedCanvasNodes=()=>[];
    palette.store.addPending=(item:any)=>{item.folderId=null;item.tags=[];this.library.items[item.id]=item;void this.saveLibraryOrWarn();};
    // "Export highlights → Mini" used the old store path, which left out folderId. Such items were
    // invisible in Collect and failed the library check on the next start, so Mini items go through here.
    palette.store.collectCanvasItems=(items:any[])=>{const ids:string[]=[];for(const captured of items){const item=palette.store.existingCollectedItem?.(captured)??captured;if(!this.library.items[item.id]){item.folderId=null;item.tags=Array.isArray(item.tags)?item.tags:[];this.library.items[item.id]=item;}if(!ids.includes(item.id))ids.push(item.id);}void this.saveLibraryOrWarn();return ids;};
    this.modules.outliner.uctPortalKind=(id:string)=>this.session(this.modules.outliner.adapter.view)?.root?.canvasPortal?.portals?.[id]?.type;
    palette.uctEditLabel=(path:string,id:string)=>{const view=this.app.workspace.getLeavesOfType('canvas').map(l=>l.view as any).find(v=>v.file?.path===path&&v.canvas.nodes.has(id));if(view)this.metadataEditor.label(view,view.canvas.nodes.get(id),true);};
    palette.uctEditCaption=(path:string,id:string)=>{const view=this.app.workspace.getLeavesOfType('canvas').map(l=>l.view as any).find(v=>v.file?.path===path&&v.canvas.nodes.has(id));if(view)this.editCaption(id,view);};
    palette.editCanvasNodesMetadata=(nodes:any[])=>{const view=this.canvasView();if(nodes[0])this.metadataEditor.label(view,nodes[0]);};
    // An empty stand-in library would make unfinished placements look settled and drop their recovery records.
    if(!this.libraryError)await this.placement.initialize();
    this.enrichOutliner();
    this.addSettingTab(new UctSettings(this.app,this));
    registerCardTools(this);
    this.options=new CanvasOptionStore(this);await this.options.load();
    this.textTool=registerTextTool(this);
    // Text keeps the zoom it was made at, so its size looks the same while typing and after.
    this.modules.mindmap.uctKeepView=(node:any)=>this.textTool.owns(node);
    this.cardFont=registerCardFont(this);
    registerNewCards(this);
    this.addCommand({id:'mini-toggle',name:'Mini Palette 열기/닫기',callback:()=>this.mini.toggle()});
    this.addCommand({id:'create-label',name:'선택 카드 라벨 생성',hotkeys:[{modifiers:['Alt'],key:'l'}],checkCallback:(checking)=>{if(!this.canMetadata())return false;if(!checking)this.editLabel();return true;}});
    this.addCommand({id:'create-caption',name:'선택 카드 아래 캡션 생성',hotkeys:[{modifiers:['Alt'],key:'c'}],checkCallback:(checking)=>{if(!this.canMetadata())return false;if(!checking)this.editCaption();return true;}});
    // Closing the window right after an edit would otherwise drop the library save that is still waiting on its timer.
    this.registerEvent(this.app.workspace.on('quit',(tasks:any)=>tasks.add(()=>this.flushPendingSaves())));
    this.registerEvent(this.app.workspace.on('active-leaf-change',leaf=>{this.canvasRuntime.activate(leaf);this.spaceChanged();}));
    this.registerEvent(this.app.workspace.on('file-open',()=>{this.canvasRuntime.sync();this.spaceChanged();this.scheduleCaptionButtons();}));
    this.registerEvent(this.app.workspace.on('layout-change',()=>{this.canvasRuntime.sync();this.scheduleCaptionButtons();this.spaceChanged();}));
    const observer=new MutationObserver(records=>{if(records.some(record=>{
      const target=record.target as Element;
      if(target.closest?.('.uct-mini,.modal-container'))return false;
      // Palette, settings and Outliner mutations cannot change Canvas captions.
      if(target.closest?.('.canvas-node'))return [...record.addedNodes,...record.removedNodes].some(n=>!(n instanceof Element&&n.matches('.uct-caption-add')));
      return [...record.addedNodes].some(n=>n instanceof Element&&!n.matches('.uct-mini,.modal-container')&&(n.matches('.canvas-node')||!!n.querySelector('.canvas-node')));
    }))this.scheduleCaptionButtons();});observer.observe(this.app.workspace.containerEl,{childList:true,subtree:true});this.register(()=>observer.disconnect());
    this.app.workspace.onLayoutReady(()=>{this.canvasRuntime.sync();this.spaceChanged();this.addCaptionButtons();});
    if(!this.libraryError)await this.saveLibrary();
  }
  private async loadFeature(name:string,Constructor:any,oldId:string,configure?:(module:any)=>void){
    const dir=this.rootDir+'/modules/'+name;await fs.mkdir(join(this.basePath,dir),{recursive:true});
    const file=dir+'/data.json';if(!(await fs.stat(join(this.basePath,file)).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;}))){const old=await this.readJSON(this.app.vault.configDir+'/plugins/'+oldId+'/data.json');if(old)await this.writeJSON(file,old);}
    const module=new Constructor(this.app,{...this.manifest,id:this.manifest.id+'-'+name,name:'UCT · '+moduleNames[name],dir});this.modules[name]=module;
    module.loadData=async()=>{const value=await this.readJSON(file);if(name==='palette')this.legacyPalette=value;return value;};module.saveData=(data:any)=>this.writeJSON(file,data);
    module.addSettingTab=(tab:any)=>{if(name!=='palette'&&name!=='editor')this.tabs.push({name,tab});};
    configure?.(module);
    const original=module.onload.bind(module);let resolve!:()=>void,reject!:(error:any)=>void;const ready=new Promise<void>((yes,no)=>{resolve=yes;reject=no;});module.onload=()=>{Promise.resolve().then(original).then(resolve,reject);};this.addChild(module);await ready;
  }
  private enrichOutliner(){const out=this.modules.outliner;const original=out.document.bind(out);out.document=()=>this.canvasRuntime.read(out,out.adapter.view,()=>{const doc=original();if(!doc)return doc;
    // Resolve the Canvas space once per document, not once per node.
    // Each workspace lookup can traverse leaves and trigger native view work.
    const view=out.adapter.view,path=out.adapter.file?.path,session=this.session(view);
    const inSpace=session?.v.file?.path===path;
    const key=inSpace&&session.current?path+'#uct-portal:'+session.current:path;
    const records=this.palette?.store?.data.canvasNodeMetadata[key];
    const fallback=inSpace?session.root.uctNodeMetadata?.[session.current??'root']:undefined;
    return {...doc,nodes:doc.nodes.filter((n:any)=>n.canvasPortalRef?.role!=='exit').map((n:any)=>{const meta=records?.[n.id]??fallback?.[n.id]??n.uctMetadata;return {...n,uctLabel:meta?.label??'',uctCaption:meta?.caption??''};})};});
    const render=out.renderAll.bind(out);out.renderAll=()=>this.canvasRuntime.batch(render);
    out.uctSpaces=()=>this.portalSpaces(out.adapter.view);
    out.uctSpaceIds=()=>this.portalSpaceIds(out.adapter.view);
    out.uctPortalTree=()=>this.portalTree(out.adapter.view);
    out.uctGoToSpace=(id:string|null)=>this.goToPortalSpace(out.adapter.view,id);
  }
  /** Which cards are in the root and in each in-file portal right now. */
  portalSpaceIds(view:any):{key:string;ids:Set<string>}[]|null{
    const session=this.session(view),path=view?.file?.path;if(!session?.root||!path||session.v.file?.path!==path)return null;
    const idsOf=(graph:any)=>new Set<string>((graph?.nodes??[]).map((n:any)=>n.id));
    return [{key:path,ids:idsOf(session.root)},...Object.entries<any>(session.root.canvasPortal?.portals??{}).filter(([,p])=>p?.type!=='link'&&p?.graph).map(([id,p])=>({key:path+'#uct-portal:'+id,ids:idsOf(p.graph)}))];
  }
  /** Every portal of the open file, link portals included, for the Outliner's portal view. */
  portalTree(view:any){
    const session=this.session(view),file=view?.file;if(!session?.root||!file||session.v.file?.path!==file.path)return null;
    const plain=(name:any)=>String(name??'').replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim()||'이름 없는 포탈';
    const portals=Object.entries<any>(session.root.canvasPortal?.portals??{}).map(([id,p])=>({id,name:plain(p.name),code:String(p.displayId??''),parent:p.parentId??null,link:p.type==='link'}));
    return {file:file.basename,current:session.current??null,portals};
  }
  /** Every searchable space of the open file: the root and each in-file portal, with a readable path. */
  portalSpaces(view:any):{id:string|null;label:string;key:string;doc:any;current:boolean}[]|null{
    const session=this.session(view),path=view?.file?.path;if(!session||!path||session.v.file?.path!==path||!session.root)return null;
    const portals=session.root.canvasPortal?.portals??{},records=this.palette?.store?.data.canvasNodeMetadata??{};
    const label=(id:string|null)=>{const names:string[]=[];let at=id,guard=0;while(at&&guard++<64){const p=portals[at];if(!p)break;names.unshift(String(p.name??'').replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim()||'이름 없는 포탈');at=p.parentId??null;}return names.length?names.join(' › '):'바깥 Canvas';};
    const enrich=(id:string|null,graph:any)=>{const key=id?path+'#uct-portal:'+id:path,meta=records[key],fallback=session.root.uctNodeMetadata?.[id??'root'];
      return {key,doc:{nodes:(graph?.nodes??[]).filter((n:any)=>n.canvasPortalRef?.role!=='exit').map((n:any)=>{const {websiteContent,...rest}=n;const m=meta?.[n.id]??fallback?.[n.id]??n.uctMetadata;return {...rest,uctLabel:m?.label??'',uctCaption:m?.caption??''};}),edges:graph?.edges??[]}};};
    const spaces=[{id:null as string|null,label:label(null),...enrich(null,session.root),current:!session.current}];
    for(const [id,p] of Object.entries<any>(portals)){if(p?.type==='link'||!p?.graph)continue;spaces.push({id,label:label(id),...enrich(id,p.graph),current:session.current===id});}
    return spaces;
  }
  /** Leave and enter portals one level at a time until the target space is shown. */
  async goToPortalSpace(view:any,target:string|null):Promise<boolean>{
    const portal=this.modules.portal,session=this.session(view);if(!portal||!session)return false;
    // enter/leave ignore calls while a previous transition is still saving.
    const idle=async()=>{for(let i=0;i<200&&session.busy;i++)await new Promise(r=>window.setTimeout(r,50));return !session.busy;};
    if(!await idle())return false;
    const portals=session.root?.canvasPortal?.portals??{},chain:string[]=[];let at=target,guard=0;
    while(at&&guard++<64){if(!portals[at])return false;chain.unshift(at);at=portals[at].parentId??null;}
    guard=0;while(session.current&&!chain.includes(session.current)&&guard++<64){const before=session.current;await portal.leave(session);await idle();if(session.current===before)return false;}
    for(const id of chain.slice(session.current?chain.indexOf(session.current)+1:0)){await portal.enter(session,id);await idle();if(session.current!==id)return false;}
    return (session.current??null)===target;
  }
  private lastSpaceView:any;
  spaceChanged(){if(this.stopped)return;const view=this.canvasView(),key=this.spaceKey(undefined,view);if(key!==this.lastSpace||view!==this.lastSpaceView){this.lastSpace=key;this.lastSpaceView=view;this.placement?.cancel();this.canvasRuntime.changed(view,'space');}}
  async collect(cut:boolean,mode?:CollectMode){try{await collectSelection(this,cut,mode);if(!this.library.ui.open)this.mini.open();}catch(error){console.error('UCT collect',error);new Notice(error instanceof Error?error.message:String(error));}}
  /** Only the toolbar button passes an anchor; the command keeps its one-step behaviour. */
  collectFromButton(anchor?:HTMLElement){const nodes=[...(this.canvasView()?.canvas?.selection??[])].map((n:any)=>n.getData());if(!anchor||!collectNeedsChoice(nodes))return void this.collect(false);showCollectChoice(anchor,mode=>void this.collect(false,mode));}
  canMetadata(){const view=this.canvasView(),node=view?.canvas?.selection?.size===1?[...view.canvas.selection][0] as any:null;return !!node&&!view.canvas.readonly&&!node.isEditing&&node.getData().canvasPortalRef?.role!=='exit'&&!document.activeElement?.closest('input,textarea,[contenteditable=true],.modal');}
  editLabel(){if(!this.canMetadata())return;const view=this.canvasView(),nodes=[...view.canvas.selection];this.metadataEditor.label(view,nodes[0]);}
  editCaption(id?:string,targetView?:any){const view=targetView??this.canvasView(),space=this.spaceKey(view?.file?.path,view),node=id?view?.canvas?.nodes.get(id):[...(view?.canvas?.selection??[])][0] as any;if(!node||view.canvas.readonly)return;const old=this.metadata(view.file.path,node.id,view)??{label:'',caption:'',tags:[]};const existing=node.nodeEl.querySelector('.uct-caption-input');if(existing){existing.focus();return;}const input=node.nodeEl.createEl('textarea',{cls:'uct-caption-input',attr:{'aria-label':'캡션 입력',placeholder:'카드 아래 캡션 (Shift+Enter로 줄 바꿈)'}});input.value=old.caption??'';const opened=input.value;const fit=()=>{input.rows=Math.max(1,input.value.split('\n').length);};fit();input.addEventListener('input',fit);const releaseKeys=holdCanvasKeys(this.app);let done=false;const finish=(save:boolean)=>{if(done)return;done=true;releaseKeys();if(save&&input.value!==opened){this.palette.store.setMetadataRecord(space,node.id,{...old,tags:[],caption:input.value.trim()},Date.now());this.palette.store.changed();this.canvasRuntime.changed(view,'metadata',[node.id]);}input.remove();view.canvas.wrapperEl.focus();};input.addEventListener('keydown',(e:KeyboardEvent)=>{e.stopPropagation();if(e.isComposing)return;if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();finish(true);}if(e.key==='Escape'){e.preventDefault();finish(false);}});input.addEventListener('pointerdown',(e:Event)=>e.stopPropagation());input.addEventListener('blur',()=>finish(true));input.focus();}
  private captionQueued=false;
  scheduleCaptionButtons(){if(this.captionQueued)return;this.captionQueued=true;requestAnimationFrame(()=>{this.captionQueued=false;this.addCaptionButtons();});}
  addCaptionButtons(targetView?:any,ids?:Set<string>){if(this.stopped)return;for(const view of targetView?[targetView]:this.canvasRuntime.all()){for(const node of view.canvas?.nodes?.values()??[]){if(ids&&!ids.has(node.id))continue;const existing=node.nodeEl.querySelector(':scope > .uct-caption-add');if(existing)(existing as HTMLElement).hidden=!!this.metadata(view.file.path,node.id,view)?.caption;
if(existing||node.getData().canvasPortalRef?.role==='exit')continue;const button=node.nodeEl.createEl('button',{cls:'uct-caption-add',text:'+',attr:{'aria-label':'카드 아래 캡션 추가'}});button.hidden=!!this.metadata(view.file.path,node.id,view)?.caption;button.addEventListener('pointerdown',(e:PointerEvent)=>{e.preventDefault();e.stopPropagation();});button.addEventListener('click',(e:MouseEvent)=>{e.stopPropagation();this.editCaption(node.id,view);});}}}
  /** The window handler claims a default key only while the user has not reassigned it. It exists because Obsidian matches letters, which Korean input changes. */
  usesDefaultHotkey(command:string):boolean{return (this.app as any).hotkeyManager?.getHotkeys?.(this.manifest.id+':'+command)===undefined;}
  private key(event:KeyboardEvent){if(this.composition?.opened){this.composition.handleKey(event);return;}if(this.metadataEditor?.handleKey(event))return;if(event.isComposing||event.repeat)return;if(event.key==='Enter'&&event.ctrlKey&&event.shiftKey&&!event.altKey&&!event.metaKey&&this.usesDefaultHotkey('composition-open')&&!((event.target as HTMLElement)?.closest('.modal,.menu,.vertical-tab-header'))){event.preventDefault();event.stopImmediatePropagation();void this.composition?.toggle();return;}if(this.modules.mindmap?.fileInsert?.isOpen)return;if(event.target instanceof HTMLElement&&event.target.closest('input,textarea,[contenteditable=true],.modal,.menu'))return;const view=this.canvasView();if(!view?.canvas)return;const canvasBodyFocus=event.target===document.body&&this.app.workspace.activeLeaf?.view===view;if(!canvasBodyFocus&&!view.canvas.wrapperEl.contains(event.target))return;
    // Obsidian has already run the command when the letter itself matched; this is for Korean input.
    if(event.code==='KeyT'&&!event.defaultPrevented&&!event.altKey&&!event.ctrlKey&&!event.shiftKey&&!event.metaKey&&this.usesDefaultHotkey('create-text')&&this.textTool?.canStart(view)){event.preventDefault();event.stopImmediatePropagation();this.textTool.toggle(view);return;}
    const n=view.canvas.selection.size===1?[...view.canvas.selection][0] as any:null;if(!n)return;
    if(!event.altKey&&!event.ctrlKey&&!event.shiftKey&&!event.metaKey){const data=n.getData();if(event.key==='Enter'&&data.type==='file'){const file=this.app.vault.getAbstractFileByPath(data.file);if(file instanceof TFile&&this.media.openFile(file)){n.nodeEl?.querySelectorAll('video,audio').forEach((m:HTMLMediaElement)=>m.pause());event.preventDefault();event.stopImmediatePropagation();return;}}if(event.code==='Space'||event.key===' '){const media=this.cardMedia(n.nodeEl);if(media){event.preventDefault();event.stopImmediatePropagation();if(media.paused)void media.play().catch(()=>{});else media.pause();return;}}}
    if(event.altKey&&!event.ctrlKey&&!event.shiftKey&&!event.metaKey&&(event.code==='KeyL'||event.code==='KeyC'||['l','c'].includes(event.key.toLowerCase()))){const label=event.code==='KeyL'||event.key.toLowerCase()==='l';if(!this.usesDefaultHotkey(label?'create-label':'create-caption'))return;event.preventDefault();event.stopImmediatePropagation();if(label)this.editLabel();else this.editCaption();return;}
    if(event.key==='Enter'&&event.shiftKey&&!event.altKey&&!event.ctrlKey&&!event.metaKey){const data=n.getData(),pdf=this.modules.pdf;if(data.type==='file'&&/\.pdf$/i.test(data.file)){const file=this.app.vault.getAbstractFileByPath(data.file);if(file instanceof TFile){event.preventDefault();event.stopImmediatePropagation();const mounted=pdf.mounted.get(n);mounted?.viewer.exitReading();pdf.openPopup(file,mounted?.viewer.state.page??1);return;}}}
    if(event.key==='Enter'&&!event.altKey&&!event.ctrlKey&&!event.shiftKey&&!event.metaKey){const data=n.getData();if(view.canvas.readonly||data.canvasPortalRef?.role==='exit')return;if(this.modules.editor?.settings?.quickEditorEnabled!==false&&(data.type==='text'||data.type==='file'&&/\.md$/i.test(data.file))){event.preventDefault();event.stopImmediatePropagation();void this.modules.editor?.editorManager.openNode(view,n);}}
  }
  /** Runs a library save still waiting on its timer and waits for every queued write. */
  async flushPendingSaves(){await this.mini?.flushSave?.();if(this.palette?.store?.saveTimer!=null)await this.flushPalette();await Promise.allSettled([...this.queues.values()]);}
  async onunload(){this.stopped=true;await this.flushPendingSaves();await this.composition?.close();this.media?.destroy();for(const window of this.previewWindows)window.close();this.previewWindows.clear();await this.placement?.shutdown();this.mini?.destroy();for(const el of document.querySelectorAll<HTMLElement>('.uct-caption-input'))el.blur();for(const el of document.querySelectorAll('.uct-caption-add,.uct-caption-input'))el.remove();await this.modules.editor?.editorManager?.close();await Promise.allSettled([...this.queues.values()]);}
}

// Shown in the command list and the settings tabs; the keys are the folders module data is stored in.
const moduleNames:Record<string,string>={portal:'포탈',outliner:'Outliner',mindmap:'Mindmap',pdf:'PDF',editor:'편집기','image-copy':'이미지 복사',palette:'Mini Palette'};
class UctSettings extends PluginSettingTab {
  private current='mindmap';constructor(app:any,private root:UctPlugin){super(app,root);}
  display(){this.containerEl.empty();this.containerEl.createEl('h2',{text:'Ultimate Canvas Toolkit'});const nav=this.containerEl.createDiv({cls:'uct-settings-nav',attr:{role:'tablist'}});const tabs:[string,string][]=[...this.root.tabs.map((entry):[string,string]=>[entry.name,moduleNames[entry.name]]),['editor','편집기 · 캡션'],['canvas','캔버스 카드'],['composition','컴포지션']];for(const [id,label] of tabs)nav.createEl('button',{text:label,cls:id===this.current?'mod-cta':'',attr:{role:'tab','aria-selected':String(id===this.current)}}).onclick=()=>{this.current=id;this.display();};const host=this.containerEl.createDiv();if(this.current==='composition'){void this.root.composition.renderSettings(host);return;}if(this.current==='canvas'){renderCanvasOptions(host,this.root.options,this.app,this.root.manifest.id);return;}if(this.current==='editor'){const editor=this.root.modules.editor;new Setting(host).setName('빠른 편집기').addToggle(t=>t.setValue(editor.settings.quickEditorEnabled).onChange(async value=>{editor.settings.quickEditorEnabled=value;await editor.savePluginData();}));new Setting(host).setName('빠른 편집기 기본 너비').setDesc('처음 쓸 때(저장된 크기가 없을 때) 여는 Obsidian 창 너비 비율입니다. 그다음부터는 마지막에 쓴 크기로 엽니다.').addSlider(s=>s.setLimits(40,95,1).setValue(editor.settings.editorWidthPercent).setDynamicTooltip().onChange(async v=>{editor.settings.editorWidthPercent=v;await editor.savePluginData();}));new Setting(host).setName('빠른 편집기 기본 높이').setDesc('처음 쓸 때(저장된 크기가 없을 때) 여는 Obsidian 창 높이 비율입니다.').addSlider(s=>s.setLimits(40,95,1).setValue(editor.settings.editorHeightPercent).setDynamicTooltip().onChange(async v=>{editor.settings.editorHeightPercent=v;await editor.savePluginData();}));const saveBackground=async(color:string|null)=>{editor.settings.editorBackground=color;editor.editorManager.refreshAppearance();await editor.savePluginData();};new Setting(host).setName('작은 편집기 배경 색상').setDesc(editor.settings.editorBackground?'직접 고른 색을 쓰고 있습니다.':'지금은 테마 배경색을 따릅니다. 색을 고르면 그 색으로 바뀝니다.').addButton(b=>b.setButtonText('테마 따름').setDisabled(!editor.settings.editorBackground).onClick(async()=>{await saveBackground(null);this.display();})).addColorPicker(c=>c.setValue(editor.settings.editorBackground??'#ffffff').onChange(v=>void saveBackground(v)));new Setting(host).setName('작은 편집기 배경 불투명도').setDesc('글과 이미지는 선명하게 유지됩니다.').addSlider(s=>s.setLimits(0.1,1,0.05).setValue(editor.settings.editorOpacity??1).setDynamicTooltip().onChange(async v=>{editor.settings.editorOpacity=v;editor.editorManager.refreshAppearance();await editor.savePluginData();}));new Setting(host).setName('캡션 글자 크기').addSlider(s=>s.setLimits(8,32,1).setValue(this.root.palette.store.data.settings.canvasCaptionFontSize).onChange(value=>this.root.palette.store.setCanvasCaptionFontSize(value)));return;}const found=this.root.tabs.find(t=>t.name===this.current)??this.root.tabs[0];if(found){found.tab.containerEl=host;found.tab.display();}}
}

