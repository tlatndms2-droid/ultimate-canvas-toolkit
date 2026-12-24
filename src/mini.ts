import {itemTitle} from './plain-title';
import {mediaKind} from './media-format';
import {Menu,TFile,Notice,MarkdownRenderer,Component,Modal,setIcon} from 'obsidian';
import type UctPlugin from './main';
import {uid,deleteFolder,newFolderName,folderCounts,folderSubtree,moveFolder,placeFolder,compareManualOrder,reorderItems,missingSource,hasOwnText,type StoredItem,type LibraryFolder} from './library';
import {itemKind,kindIcons,isCutBundle,bundleText} from './item-kind';
import {openItemPreview} from './item-preview';
import {MiniBackup} from './backup';
import {openSourceRelink} from './source-relink';
import {undoNotice} from './undo-notice';
import {drawMiniHelp} from './mini-help';
import {editNameInPlace} from './name-input';
import {openFolderLook,paintFolderIcon} from './folder-look';
import {GROUP_MODES,layoutItems,type GroupMode,type ItemGroup,type ItemLayout} from './item-groups';
import {beginMiniPointerDrag} from './mini-pointer-drag';
import {ThumbnailCache,thumbnailCacheDirectory} from './thumbnail-cache';
const {PreviewService}=require('../vendor/palette/src/preview/preview-service');
const {ConfirmDeleteModal,TagLabelModal}=require('../vendor/palette/src/ui/modal');
// Ctrl/Cmd toggles one card; Shift takes the range from the anchor. Moved here when the old floating Mini was removed.
function selectionFromEvent(current:string[],id:string,event:{ctrlKey:boolean;metaKey:boolean;shiftKey:boolean},orderedIds:string[],anchorId:string|null):string[]{const toggle=event.ctrlKey||event.metaKey;if(event.shiftKey&&anchorId){const anchor=orderedIds.indexOf(anchorId),target=orderedIds.indexOf(id);const range=anchor>=0&&target>=0?orderedIds.slice(Math.min(anchor,target),Math.max(anchor,target)+1):[id];return toggle?[...new Set([...current,...range])]:range;}return toggle?(current.includes(id)?current.filter(value=>value!==id):[...current,id]):[id];}
/** Opening and closing folders often comes in quick runs; wait for the run to end before writing the whole library. */
const TOGGLE_SAVE_DELAY=800;
/** How long items must rest on a closed folder before it opens. Opening in passing would move the rows below away from the pointer. */
const HOVER_OPEN_DELAY=600;
const HOVER_REST_DISTANCE=4;
interface ItemDrag {collapsed:Set<string>;view:string|null;x:number;y:number;timer:number;}
const KINDS=['이미지','카드','Markdown','PDF','묶음','동영상','오디오','포탈','링크 포탈','웹 링크','파일'];
const nextFrame=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
export class UctMini {
  panel?:HTMLElement;private view='collect';private query='';private global=false;private selected:string[]=[];private focus:string|null=null;private anchor:string|null=null;private collapsed=new Set<string>();private observer?:IntersectionObserver;private previews=new Component();private generation=0;private releases:(()=>void)[]=[];private previewHosts=new Map<HTMLElement,()=>void>();private renderer:any;private renderTasks:any[]=[];private searchTimer=0;private detailTimer=0;private refreshTimer=0;private clickGuardUntil=0;backup:MiniBackup;
  constructor(private root:UctPlugin){this.backup=new MiniBackup(root);this.watchItemDrag();root.registerDomEvent(window,'resize',()=>{if(!this.panel)return;this.layoutPanels();const height=Math.min(this.root.library.ui.height,Math.max(0,innerHeight-28));this.panel.style.height=height+'px';this.panel.style.top=Math.max(8,Math.min(this.root.library.ui.y??8,innerHeight-height-8))+'px';});}
  /** Created before the placement, so these run first: over the canvas the placement ends the event. */
  watchItemDrag(){
    const root=this.root;
    root.registerDomEvent(document,'dragover',e=>{if(!this.itemDrag)return;this.leaveMini(e.clientX,e.clientY);this.restOnFolder(e);},true);
    for(const type of ['drop','dragend'] as const)root.registerDomEvent(document,type,()=>{if(this.itemDrag)window.setTimeout(()=>this.endItemDrag(),0);},true);
    // A card removed during its own drag never reports the end; the pointer moving freely again does.
    root.registerDomEvent(document,'pointermove',e=>{if(this.itemDrag&&e.buttons===0)this.endItemDrag();},true);
  }
  mount(){if(this.root.library.ui.open)this.render();}
  open(){if(!this.root.canvasView()){new Notice('Canvas를 먼저 열어 주세요.');return;}this.root.library.ui.open=true;this.render();void this.root.saveLibraryView();}
  close(){this.root.placement?.cancelPreparation();this.root.library.ui.open=false;this.pinned=false;this.helpOpen=false;this.deferredRefresh=false;this.endNameEdit?.(true);this.clear();if(this.saveWaiting)void this.flushSave();else void this.root.saveLibraryView();}
  toggle(){if(this.root.library.ui.open)this.close();else this.open();}
  private thumbnails?:ThumbnailCache;
  destroy(){this.endNameEdit?.(true);void this.flushSave();this.clear();void this.thumbnails?.dispose();this.thumbnails=undefined;}
  refresh(){if(Date.now()<this.clickGuardUntil){window.clearTimeout(this.refreshTimer);this.refreshTimer=window.setTimeout(()=>this.refresh(),this.clickGuardUntil-Date.now()+10);return;}if(!this.root.library.ui.open||!this.root.palette){this.deferredRefresh=false;return;}if(this.root.placement?.active||this.endNameEdit){this.deferredRefresh=true;return;}this.deferredRefresh=false;if(this.renderIsCurrent())return;this.render();}
  private renderIsCurrent(){if(!this.panel?.isConnected||!this.renderedItems||this.renderedShell!==this.renderShell())return false;const items=Object.entries(this.root.library.items);return this.renderedItems.size===items.length&&items.every(([id,item])=>this.renderedItems!.get(id)===this.stamp(item));}
  /** Actions run on the selection, so an item the list no longer shows must not stay selected. */
  private keepVisibleSelection(visible:Set<string>){const before=this.selected.length;this.selected=this.selected.filter(id=>visible.has(id));if(this.focus&&!this.selected.includes(this.focus))this.focus=this.selected.at(-1)??null;if(this.anchor&&!visible.has(this.anchor))this.anchor=null;return this.selected.length!==before;}
  private setSearchQuery(query:string){
    const current=this.renderIsCurrent();this.query=query;const area=this.panel?.querySelector<HTMLElement>('.uct-item-area');
    if(!current||!area){this.render();return;}
    const visible=this.list(),layout=this.layout(visible),shown=this.shownItems(layout),ids=new Set(shown.map(item=>item.id)),cards=[...area.querySelectorAll<HTMLElement>(':scope > .uct-item')],present=new Set(cards.map(card=>card.dataset.id));
    if(shown.some(item=>!present.has(item.id))||!this.syncSections(layout)){this.drawItems();this.syncDetail();this.renderedShell=this.renderShell();return;}
    if(this.keepVisibleSelection(ids))this.updateSelection();
    for(const card of cards){card.style.display=ids.has(card.dataset.id??'')?'':'none';let path=card.querySelector<HTMLElement>('.uct-search-path');const item=this.root.library.items[card.dataset.id??''];if(this.global&&query&&item&&!path)path=card.querySelector<HTMLElement>('.uct-item-text')?.createDiv({text:this.path(item.folderId),cls:'uct-muted uct-search-path'})??null;if(path)path.style.display=this.global&&query?'':'none';}
    this.panel?.querySelector<HTMLElement>('.uct-item-total')?.setText(`${visible.length}개 자료`);const empty=area.querySelector<HTMLElement>('.uct-empty');if(visible.length)empty?.remove();else{const text=query?'검색 결과가 없습니다.':'Canvas에서 자료를 모으거나 다른 목록을 선택하세요.';if(empty)empty.setText(text);else area.createDiv({text,cls:'uct-empty'});}
    this.renderedShell=this.renderShell();
  }
  private setViewMode(mode:'grid'|'list'){const ui=this.root.library.ui;if(ui.mode===mode)return;const current=this.renderIsCurrent();ui.mode=mode;const area=this.panel?.querySelector<HTMLElement>('.uct-item-area');if(current&&area){area.toggleClass('is-grid',mode==='grid');area.toggleClass('is-list',mode==='list');for(const button of this.panel!.querySelectorAll<HTMLElement>('.uct-view-toggle')){const active=button.getAttribute('aria-label')===(mode==='list'?'목록 보기':'카드 보기');button.toggleClass('is-active',active);button.setAttribute('aria-pressed',String(active));}this.renderedShell=this.renderShell();}else this.render();const saving=this.root.saveLibrary();if(current)this.markRendered();void saving.catch(error=>{console.error('UCT Mini view setting',error);new Notice('보기 설정을 저장하지 못했습니다.');});}
  /** What a card shows, plus the save count; comparing this is cheap where comparing whole items (some are 9MB) froze Mini for ~0.6s per redraw. */
  private stamp(item:StoredItem){return [item.displayTitle,item.folderId,item.label,item.labelColor,item.caption,item.type,item.createdAt,item.modifiedAt,item.order,item.facesEnabled,item.cutFromCanvas,item.customDisplayTitle,item.canvasPlacements?.length,this.root.libraryRevision].join('\u0000');}
  /** Makes a Mini-only change, redraws just what it touches and saves after the screen has been painted, so the 50MB+ save never delays what the user sees.
   * When Mini was up to date before, it still is; otherwise the next refresh redraws it all, including what changed elsewhere. */
  private change(apply:()=>void,show=()=>this.redraw(),delay=60){
    this.endItemDrag(false);this.draggingFolder=null;this.draggingItems=[];this.root.placement.endDragInsideMini();
    const current=this.renderIsCurrent();apply();if(this.panel)show();if(current)this.markRendered();
    this.saveSoon(delay);
  }
  private saveTimer=0;private saveWaiting=false;
  /** A timer, not an animation frame: frames stop while the window is hidden and would hold the save back. */
  private saveSoon(delay:number){this.saveWaiting=true;window.clearTimeout(this.saveTimer);this.saveTimer=window.setTimeout(()=>void this.flushSave(),delay);}
  /** Saves a waiting change now. Saving marks every item as possibly changed; without the new mark Mini would redraw itself for its own change. */
  flushSave():Promise<void>|undefined{
    if(!this.saveWaiting)return;this.saveWaiting=false;window.clearTimeout(this.saveTimer);
    const current=this.renderIsCurrent(),saving=this.root.saveLibraryOrWarn();if(current)this.markRendered();return saving;
  }
  private markRendered(){this.renderedShell=this.renderShell();this.renderedItems=new Map(Object.entries(this.root.library.items).map(([id,item])=>[id,this.stamp(item)]));}
  private redraw(){this.drawSidebar();this.drawHeading();this.drawItems();this.syncDetail();}
  private setCollapsed(ids:Iterable<string>){this.collapsed=new Set(ids);this.root.library.ui.collapsedFolders=[...this.collapsed];}
  private endNameEdit?:(save:boolean)=>void;
  private editName(shown:HTMLElement|null|undefined,value:string,label:string,save:(name:string)=>void,multiline=false){
    this.endNameEdit?.(true);if(!shown?.isConnected)return;
    this.endNameEdit=editNameInPlace(shown,{value,label,multiline,save,done:()=>{this.endNameEdit=undefined;if(this.deferredRefresh)window.setTimeout(()=>this.flushDeferredRefresh(),0);}});
  }
  private lastNameClick:{view:string;at:number;collapsed:Set<string>}|null=null;
  /** The first click re-renders the list and replaces the row, so the browser's own dblclick never fires;
   * two quick clicks on the same folder name are matched here instead. */
  private isFolderRenameClick(view:string,e:MouseEvent){
    const target=e.target as HTMLElement|null,onName=!!target?.closest?.('.uct-folder-name'),folder=this.root.library.folders.find(f=>f.id===view);
    const last=this.lastNameClick;this.lastNameClick=onName&&folder?{view,at:e.timeStamp,collapsed:this.collapsed}:null;
    if(!onName||!folder||!last||last.view!==view||e.timeStamp-last.at>400)return false;
    this.lastNameClick=null;
    // Renaming is not opening or closing: undo what the first of the two clicks did.
    if(last.collapsed!==this.collapsed)this.change(()=>this.setCollapsed(last.collapsed),()=>this.drawSidebar(),TOGGLE_SAVE_DELAY);
    this.editFolderName(folder);return true;
  }
  private folderRow(view:string){return [...this.panel?.querySelectorAll<HTMLElement>('.uct-folder')??[]].find(row=>row.dataset.view===view);}
  private editFolderName(folder:LibraryFolder){
    const row=this.folderRow(folder.id);
    this.editName(row?.querySelector<HTMLElement>('.uct-folder-name'),folder.name,'폴더 이름',name=>this.change(()=>{folder.name=name;},()=>this.showFolderName(folder)));
    row?.scrollIntoView({block:'nearest'});
  }
  /** Rows stay in place: the click that ends an edit may already be on its way to one of them. */
  private showFolderName(folder:LibraryFolder){
    const row=this.folderRow(folder.id);row?.querySelector<HTMLElement>('.uct-folder-name')?.setText(folder.name);if(row){row.title=folder.name;row.setAttribute('aria-label',folder.name);}
    this.drawHeading();this.syncDetail();
    for(const title of this.panel!.querySelectorAll<HTMLElement>('[data-folder-title]'))if(title.dataset.folderTitle===folder.id)title.setText(folder.name);
    for(const card of this.panel!.querySelectorAll<HTMLElement>('.uct-item'))card.querySelector<HTMLElement>('.uct-search-path')?.setText(this.path(this.root.library.items[card.dataset.id??'']?.folderId??null));
  }
  /** The same item can be on a card, in the details and in the preview window; all of them take the new name without redrawing the picture. */
  renameItem(id:string,name:string){
    const item=this.root.library.items[id];if(!item)return;
    this.change(()=>{item.displayTitle=name;item.customDisplayTitle=true;item.modifiedAt=Date.now();},()=>this.showItemName(item));
  }
  private itemCard(id:string){return [...this.panel?.querySelectorAll<HTMLElement>('.uct-item')??[]].find(card=>card.dataset.id===id);}
  private editItemName(item:StoredItem){
    const card=this.itemCard(item.id);
    this.editName(card?.querySelector<HTMLElement>('.uct-item-text strong'),itemTitle(item),'자료 이름',name=>this.renameItem(item.id,name));
    card?.scrollIntoView({block:'nearest'});
  }
  private showItemName(item:StoredItem){
    const title=itemTitle(item),card=this.itemCard(item.id),detail=this.panel!.querySelector<HTMLElement>('.uct-detail');
    card?.setAttribute('aria-label',title);card?.querySelector<HTMLElement>('.uct-item-text strong')?.setText(title);
    if(detail?.dataset.id!==item.id)return;
    detail.querySelector<HTMLElement>('h2')?.setText(title);detail.querySelector<HTMLElement>('[data-field="수정일"]')?.setText(new Date(item.modifiedAt).toLocaleString());
  }
  private draggingFolder:string|null=null;private draggingItems:string[]=[];
  private itemDrag:ItemDrag|null=null;
  private startItemDrag(){this.endItemDrag();this.itemDrag={collapsed:this.collapsed,view:null,x:0,y:0,timer:0};}
  /** Out of the window, Mini makes room for the canvas until the items are dropped. It is only made invisible: removing it would end the drag. */
  private leaveMini(x:number,y:number){
    const box=this.panel?.getBoundingClientRect();if(box&&(x<box.left||x>box.right||y<box.top||y>box.bottom))this.panel!.addClass('is-away');
  }
  private restOnFolder(e:DragEvent){
    const drag=this.itemDrag!,view=(e.target as HTMLElement|null)?.closest?.<HTMLElement>('.uct-mini .uct-folder')?.dataset.view??null;
    if(view===drag.view&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<HOVER_REST_DISTANCE)return;
    window.clearTimeout(drag.timer);Object.assign(drag,{view,x:e.clientX,y:e.clientY});
    if(view&&this.collapsed.has(view)&&this.hasChildren(view))drag.timer=window.setTimeout(()=>{
      if(this.itemDrag!==drag)return;
      // Not a choice of the user, so it is not written to the saved folder state.
      this.collapsed=new Set([...this.collapsed].filter(id=>id!==view));this.drawSidebar();this.folderRow(view)?.addClass('is-drop');
    },HOVER_OPEN_DELAY);
  }
  /** Shows Mini again and closes the folders that opened only for this drag. */
  private endItemDrag(draw=true){
    const drag=this.itemDrag;if(!drag)return;this.itemDrag=null;window.clearTimeout(drag.timer);this.panel?.removeClass('is-away');
    if(this.collapsed===drag.collapsed)return;this.collapsed=drag.collapsed;if(draw)this.drawSidebar();
  }
  private clearDropMarks(){this.panel?.querySelectorAll('.is-drop,.is-drop-before,.is-drop-after').forEach(el=>el.removeClass('is-drop','is-drop-before','is-drop-after'));this.dropLine?.remove();this.folderDrop=null;}
  private folderDrop:{view:string;side:'before'|'after'|'into'}|null=null;private dropLine:HTMLElement|null=null;
  /** Shows where a dragged folder will land. "After this row" and "before the next row" are the same gap,
   * so both are drawn and dropped as "before the next row"; one gap therefore always looks and acts the same. */
  private markFolderDrop(row:HTMLElement,view:string,side:'before'|'after'|'into'){
    if(side==='into'){row.addClass('is-drop');this.folderDrop={view,side};return;}
    const isFolderRow=(el:Element|null):el is HTMLElement=>el instanceof HTMLElement&&el.hasClass('uct-folder')&&!!el.dataset.view&&el.dataset.view!=='collect'&&!el.dataset.view.startsWith('type:');
    if(side==='after'&&isFolderRow(row.nextElementSibling)){row=row.nextElementSibling;view=row.dataset.view!;side='before';}
    const prev=row.previousElementSibling,bottom=row.offsetTop+row.offsetHeight;
    const y=side==='after'?bottom+1.5:isFolderRow(prev)?(prev.offsetTop+prev.offsetHeight+row.offsetTop)/2:row.offsetTop-1.5;
    const indent=row.offsetLeft+(parseFloat(row.style.paddingLeft)||10)-4;
    const line=this.dropLine??=createDiv({cls:'uct-folder-drop-line'});row.parentElement?.appendChild(line);
    line.style.top=`${y-1.5}px`;line.style.left=`${indent}px`;line.style.width=`${row.offsetLeft+row.offsetWidth-indent}px`;
    this.folderDrop={view,side};
  }
  private dropFolderAtMark(id:string){const mark=this.folderDrop;this.clearDropMarks();if(!id||!mark)return;if(mark.side==='into')this.dropFolder(id,mark.view);else this.dropFolderBeside(id,mark.view,mark.side);}
  /** A small name tag follows the cursor instead of the browser's copy of the whole row, which covered the rows below. */
  private setFolderDragChip(transfer:DataTransfer,row:HTMLElement,folder:LibraryFolder){
    const chip=row.ownerDocument.body.createDiv({cls:'uct-drag-chip'}),box=chip.createDiv({cls:'uct-drag-chip__box'});
    paintFolderIcon(box.createSpan({cls:'uct-drag-chip__icon'}),folder);box.createSpan({text:folder.name,cls:'uct-drag-chip__name'});
    transfer.setDragImage(chip,0,0);window.setTimeout(()=>chip.remove(),0);
  }
  private renderedItems?:Map<string,string>;private renderedShell?:string;private mirroredPlacement=false;
  setPlacementPending(ids:string[],pending:boolean){
    if(!this.panel)return;const selected=new Set(ids);
    for(const card of this.panel.querySelectorAll<HTMLElement>('.uct-item'))if(selected.has(card.dataset.id??'')){
      card.toggleClass('is-placement-pending',pending);card.setAttribute('aria-busy',String(pending));
      const badge=card.querySelector('.uct-placement-status');if(pending&&!badge)(card.querySelector<HTMLElement>('.uct-item-text')??card).createSpan({cls:'uct-placement-status',text:'이동 처리 중…'});else if(!pending)badge?.remove();
    }
  }
  /** The window's place and size are left out: Mini applies them itself, and opening the details changes them. */
  private renderShell(){const {width,height,x,y,mainWidth,mainX,storageWidth,...ui}=this.root.library.ui;return JSON.stringify({ui,folders:this.root.library.folders,view:this.view,query:this.query,global:this.global});}
  flushDeferredRefresh(){if(this.deferredRefresh){if(!this.root.placement?.active&&this.mirroredPlacement&&this.renderedShell===this.renderShell()&&this.renderedItems&&Object.entries(this.root.library.items).every(([id,item])=>this.renderedItems!.get(id)===this.stamp(item))){this.deferredRefresh=false;this.mirroredPlacement=false;return;}this.refresh();}}
  /** The destination and recovery snapshot are durable; mirror the actual move state. */
  refreshPlacementState(restored=false){
    if(!this.root.placement?.active)return;
    if(!this.root.library.ui.open||!this.root.palette||!this.panel){this.deferredRefresh=false;return;}
    this.clickGuardUntil=0;window.clearTimeout(this.refreshTimer);this.deferredRefresh=true;
    if(restored){if(this.root.placement?.interacting){this.deferredRefresh=true;return;}this.render();return;}
    const lib=this.root.library,area=this.panel.querySelector<HTMLElement>('.uct-item-area'),scroll=area?.scrollTop;let removed=false;
    for(const card of this.panel.querySelectorAll<HTMLElement>('.uct-item'))if(!lib.items[card.dataset.id??'']){
      const thumb=card.querySelector<HTMLElement>('.uct-thumb');if(thumb)this.observer?.unobserve(thumb);
      for(const [host,close]of this.previewHosts)if(card.contains(host)){close();this.previewHosts.delete(host);}card.remove();removed=true;
    }
    if(!removed)return;
    const selection=this.selected.filter(id=>!!lib.items[id]),selectionChanged=selection.length!==this.selected.length;this.selected=selection;
    if(this.anchor&&!lib.items[this.anchor])this.anchor=null;if(this.focus&&!lib.items[this.focus])this.focus=this.selected.at(-1)??null;
    if(selectionChanged)this.updateSelection();
    const visible=this.list();this.panel.querySelector<HTMLElement>('.uct-item-total')?.setText(`${visible.length}개 자료`);
    const counts=folderCounts(lib),kinds=new Map<string,number>();let collect=0;
    for(const item of Object.values(lib.items)){const kind=this.kind(item);kinds.set(kind,(kinds.get(kind)??0)+1);if(item.folderId===null)collect++;}
    for(const row of this.panel.querySelectorAll<HTMLElement>('.uct-folder')){const view=row.dataset.view??'';row.querySelector<HTMLElement>('.uct-count')?.setText(String(view==='collect'?collect:view.startsWith('type:')?kinds.get(view.slice(5))??0:counts.get(view)??0));}
    if(area){
      const layout=this.layout(visible);this.syncSections(layout);
      if(!visible.length&&!layout.tiles.length&&!layout.groups.some(group=>group.key)&&!area.querySelector('.uct-empty'))area.createDiv({text:this.emptyText(),cls:'uct-empty'});
    }
    // A list already at its top stays there after removal. Setting scrollTop=0
    // again forces a whole-window layout before persistence can even start.
    if(area&&scroll!==undefined&&scroll!==0)area.scrollTop=scroll;
    // Verify unrelated items after persistence, not before showing the verified move.
    this.mirroredPlacement=!!this.renderedItems;
    if(this.renderedItems)for(const id of this.renderedItems.keys())if(!lib.items[id])this.renderedItems.delete(id);
    // Keep one deferred reconciliation for unrelated changes. Do not rebuild
    // all thumbnails while the recovery journal is still being cleaned up.
  }
  private pointerDragCleanup?:()=>void;private deferredRefresh=false;
  private clear(){this.closeLook?.();this.closeLook=undefined;this.pointerDragCleanup?.();this.pointerDragCleanup=undefined;window.clearTimeout(this.detailTimer);window.clearTimeout(this.refreshTimer);for(const close of this.previewHosts.values())close();this.previewHosts.clear();window.clearTimeout(this.searchTimer);this.generation++;this.observer?.disconnect();for(const task of this.renderTasks)task.cancel?.();this.renderTasks=[];for(const release of this.releases)release();this.releases=[];this.previews.unload();this.previews=new Component();this.previews.load();this.renderer=new PreviewService(this.root.app,this.previews);this.panel?.remove();this.panel=undefined;}
  private name(view=this.view){return view==='collect'?'Inbox':view.startsWith('type:')?view.slice(5):this.root.library.folders.find(f=>f.id===view)?.name??'보관함';}
  private path(id:string|null):string{if(id===null)return 'Inbox';const names:string[]=[];const seen=new Set<string>();while(id&&!seen.has(id)){seen.add(id);const folder=this.root.library.folders.find(f=>f.id===id);if(!folder)break;names.unshift(folder.name);id=folder.parentId;}return names.join(' / ');}
  private missing(item:StoredItem){return missingSource(item,path=>!!this.root.app.vault.getAbstractFileByPath(path));}
  kind(item:StoredItem):string{return itemKind(item).label;}
  private list(){const subtree=folderSubtree(this.root.library,this.view);const items=Object.values(this.root.library.items).filter(item=>(this.global&&!!this.query||this.view.startsWith('type:')?this.view.startsWith('type:')&&!this.global?this.kind(item)===this.view.slice(5):true:this.view==='collect'?item.folderId===null:item.folderId!==null&&subtree.has(item.folderId))).filter(item=>!this.query||[item.displayTitle,item.label,item.caption,item.content,this.path(item.folderId),bundleText(item)].some(v=>String(v??'').toLocaleLowerCase().includes(this.query.toLocaleLowerCase())));const sort=this.root.library.ui.sort;return items.sort((a,b)=>sort==='manual'?compareManualOrder(a,b):sort==='title-asc'?itemTitle(a).localeCompare(itemTitle(b)):sort==='title-desc'?itemTitle(b).localeCompare(itemTitle(a)):sort==='modified-asc'?a.modifiedAt-b.modifiedAt:b.modifiedAt-a.modifiedAt);}
  private layout(items=this.list()):ItemLayout{
    const searching=!!this.query;
    return layoutItems(this.root.library,items,{view:this.view,mode:this.root.library.ui.group??'folder',searching,everywhere:this.global&&searching,kinds:KINDS,kindOf:item=>this.kind(item)});
  }
  /** Closed groups of this session, per view: the same format can be closed in one folder and open in another. */
  private closedSections=new Set<string>();
  private isClosed(group:ItemGroup){return !!group.key&&!!this.closedSections?.has(this.view+'/'+group.key);}
  /** The items that have a card on the screen, in screen order. */
  private shownItems(layout=this.layout()){return layout.groups.filter(group=>!this.isClosed(group)).flatMap(group=>group.items);}
  private menuOpen=false;
  /** Obsidian closes the menu before the same Esc reaches the panel, so the open state is held until that key event is over. */
  private releaseEscape(){window.setTimeout(()=>{this.menuOpen=false;},0);}
  /** The placement as seen by a Shift drag, which has no drag events of its own. */
  private shiftDragPlacement(){
    const placement=this.root.placement;
    return {
      start:(ids:string[])=>{placement.start(ids);this.startItemDrag();},
      trackPointer:(e:PointerEvent,finish=false)=>{this.leaveMini(e.clientX,e.clientY);const result=placement.trackPointer(e,finish);if(finish)this.endItemDrag();return result;},
      // The Esc that ends the drag must not also close Mini.
      cancel:()=>{this.menuOpen=true;this.releaseEscape();this.endItemDrag();placement.cancel();},
    };
  }
  private showMenu(menu:Menu,event:MouseEvent){this.menuOpen=true;menu.onHide(()=>this.releaseEscape());menu.showAtMouseEvent(event);}
  private button(parent:HTMLElement,text:string,action:(event:MouseEvent)=>void,cls=''){const button=parent.createEl('button',{text,cls});button.onclick=action;return button;}
  render(){
    this.deferredRefresh=false;
    const savedQueryFocus=this.panel?.querySelector('input[type=search]')===document.activeElement;const scroll=this.panel?.querySelector('.uct-item-area')?.scrollTop??0;const storageScroll=this.panel?.querySelector('.uct-storage')?.scrollTop??0;
    const geometry=this.root.library.ui;
    if(geometry.mainWidth===undefined){geometry.mainWidth=Math.max(240,geometry.width-(geometry.left?(geometry.storageWidth??220):0)-2);geometry.mainX=(geometry.x??(innerWidth-geometry.width)/2)+(geometry.left?(geometry.storageWidth??220):0)+1;}
    this.endNameEdit?.(true);this.clear();const lib=this.root.library,ui=lib.ui;this.collapsed=new Set(ui.collapsedFolders??[]);const panel=this.panel=this.root.app.workspace.containerEl.createDiv({cls:'uct-mini canvas-palette',attr:{role:'dialog','aria-label':'UCT Mini Palette'}});panel.style.width=Math.min(ui.width,window.innerWidth-24)+'px';panel.style.height=Math.min(ui.height,window.innerHeight-28)+'px';panel.style.left=Math.max(8,Math.min(ui.x??(innerWidth-ui.width)/2,innerWidth-parseFloat(panel.style.width)-8))+'px';panel.style.top=Math.max(8,Math.min(ui.y??(innerHeight-ui.height)/2,innerHeight-parseFloat(panel.style.height)-8))+'px';
    const title=panel.createDiv({cls:'uct-mini-title'});title.createSpan({text:'UCT · Mini Palette'});this.button(title,'×',()=>this.close()).setAttribute('aria-label','Mini Palette 닫기');this.dragWindow(title);if(this.root.libraryError)panel.createDiv({cls:'uct-library-error',text:this.root.libraryError,attr:{role:'alert'}});
    const body=panel.createDiv({cls:'uct-mini-body'+(!ui.left?' is-left-collapsed':'')});
    const sidebar=body.createDiv({cls:'uct-storage'});sidebar.ondragover=e=>{if(!e.dataTransfer?.types.includes('application/x-uct-folder'))return;if(e.target===sidebar&&this.folderDrop&&this.folderDrop.side!=='into'){e.preventDefault();return;}this.clearDropMarks();};sidebar.ondrop=e=>{if(e.target!==sidebar||!e.dataTransfer?.types.includes('application/x-uct-folder'))return;e.preventDefault();this.dropFolderAtMark(e.dataTransfer.getData('application/x-uct-folder'));};
    sidebar.oncontextmenu=e=>{if(!(e.target as HTMLElement).closest('button'))this.newFolderMenu(e,'새 폴더 만들기',null);};
    this.storageDivider(sidebar);const main=body.createDiv({cls:'uct-main'});
    const search=this.buildToolbar(main);this.buildSubbar(main);
    const area=main.createDiv({cls:'uct-item-area'}),generation=this.generation;
    area.oncontextmenu=e=>{if((e.target as HTMLElement).closest('.uct-item,.uct-tile,.uct-section'))return;const inside=this.root.library.folders.some(f=>f.id===this.view);this.newFolderMenu(e,inside?'여기에 새 폴더 만들기':'새 폴더 만들기',inside?this.view:null);};
    this.observer=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){this.observer?.unobserve(entry.target);const host=entry.target as HTMLElement;const item=this.root.library.items[host.dataset.itemId??''];if(item)void this.preview(host,item,true,generation);}}, {root:area,rootMargin:'200px'});
    this.drawSidebar();this.drawHeading();this.drawItems();this.renderDetail();this.layoutPanels();this.showHelp(this.helpOpen);
    panel.onkeydown=e=>{if((e.target as HTMLElement).closest('input,textarea,select'))return;if(e.key==='Escape'){e.stopPropagation();if(this.menuOpen)return;if(this.helpOpen)this.showHelp(false);else this.close();}if(e.key==='Delete')this.deleteSelected();};
    this.resizeEdges(panel);
    if(savedQueryFocus){search.focus();search.setSelectionRange(search.value.length,search.value.length);}area.scrollTop=scroll;sidebar.scrollTop=storageScroll;
    this.mirroredPlacement=false;this.markRendered();
  }
  /** The folder list only. Cards and thumbnails are not touched, so opening and closing folders does not blink. */
  private drawSidebar(){
    const sidebar=this.panel?.querySelector<HTMLElement>('.uct-storage');if(!sidebar)return;
    const lib=this.root.library,ui=lib.ui,scroll=sidebar.scrollTop,focused=sidebar.contains(document.activeElement)?document.activeElement as HTMLElement:null,focusedView=focused?.dataset.view,focusedClass=focused?.className;
    this.dropLine=null;sidebar.empty();
    const heading=sidebar.createDiv({cls:'uct-storage-heading'});heading.createEl('h2',{text:'보관함'});this.button(heading,'＋',()=>this.newFolder(null),'uct-new-folder').setAttribute('aria-label','새 폴더 만들기');
    const kindCounts=new Map<string,number>();let collectCount=0;for(const item of Object.values(lib.items)){const kind=this.kind(item);kindCounts.set(kind,(kindCounts.get(kind)??0)+1);if(item.folderId===null)collectCount++;}
    this.folderRowButton(sidebar,'Inbox','collect',collectCount,0,'inbox');
    this.folderHeading(sidebar);
    const counts=folderCounts(lib);
    const folders=(parent:string|null,depth:number)=>{for(const folder of lib.folders.filter(f=>f.parentId===parent)){
      const row=this.folderRowButton(sidebar,folder.name,folder.id,counts.get(folder.id)??0,depth,undefined,folder);this.makeFolderDraggable(row,folder);row.oncontextmenu=e=>this.folderMenu(e,folder);
      if(!this.hasChildren(folder.id))continue;
      const toggle=row.createSpan({text:this.collapsed.has(folder.id)?' ▸':' ▾',cls:'uct-folder-toggle'});toggle.onclick=e=>{e.stopPropagation();this.lastNameClick=null;this.toggleFolder(folder.id);};
      if(!this.collapsed.has(folder.id))folders(folder.id,depth+1);
    }};folders(null,0);
    const formatHead=sidebar.createDiv({cls:'uct-folder-heading uct-format-heading'});formatHead.createEl('h3',{text:'형식별 보기'});const formatToggle=this.button(formatHead,'',()=>this.change(()=>{ui.formatsCollapsed=!ui.formatsCollapsed;},()=>this.drawSidebar(),TOGGLE_SAVE_DELAY),'uct-formats-toggle');formatToggle.title=ui.formatsCollapsed?'형식별 보기 펼치기':'형식별 보기 접기';formatToggle.setAttribute('aria-label',formatToggle.title);formatToggle.setAttribute('aria-expanded',String(!ui.formatsCollapsed));setIcon(formatToggle,ui.formatsCollapsed?'chevron-right':'chevron-down');if(!ui.formatsCollapsed){sidebar.createDiv({text:'전체 보관함',cls:'uct-muted uct-format-scope'});for(const kind of KINDS)this.folderRowButton(sidebar,kind,'type:'+kind,kindCounts.get(kind)??0,0,kindIcons[kind]);}
    const bottom=sidebar.createDiv({cls:'uct-storage-bottom'});const backup=this.button(bottom,'',()=>this.backup.open(),'uct-backup-button');setIcon(backup.createSpan({cls:'uct-nav-icon'}),'archive');backup.createSpan({text:'백업'});
    sidebar.scrollTop=scroll;
    if(focused)(focusedView?this.folderRow(focusedView):[...sidebar.querySelectorAll('button')].find(button=>button.className===focusedClass))?.focus({preventScroll:true});
  }
  private hasChildren(id:string){return this.root.library.folders.some(f=>f.parentId===id);}
  private toggleFolder(id:string){this.change(()=>{const next=new Set(this.collapsed);if(!next.delete(id))next.add(id);this.setCollapsed(next);},()=>this.drawSidebar(),TOGGLE_SAVE_DELAY);}
  private folderHeading(sidebar:HTMLElement){
    const lib=this.root.library,folderHead=sidebar.createDiv({cls:'uct-folder-heading'});folderHead.createEl('h3',{text:'폴더'});folderHead.ondragover=e=>{if(e.dataTransfer?.types.includes('application/x-uct-folder')){e.preventDefault();e.stopPropagation();this.clearDropMarks();folderHead.addClass('is-drop');}};folderHead.ondragleave=()=>folderHead.removeClass('is-drop');folderHead.ondrop=e=>{folderHead.removeClass('is-drop');if(!e.dataTransfer?.types.includes('application/x-uct-folder'))return;e.preventDefault();this.dropFolder(e.dataTransfer.getData('application/x-uct-folder'),null);};
    const parents=lib.folders.filter(f=>this.hasChildren(f.id));const allExpanded=parents.length>0&&parents.every(f=>!this.collapsed.has(f.id));const allToggle=this.button(folderHead,'',()=>this.change(()=>this.setCollapsed(allExpanded?parents.map(f=>f.id):[]),()=>this.drawSidebar(),TOGGLE_SAVE_DELAY),'uct-folders-toggle');allToggle.title=allExpanded?'모든 하위 폴더 접기':'모든 하위 폴더 펼치기';allToggle.setAttribute('aria-label',allToggle.title);allToggle.setAttribute('aria-expanded',String(allExpanded));allToggle.disabled=!parents.length;setIcon(allToggle,allExpanded?'chevrons-down-up':'chevrons-up-down');
  }
  private folderRowButton(sidebar:HTMLElement,label:string,view:string,count:number,depth=0,icon?:string,folder?:LibraryFolder){
    const button=this.button(sidebar,'',e=>this.clickFolder(view,e),'uct-folder'+(this.view===view?' is-active':''));
    const glyph=button.createSpan({cls:'uct-nav-icon'});if(folder)paintFolderIcon(glyph,folder);else setIcon(glyph,icon!);if(view==='type:링크 포탈')setIcon(glyph.createSpan({cls:'uct-portal-chain'}),'link');
    button.createSpan({text:label,cls:'uct-folder-name'});button.title=label;button.setAttribute('aria-label',label);button.style.paddingLeft=(10+depth*14)+'px';button.dataset.view=view;if(this.pinned&&this.view===view)setIcon(button.createSpan({cls:'uct-pin-mark'}),'pin');button.createSpan({text:String(count),cls:'uct-count'});
    const folderDrop=view!=='collect'&&!view.startsWith('type:');const zone=(e:DragEvent)=>{const r=button.getBoundingClientRect(),y=e.clientY-r.top;return y<r.height*0.28?'before':y>r.height*0.72?'after':'into';};
    button.ondragover=e=>{const types=e.dataTransfer?.types;if(types?.includes('application/x-uct-folder')){e.stopPropagation();this.clearDropMarks();if(!folderDrop||(this.draggingFolder&&folderSubtree(this.root.library,this.draggingFolder).has(view)))return;e.preventDefault();this.markFolderDrop(button,view,zone(e));return;}if(types?.includes('application/x-uct-items')&&!view.startsWith('type:')){e.preventDefault();button.addClass('is-drop');}};
    button.ondragleave=()=>button.removeClass('is-drop','is-drop-before','is-drop-after');
    button.ondrop=e=>{button.removeClass('is-drop','is-drop-before','is-drop-after');if(e.dataTransfer?.types.includes('application/x-uct-folder')){e.preventDefault();e.stopPropagation();this.dropFolderAtMark(e.dataTransfer.getData('application/x-uct-folder'));return;}if(!e.dataTransfer?.types.includes('application/x-uct-items')||view.startsWith('type:'))return;e.preventDefault();e.stopPropagation();try{this.moveItems(JSON.parse(e.dataTransfer.getData('application/x-uct-items')),view==='collect'?null:view);}catch(error){new Notice('보관 항목을 이동하지 못했습니다.');}};
    return button;
  }
  private moveItems(ids:string[],folderId:string|null){this.change(()=>{for(const id of ids){const item=this.root.library.items[id];if(item)item.folderId=folderId;}if(folderId)this.expandTo(folderId);});}
  /** Another folder is shown and opened; the folder already shown, and every folder while pinned, only closes and opens. */
  private clickFolder(view:string,e:MouseEvent){
    if(this.isFolderRenameClick(view,e))return;
    if(this.view===view||this.pinned){if(this.hasChildren(view))this.toggleFolder(view);else if(this.view!==view)this.nudgePin();return;}
    this.openView(view);
  }
  /** Shows another folder, opened in the list: the list, the cards and the details change, the rest of the window stays. */
  private openView(view:string){
    const current=this.renderIsCurrent(),before=this.collapsed.size;this.expandTo(view,true);if(this.collapsed.size!==before)this.saveSoon(TOGGLE_SAVE_DELAY);
    if(this.helpOpen)this.showHelp(false);
    this.view=view;this.selected=[];this.focus=null;this.anchor=null;
    this.redraw();this.panel!.querySelector<HTMLElement>('.uct-item-area')!.scrollTop=0;if(current)this.renderedShell=this.renderShell();
  }
  private makeFolderDraggable(row:HTMLElement,folder:LibraryFolder){
    row.draggable=true;row.ondragstart=e=>{e.stopPropagation();e.dataTransfer?.setData('application/x-uct-folder',folder.id);if(e.dataTransfer){e.dataTransfer.effectAllowed='move';this.setFolderDragChip(e.dataTransfer,row,folder);}this.draggingFolder=folder.id;row.addClass('is-dragging');};
    row.ondragend=()=>{this.draggingFolder=null;row.removeClass('is-dragging');this.clearDropMarks();};
  }
  private folderMenu(e:MouseEvent,folder:LibraryFolder){
    e.preventDefault();const menu=new Menu();
    menu.addItem(i=>i.setTitle('하위 폴더 만들기').setIcon('folder-plus').onClick(()=>this.newFolder(folder.id)));
    menu.addItem(i=>i.setTitle('이름 변경').setIcon('pencil').onClick(()=>this.editFolderName(folder)));
    menu.addItem(i=>i.setTitle('아이콘 · 색상 바꾸기').setIcon('palette').onClick(()=>this.chooseFolderLook(e,folder)));
    menu.addItem(i=>i.setTitle('폴더 삭제 · 자료는 Inbox로 이동').setIcon('trash-2').onClick(()=>this.removeFolder(folder)));
    this.showMenu(menu,e);
  }
  private closeLook?:()=>void;
  private chooseFolderLook(at:MouseEvent,folder:LibraryFolder){
    this.closeLook?.();
    this.closeLook=openFolderLook(this.panel!.ownerDocument,{x:at.clientX,y:at.clientY},folder,apply=>this.change(apply,()=>this.showFolderLook(folder),TOGGLE_SAVE_DELAY));
  }
  private showFolderLook(folder:LibraryFolder){
    for(const icon of this.panel!.querySelectorAll<HTMLElement>('[data-folder-icon]'))if(icon.dataset.folderIcon===folder.id)paintFolderIcon(icon,folder);
  }
  private showStorage(open:boolean){
    this.root.library.ui.left=open;this.panel?.querySelector('.uct-mini-body')?.toggleClass('is-left-collapsed',!open);
    const toggle=this.panel?.querySelector<HTMLElement>('.uct-storage-toggle');if(toggle){toggle.title=open?'보관함 접기':'보관함 펼치기';toggle.setAttribute('aria-label',toggle.title);}
    this.layoutPanels();
  }
  private buildToolbar(main:HTMLElement){
    const ui=this.root.library.ui,bar=main.createDiv({cls:'uct-main-toolbar'});const titleGroup=bar.createDiv({cls:'uct-collect-heading'});const toggle=this.button(titleGroup,'',()=>{this.showStorage(!ui.left);void this.root.saveLibraryView();},'uct-storage-toggle');toggle.title=ui.left?'보관함 접기':'보관함 펼치기';toggle.setAttribute('aria-label',toggle.title);setIcon(toggle,'panel-left');titleGroup.createDiv({cls:'uct-view-heading'});
    const actions=bar.createDiv({cls:'uct-toolbar-actions'});const search=actions.createEl('input',{attr:{type:'search',placeholder:'자료 검색','aria-label':'Mini 자료 검색'},value:this.query});search.oninput=()=>{if(this.helpOpen)this.showHelp(false);window.clearTimeout(this.searchTimer);this.searchTimer=window.setTimeout(()=>this.setSearchQuery(search.value),120);};const scope=actions.createDiv({cls:'uct-scope-toggle',attr:{role:'group','aria-label':'검색 범위'}});for(const [everywhere,label] of [[false,'현재 목록'],[true,'전체']] as const)this.button(scope,label,()=>{if(this.global===everywhere)return;this.query=search.value;this.global=everywhere;this.render();},this.global===everywhere?'is-active':'').setAttribute('aria-pressed',String(this.global===everywhere));for(const [mode,icon,label]of [['grid','layout-grid','카드 보기'],['list','list','목록 보기']] as const){const b=this.button(actions,'',()=>this.setViewMode(mode),'uct-view-toggle'+(ui.mode===mode?' is-active':''));b.setAttribute('aria-label',label);b.setAttribute('aria-pressed',String(ui.mode===mode));b.title=label;setIcon(b,icon);}
    setIcon(this.button(actions,'',()=>this.setPinned(!this.pinned),'uct-pin-toggle'),'pin');this.showPinButton();
    setIcon(this.button(actions,'',()=>this.showHelp(!this.helpOpen),'uct-help-toggle'),'circle-help');
    return search;
  }
  private buildSubbar(main:HTMLElement){
    const ui=this.root.library.ui,sub=main.createDiv({cls:'uct-subbar'});const sort=sub.createEl('select',{cls:'uct-sort',attr:{'aria-label':'자료 정렬'}});for(const [value,label]of [['manual','직접 정한 순서'],['modified-desc','수정일 최신순'],['modified-asc','수정일 오래된순'],['title-asc','이름 오름차순'],['title-desc','이름 내림차순']])sort.createEl('option',{value,text:label});sort.value=ui.sort;sort.onchange=()=>this.change(()=>{ui.sort=sort.value;},()=>this.drawItems());
    const group=sub.createEl('select',{cls:'uct-group',attr:{'aria-label':'묶어 보기'}});for(const [value,label]of GROUP_MODES)group.createEl('option',{value,text:label});group.onchange=()=>this.change(()=>{ui.group=group.value as GroupMode;},()=>{this.drawItems();this.syncDetail();});
    sub.createSpan({cls:'uct-muted uct-item-total'});sub.createSpan({cls:'uct-selection-actions'});
  }
  /** While pinned, the items on the right stay and the folder list is only for opening, closing and dropping into folders. */
  private pinned=false;
  private setPinned(on:boolean){this.pinned=on;this.showPinButton();this.drawSidebar();this.drawHeading();}
  private helpOpen=false;
  /** The guide takes the place of the items, which stay as they are underneath. */
  private showHelp(open:boolean){
    this.helpOpen=open;const main=this.panel?.querySelector<HTMLElement>('.uct-main');if(!main)return;
    main.toggleClass('is-help',open);main.querySelector('.uct-help')?.remove();if(open)drawMiniHelp(main);
    const button=main.querySelector<HTMLElement>('.uct-help-toggle')!;button.toggleClass('is-active',open);button.setAttribute('aria-pressed',String(open));button.setAttribute('aria-label',open?'사용법 닫기':'사용법');
  }
  private showPinButton(){
    const button=this.panel?.querySelector<HTMLElement>('.uct-pin-toggle');if(!button)return;
    button.toggleClass('is-active',this.pinned);button.setAttribute('aria-pressed',String(this.pinned));button.setAttribute('aria-label',this.pinned?'화면 고정 풀기':'보고 있는 화면 고정');
  }
  /** Says why nothing changed after a click that would have shown another folder. */
  private nudgePin(){const badge=this.panel?.querySelector<HTMLElement>('.uct-pinned');if(!badge)return;badge.removeClass('is-nudged');void badge.offsetWidth;badge.addClass('is-nudged');}
  private enterFolder(id:string){if(this.pinned)this.nudgePin();else this.openView(id);}
  private drawHeading(){
    const names=this.panel?.querySelector<HTMLElement>('.uct-view-heading');if(!names)return;names.empty();
    const title=names.createEl('h1',{text:this.name()});if(this.pinned){const badge=title.createSpan({cls:'uct-pinned'});setIcon(badge.createSpan(),'pin');badge.createSpan({text:'고정됨'});}
    names.createDiv({text:this.view==='collect'?'아직 폴더에 넣지 않은 자료':this.view.startsWith('type:')?'모든 폴더와 Inbox':this.path(this.view),cls:'uct-muted'});
  }
  /** Rebuilds the cards but keeps the thumbnails already drawn, so a card that stays on screen does not blink.
   * Only for changes made in Mini; content changed elsewhere goes through render(). */
  private drawItems(){
    const area=this.panel?.querySelector<HTMLElement>('.uct-item-area');if(!area)return;
    const ui=this.root.library.ui,scroll=area.scrollTop,visible=this.list(),layout=this.layout(visible);this.keepVisibleSelection(new Set(this.shownItems(layout).map(item=>item.id)));
    const thumbs=new Map([...area.querySelectorAll<HTMLElement>('.uct-item>.uct-thumb')].map(thumb=>[thumb.dataset.itemId!,thumb]));
    area.empty();area.toggleClass('is-list',ui.mode==='list');area.toggleClass('is-grid',ui.mode!=='list');
    if(!visible.length&&!layout.tiles.length&&!layout.groups.some(group=>group.key))area.createDiv({text:this.emptyText(),cls:'uct-empty'});
    if(layout.tiles.length)this.drawTiles(area,layout.tiles);
    for(const group of layout.groups){
      if(group.key)this.sectionHeading(area,group);if(this.isClosed(group))continue;
      if(group.key&&!group.items.length)this.emptySection(area,group);
      for(const item of group.items){this.card(area,item,thumbs.get(item.id)).dataset.section=group.key;thumbs.delete(item.id);}
    }
    for(const thumb of thumbs.values())this.releaseThumb(thumb);
    area.scrollTop=scroll;this.syncItemTotal(visible.length);this.syncSelection();
    const sort=this.panel!.querySelector<HTMLSelectElement>('.uct-sort');if(sort)sort.value=ui.sort;
    const grouping=this.panel!.querySelector<HTMLSelectElement>('.uct-group');if(grouping)grouping.value=ui.group??'folder';
  }
  private sectionHeading(area:HTMLElement,group:ItemGroup){
    const closed=this.isClosed(group),head=area.createDiv({cls:'uct-section'});head.dataset.section=group.key;
    const toggle=this.button(head,'',()=>this.toggleSection(group),'uct-section-toggle');toggle.setAttribute('aria-expanded',String(!closed));
    setIcon(toggle.createSpan({cls:'uct-section-arrow'}),closed?'chevron-right':'chevron-down');
    const icon=toggle.createSpan({cls:'uct-section-icon'});if(group.folder)paintFolderIcon(icon,group.folder);else setIcon(icon,group.kind?kindIcons[group.kind]:'inbox');
    const title=toggle.createSpan({cls:'uct-section-title',text:group.title});if(group.folder)title.dataset.folderTitle=group.folder.id;
    toggle.createSpan({cls:'uct-muted uct-section-count',text:String(group.items.length)});
    if(group.folder)this.button(head,'열기',()=>this.enterFolder(group.folder!.id),'uct-section-open').setAttribute('aria-label',`“${group.folder.name}” 폴더 열기`);
    return head;
  }
  private emptySection(area:HTMLElement,group:ItemGroup){const note=area.createDiv({cls:'uct-muted uct-section-empty',text:'비어 있는 폴더입니다.'});note.dataset.section=group.key;return note;}
  private toggleSection(group:ItemGroup){
    const key=this.view+'/'+group.key;if(!this.closedSections.delete(key))this.closedSections.add(key);
    this.drawItems();this.syncDetail();this.sections().find(head=>head.dataset.section===group.key)?.querySelector<HTMLElement>('button')?.focus({preventScroll:true});
  }
  private sections(){return [...this.panel?.querySelectorAll<HTMLElement>('.uct-section')??[]];}
  /** Corrects titles, counts and tiles after cards were hidden or removed in place. False when the groups on screen are not the ones needed. */
  private syncSections(layout:ItemLayout):boolean{
    const area=this.panel!.querySelector<HTMLElement>('.uct-item-area')!,heads=new Map(this.sections().map(head=>[head.dataset.section,head])),titled=layout.groups.filter(group=>group.key),tiles=[...area.querySelectorAll<HTMLElement>('.uct-tile')];
    if(titled.some(group=>!heads.has(group.key))||heads.size&&!titled.length&&layout.groups[0]?.items.length||tiles.length!==layout.tiles.length)return false;
    const groups=new Map(titled.map(group=>[group.key,group])),notes=new Map([...area.querySelectorAll<HTMLElement>('.uct-section-empty')].map(note=>[note.dataset.section,note]));
    for(const [key,head]of heads){
      const group=groups.get(key!);head.style.display=group?'':'none';if(group)head.querySelector<HTMLElement>('.uct-section-count')?.setText(String(group.items.length));
      const empty=!!group&&!group.items.length&&!this.isClosed(group),note=notes.get(key);
      if(note)note.style.display=empty?'':'none';else if(empty)head.after(this.emptySection(area,group));
    }
    const counts=tiles.length?folderCounts(this.root.library):null;for(const tile of tiles)tile.querySelector<HTMLElement>('.uct-tile-count')?.setText(`자료 ${counts!.get(tile.dataset.folder!)??0}개`);
    return true;
  }
  private drawTiles(area:HTMLElement,folders:LibraryFolder[]){
    const host=area.createDiv({cls:'uct-tiles'}),counts=folderCounts(this.root.library);
    for(const folder of folders){
      const tile=host.createDiv({cls:'uct-tile',attr:{role:'button',tabindex:'0','aria-label':folder.name}});tile.dataset.folder=folder.id;
      paintFolderIcon(tile.createDiv({cls:'uct-tile-icon'}),folder);
      const text=tile.createDiv({cls:'uct-item-text'});text.createEl('strong',{text:folder.name}).dataset.folderTitle=folder.id;text.createDiv({cls:'uct-muted uct-tile-count',text:`자료 ${counts.get(folder.id)??0}개`});
      tile.ondblclick=()=>this.enterFolder(folder.id);
      tile.onkeydown=e=>{if(e.isComposing||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return;if(e.key==='Enter'){e.preventDefault();this.enterFolder(folder.id);}else if(e.key.startsWith('Arrow')){e.preventDefault();this.neighbourCard(tile,e.key)?.focus();}};
    }
  }
  private emptyText(){return this.query?'검색 결과가 없습니다.':'Canvas에서 자료를 모으거나 다른 목록을 선택하세요.';}
  private syncItemTotal(count:number){this.panel?.querySelector<HTMLElement>('.uct-item-total')?.setText(`${count}개 자료`);}
  /** Stops what a preview is still loading or playing before its element goes away. */
  private closePreviewsIn(parent:HTMLElement){for(const [host,close]of this.previewHosts)if(parent.contains(host)){close();this.previewHosts.delete(host);}}
  private releaseThumb(thumb:HTMLElement){this.observer?.unobserve(thumb);this.closePreviewsIn(thumb);}
  private reorder(moved:string[],target:string,side:'before'|'after'){
    const lib=this.root.library,shown=this.list().map(i=>i.id);if(moved.includes(target))return;
    const group=new Set(this.layout().groups.find(g=>g.items.some(i=>i.id===target))?.items.map(i=>i.id));moved=moved.filter(id=>group.has(id));if(!moved.length)return;
    this.change(()=>{if(reorderItems(lib,shown,moved,target,side))lib.ui.sort='manual';});}
  private card(area:HTMLElement,item:StoredItem,kept?:HTMLElement){
    const ui=this.root.library.ui,card=area.createDiv({cls:'uct-item'+(this.selected.includes(item.id)?' is-selected':''),attr:{role:'button','aria-label':itemTitle(item),draggable:'true'}});card.dataset.id=item.id;card.tabIndex=0;if(kept){card.append(kept);kept.dataset.moves=String(Number(kept.dataset.moves??0)+1);}else{const thumb=card.createDiv({cls:'uct-thumb'});thumb.dataset.itemId=item.id;this.observer?.observe(thumb);}if(isCutBundle(item)){const badge=card.createDiv({cls:'uct-cut-badge',attr:{'aria-label':'잘라내기 묶음',title:'잘라내기 묶음'}});setIcon(badge,'scissors');}const caption=item.caption?.trim();if(caption){const badge=card.createDiv({cls:'uct-caption-badge',attr:{'aria-label':caption}});setIcon(badge,'type');card.addClass('has-caption');}const text=card.createDiv({cls:'uct-item-text'});text.createEl('strong',{text:itemTitle(item)});const kind=text.createDiv({cls:'uct-muted uct-kind'});const glyph=kind.createSpan({cls:'uct-kind-icon'});setIcon(glyph,itemKind(item).icon);if(this.kind(item)==='링크 포탈')setIcon(glyph.createSpan({cls:'uct-portal-chain'}),'link');kind.createSpan({text:this.kind(item)+' · '+new Date(item.createdAt).toLocaleDateString()+(this.missing(item)?' · 원본 없음':'')});if(item.label)text.createSpan({text:item.label,cls:'uct-item-label'});if((this.global&&this.query)||(item.folderId!==null&&item.folderId!==this.view&&this.view!=='collect'&&!this.view.startsWith('type:')))text.createDiv({text:this.path(item.folderId),cls:'uct-muted uct-search-path'});if(caption)card.createDiv({cls:'uct-item-caption',text:caption});card.onclick=(e:MouseEvent)=>{this.selected=selectionFromEvent(this.selected,item.id,e,this.shownItems().map(i=>i.id),this.anchor);if(!e.shiftKey)this.anchor=item.id;this.focus=this.selected.includes(item.id)?item.id:this.selected.at(-1)??null;this.clickGuardUntil=Date.now()+350;this.updateSelection(true);};card.onkeydown=e=>this.cardKey(e,card,item);card.ondblclick=e=>{e.preventDefault();e.stopPropagation();this.clickGuardUntil=0;this.updateSelection();if((e.target as HTMLElement).closest('strong'))this.editItemName(item);else openItemPreview(this.root,item.id);};card.oncontextmenu=e=>{e.preventDefault();if(!this.selected.includes(item.id))this.selected=[item.id];const menu=new Menu();menu.addItem(i=>i.setTitle('라벨 · 캡션 편집').onClick(()=>new TagLabelModal(this.root.app,this.root.palette,this.selected).open()));menu.addItem(i=>i.setTitle('이름 변경').onClick(()=>this.editItemName(item)));if(item.type==='card'||item.type==='markdown')menu.addItem(i=>i.setTitle('편집').onClick(()=>this.root.palette.editorManager.openItem(item.id)));if(item.origin?.filePath)menu.addItem(i=>i.setTitle('원본 파일 열기').onClick(()=>this.root.palette.openOriginal(item)));if(item.type==='link'&&item.webLink?.url)menu.addItem(i=>i.setTitle('웹 링크 열기').onClick(()=>this.root.palette.openWebLink(item)));menu.addItem(i=>i.setTitle('삭제').onClick(()=>this.deleteSelected()));this.showMenu(menu,e);};card.onpointerdown=e=>{if(!e.shiftKey||e.button!==0)return;this.pointerDragCleanup?.();this.pointerDragCleanup=beginMiniPointerDrag(card,e,this.shiftDragPlacement(),this.selected.includes(item.id)?this.selected:[item.id]);};card.ondragstart=e=>{const dragged=this.selected.includes(item.id)?this.selected:[item.id];e.dataTransfer?.setData('application/x-uct-items',JSON.stringify(dragged));if(e.dataTransfer)e.dataTransfer.effectAllowed='copyMove';this.root.placement.start(dragged);this.startItemDrag();this.draggingItems=dragged;for(const el of Array.from(area.querySelectorAll<HTMLElement>('.uct-item')))if(dragged.includes(el.dataset.id??''))el.addClass('is-dragging');};card.ondragend=()=>{this.draggingItems=[];area.querySelectorAll('.uct-item.is-dragging').forEach(el=>el.removeClass('is-dragging'));this.clearDropMarks();};const side=(e:DragEvent):'before'|'after'=>{const r=card.getBoundingClientRect();return (ui.mode==='list'?e.clientY-r.top<r.height/2:e.clientX-r.left<r.width/2)?'before':'after';};card.ondragover=e=>{if(!e.dataTransfer?.types.includes('application/x-uct-items'))return;this.clearDropMarks();if(this.draggingItems.includes(item.id)||!this.draggingItems.some(id=>this.itemCard(id)?.dataset.section===card.dataset.section))return;e.preventDefault();card.addClass('is-drop-'+side(e));};card.ondragleave=()=>card.removeClass('is-drop-before','is-drop-after');card.ondrop=e=>{card.removeClass('is-drop-before','is-drop-after');if(!e.dataTransfer?.types.includes('application/x-uct-items'))return;e.preventDefault();e.stopPropagation();try{const moved=JSON.parse(e.dataTransfer.getData('application/x-uct-items'));this.reorder(moved,item.id,side(e));}catch(error){console.error('UCT reorder',error);new Notice('자료 순서를 바꾸지 못했습니다.');}};
    return card;
  }
  /** Enter selects, and opens the large preview of the card that is already selected; Space adds or removes one card; arrows move. */
  private cardKey(e:KeyboardEvent,card:HTMLElement,item:StoredItem){
    if(e.target!==card||e.isComposing)return;
    if(e.key==='Delete'){e.preventDefault();e.stopPropagation();this.deleteSelected();return;}
    if(e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return;
    if(e.key==='Enter'){e.preventDefault();if(this.selected.length===1&&this.selected[0]===item.id){openItemPreview(this.root,item.id);return;}this.selected=[item.id];this.focus=this.anchor=item.id;this.updateSelection();}
    else if(e.key===' '){e.preventDefault();this.selected=this.selected.includes(item.id)?this.selected.filter(id=>id!==item.id):[...this.selected,item.id];this.anchor=item.id;this.focus=this.selected.includes(item.id)?item.id:this.selected.at(-1)??null;this.updateSelection();}
    else if(e.key.startsWith('Arrow')){e.preventDefault();this.neighbourCard(card,e.key)?.focus();}
  }
  private neighbourCard(card:HTMLElement,key:string):HTMLElement|undefined{
    const cards=[...card.closest('.uct-item-area')!.querySelectorAll<HTMLElement>('.uct-item,.uct-tile')].filter(el=>el.offsetParent),at=cards.indexOf(card),step=key==='ArrowRight'||key==='ArrowDown'?1:-1;
    if(key==='ArrowLeft'||key==='ArrowRight')return cards[at+step];
    // In the card view, up and down go to the closest card of the next row.
    const ordered=step>0?cards.slice(at+1):cards.slice(0,at).reverse(),row=ordered.find(el=>el.offsetTop!==card.offsetTop)?.offsetTop;
    return ordered.filter(el=>el.offsetTop===row).sort((a,b)=>Math.abs(a.offsetLeft-card.offsetLeft)-Math.abs(b.offsetLeft-card.offsetLeft))[0];
  }
  private updateSelection(defer=false){window.clearTimeout(this.detailTimer);if(defer){this.markSelected();this.detailTimer=window.setTimeout(()=>this.updateSelection(),350);return;}if(!this.panel)return;this.syncSelection();this.syncDetail();}
  private markSelected(){this.panel?.querySelectorAll<HTMLElement>('.uct-item').forEach(card=>card.toggleClass('is-selected',this.selected.includes(card.dataset.id??'')));}
  private syncSelection(){
    const actions=this.panel?.querySelector<HTMLElement>('.uct-selection-actions');if(actions){actions.empty();if(this.selected.length)this.button(actions,this.selected.length+'개 삭제',()=>this.deleteSelected());}
    this.markSelected();
  }
  /** Keeps the open details, and the preview in them, while the same item stays selected. */
  private syncDetail(){
    if(!this.panel)return;const old=this.panel.querySelector<HTMLElement>('.uct-detail'),item=this.focus&&this.selected.length?this.root.library.items[this.focus]:undefined;
    if(old&&item&&old.dataset.id===item.id){old.querySelector<HTMLElement>('[data-field="보관 위치"]')?.setText(this.path(item.folderId));return;}
    if(old){if(old.querySelector('.uct-name-input'))this.endNameEdit?.(true);this.closePreviewsIn(old);old.remove();}
    this.renderDetail();this.layoutPanels();
  }
  private renderDetail(){
    const lib=this.root.library;const body=this.panel?.querySelector<HTMLElement>('.uct-mini-body');if(!body)return;const focused=this.focus?lib.items[this.focus]:null;if(focused&&this.selected.length){const detail=body.createDiv({cls:'uct-detail'});detail.dataset.id=focused.id;this.button(detail,'×',()=>{this.focus=null;this.selected=[];this.updateSelection();},'uct-detail-close').setAttribute('aria-label','상세 정보 닫기');const large=detail.createDiv({cls:'uct-detail-preview'});void this.preview(large,focused,false,this.generation);const title=detail.createEl('h2',{text:itemTitle(focused)});title.ondblclick=()=>this.editName(title,itemTitle(focused),'자료 이름',name=>this.renameItem(focused.id,name),true);for(const [label,value]of [['모은 날',new Date(focused.createdAt).toLocaleString()],['수정일',new Date(focused.modifiedAt).toLocaleString()],['유형',this.kind(focused)],['모은 곳',focused.origin.canvasPath??focused.origin.filePath??'Canvas'],['보관 위치',this.path(focused.folderId)],['캡션',focused.caption??''],['라벨',focused.label??'']]){const row=detail.createDiv({cls:'uct-field'});row.createEl('label',{text:label});const content=row.createDiv({text:value});content.dataset.field=label;if(label==='유형'){content.addClass('uct-kind');const glyph=content.createSpan({cls:'uct-kind-icon'});content.prepend(glyph);setIcon(glyph,itemKind(focused).icon);if(this.kind(focused)==='링크 포탈')setIcon(glyph.createSpan({cls:'uct-portal-chain'}),'link');}}const missing=this.missing(focused);if(missing){const row=detail.createDiv({cls:'uct-field'});row.createEl('label',{text:'원본 없음'});row.createDiv({text:'원본 파일을 찾지 못했습니다: '+missing});this.button(detail,'원본 다시 연결',()=>openSourceRelink(this.root,missing));}this.button(detail,'라벨 · 캡션 편집',()=>new TagLabelModal(this.root.app,this.root.palette,[focused.id]).open());}
  }
  private storageDivider(sidebar:HTMLElement){
    const grip=sidebar.parentElement!.createDiv({cls:'uct-storage-divider',attr:{role:'separator','aria-label':'보관함 너비 조절','aria-orientation':'vertical',tabindex:'0'}});
    const update=(width:number)=>{const ui=this.root.library.ui;const previous=ui.storageWidth??220;const next=Math.max(180,Math.min(420,width,previous+(ui.mainWidth??360)-240));ui.storageWidth=next;ui.mainX=(ui.mainX??0)+next-previous;ui.mainWidth=(ui.mainWidth??360)-(next-previous);this.panel?.style.setProperty('--uct-storage-width',ui.storageWidth+'px');this.layoutPanels();};
    grip.onkeydown=e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();update((this.root.library.ui.storageWidth??220)+(e.key==='ArrowRight'?10:-10));this.rememberGeometry();}};
    grip.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();grip.setPointerCapture(e.pointerId);const x=e.clientX,width=this.root.library.ui.storageWidth??220;const move=(ev:PointerEvent)=>update(width+ev.clientX-x);const end=()=>{grip.removeEventListener('pointermove',move);grip.removeEventListener('pointerup',end);grip.removeEventListener('pointercancel',end);this.rememberGeometry();};grip.addEventListener('pointermove',move);grip.addEventListener('pointerup',end);grip.addEventListener('pointercancel',end);};
  }
  private layoutPanels(){
    const panel=this.panel;if(!panel)return;const ui=this.root.library.ui;
    const left=ui.left?(ui.storageWidth??220):0,right=panel.querySelector('.uct-detail')?290:0;
    const width=Math.min((ui.mainWidth??360)+left+right+2,innerWidth-16);
    const x=Math.max(8,Math.min((ui.mainX??ui.x??8)-left-1,innerWidth-width-8));
    panel.style.setProperty('--uct-storage-width',(ui.storageWidth??220)+'px');panel.style.width=width+'px';panel.style.left=x+'px';
    ui.width=width;ui.x=x;
  }
  private rememberGeometry(){
    const panel=this.panel;if(!panel)return;const ui=this.root.library.ui;
    const main=panel.querySelector<HTMLElement>('.uct-main')!.getBoundingClientRect();
    Object.assign(ui,{mainWidth:main.width,mainX:main.left,width:panel.offsetWidth,height:panel.offsetHeight,x:parseFloat(panel.style.left),y:parseFloat(panel.style.top)});
    void this.root.saveLibraryView();
  }
  private resizeEdges(panel:HTMLElement){for(const direction of ['n','s','e','w','ne','nw','se','sw']){const grip=panel.createDiv({cls:'uct-resize uct-resize-'+direction,attr:{'aria-label':'Mini 크기 조절 '+direction}});grip.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();const r=panel.getBoundingClientRect(),x=e.clientX,y=e.clientY,minWidth=Math.min(innerWidth-16,Math.max(360,240+(this.root.library.ui.left?(this.root.library.ui.storageWidth??220):0)+(panel.querySelector('.uct-detail')?290:0)+2));grip.setPointerCapture(e.pointerId);const move=(ev:PointerEvent)=>{let l=r.left,t=r.top,right=r.right,b=r.bottom;const dx=ev.clientX-x,dy=ev.clientY-y;if(direction.includes('e'))right=Math.min(innerWidth-8,Math.max(l+minWidth,r.right+dx));if(direction.includes('w'))l=Math.max(8,Math.min(right-minWidth,r.left+dx));if(direction.includes('s'))b=Math.min(innerHeight-8,Math.max(t+320,r.bottom+dy));if(direction.includes('n'))t=Math.max(8,Math.min(b-320,r.top+dy));Object.assign(panel.style,{left:l+'px',top:t+'px',width:right-l+'px',height:b-t+'px'});};const finish=()=>{grip.removeEventListener('pointermove',move);grip.removeEventListener('pointerup',finish);grip.removeEventListener('pointercancel',finish);this.rememberGeometry();};grip.addEventListener('pointermove',move);grip.addEventListener('pointerup',finish);grip.addEventListener('pointercancel',finish);};}}
  private dropFolderBeside(id:string,targetId:string,side:'before'|'after'){if(!id||id===targetId)return;let moved=false;this.change(()=>{moved=placeFolder(this.root.library,id,targetId,side);});if(!moved)new Notice('폴더를 자기 하위 폴더 옆으로는 옮길 수 없습니다.');}
  private dropFolder(id:string,parentId:string|null){if(!id||id===parentId||this.root.library.folders.find(f=>f.id===id)?.parentId===parentId)return;let moved=false;this.change(()=>{moved=moveFolder(this.root.library,id,parentId);if(moved&&parentId)this.setCollapsed([...this.collapsed].filter(folder=>folder!==parentId));});if(!moved&&parentId)new Notice('폴더를 자기 안이나 하위 폴더 안으로는 옮길 수 없습니다.');}
  /** The folder appears in the list at once and its name is typed there; Esc leaves the given name, as in Windows. */
  private newFolder(parentId:string|null){
    this.endNameEdit?.(true);const lib=this.root.library,folder:LibraryFolder={id:uid(),name:newFolderName(lib,parentId),parentId};
    this.change(()=>{lib.folders.push(folder);if(parentId)this.expandTo(parentId,true);},()=>{this.drawSidebar();if(this.view===parentId)this.drawItems();});
    if(!lib.ui.left)this.showStorage(true);
    this.editFolderName(folder);
  }
  /** Opens every folder above this one, so its row can be seen; `self` opens the folder too. */
  private expandTo(id:string,self=false){
    const next=new Set(this.collapsed),folders=new Map(this.root.library.folders.map(f=>[f.id,f]));
    for(let at=self?id:folders.get(id)?.parentId??null;at&&folders.has(at);at=folders.get(at)!.parentId)next.delete(at);
    this.setCollapsed(next);
  }
  private newFolderMenu(event:MouseEvent,title:string,parentId:string|null){
    event.preventDefault();const menu=new Menu();menu.addItem(i=>i.setTitle(title).setIcon('folder-plus').onClick(()=>this.newFolder(parentId)));this.showMenu(menu,event);
  }
  private deleteSelected(){
    const removed=this.selected.map(id=>this.root.library.items[id]).filter((item):item is StoredItem=>!!item);if(!removed.length)return;
    new ConfirmDeleteModal(this.root.app,removed.map(item=>itemTitle(item)),removed.filter(item=>item.cutFromCanvas).length,()=>{
      this.change(()=>{for(const item of removed)delete this.root.library.items[item.id];this.selected=[];this.focus=null;});
      undoNotice(`Mini 자료 ${removed.length}개를 삭제했습니다.`,()=>this.restoreItems(removed));
    }).open();
  }
  private removeFolder(folder:LibraryFolder){
    const viewed=this.view===folder.id,pinned=this.pinned,fallback=folder.parentId??'collect';let removed!:ReturnType<typeof deleteFolder>;
    this.change(()=>{removed=deleteFolder(this.root.library,folder.id);if(viewed){this.view=fallback;this.pinned=false;this.showPinButton();}});const {items,folders,undo}=removed;
    undoNotice(`폴더 “${folder.name}” 삭제.${items?` 자료 ${items}개를 Inbox로 옮겼습니다.`:''}${folders?` 하위 폴더 ${folders}개는 한 단계 위로 올렸습니다.`:''}`,()=>this.change(()=>{undo();if(viewed&&this.view===fallback){this.view=folder.id;this.pinned=pinned;this.showPinButton();}}));
  }
  /** A folder may have been deleted in the meantime; its items then come back in Inbox, as they would have moved there. */
  private restoreItems(items:StoredItem[]){const lib=this.root.library,folders=new Set(lib.folders.map(f=>f.id));this.change(()=>{for(const item of items){if(item.folderId!==null&&!folders.has(item.folderId))item.folderId=null;lib.items[item.id]=item;}});}
  private dragWindow(handle:HTMLElement){handle.onpointerdown=e=>{if(e.button!==0||(e.target as HTMLElement).closest('button'))return;e.preventDefault();const panel=this.panel!;const box=panel.getBoundingClientRect(),x=e.clientX,y=e.clientY;const move=(ev:PointerEvent)=>{panel.style.left=Math.max(0,Math.min(window.innerWidth-panel.offsetWidth-8,box.left+ev.clientX-x))+'px';panel.style.top=Math.max(0,Math.min(window.innerHeight-panel.offsetHeight-8,box.top+ev.clientY-y))+'px';};const up=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',up);this.rememberGeometry();};document.addEventListener('pointermove',move);document.addEventListener('pointerup',up);};}
  private async preview(host:HTMLElement,item:StoredItem,compact:boolean,generation:number){
    let thumbnailKey:string|undefined;
    const valid=()=>generation===this.generation&&host.isConnected;
    // Obsidian adds a plugin's stylesheet only after onload, so a Mini that was left open is drawn unstyled first. A picture measured then would be kept distorted on disk.
    while(!getComputedStyle(host).getPropertyValue('--uct-line')){await nextFrame();if(!valid())return;}
    // A card just put in a new place, or a group not yet scaled to its card, has no final layout; freezing it then would keep a wrong picture on disk.
    const unscaled=()=>!!host.querySelector('.cp-canvas-snapshot__stage:not([style*="scale("])');
    const inPlace=()=>{const moves=host.dataset.moves;return ()=>valid()&&host.dataset.moves===moves&&!unscaled();};
    const display=(data:string)=>{if(!valid())return;this.previewHosts.get(host)?.();this.previewHosts.delete(host);host.empty();host.createEl('img',{cls:'uct-cached-thumbnail',attr:{src:data,alt:itemTitle(item),draggable:'false'}});};
    if(compact){try{this.thumbnails??=new ThumbnailCache(thumbnailCacheDirectory(this.root.basePath,this.root.manifest.id),()=>this.root.placement.active);const box=host.getBoundingClientRect(),style=getComputedStyle(host),appearance=JSON.stringify([document.body.classList.contains('theme-dark'),style.fontFamily,style.fontSize,...['--font-text','--font-interface','--font-monospace','--text-normal','--background-primary','--background-secondary','--interactive-accent'].map(name=>style.getPropertyValue(name))]);thumbnailKey=this.thumbnails.key(item,this.root.app,hasOwnText(item)&&item.origin?.filePath?'own-text':'front',box.width,box.height,appearance);const image=await this.thumbnails.get(thumbnailKey);if(!valid())return;if(image){const decoded=new Image();decoded.src=image;try{await decoded.decode();if(valid())display(image);return;}catch{await this.thumbnails.invalidate(thumbnailKey);}}}catch{thumbnailKey=undefined;}}
    const component=new Component();component.load();const cleanup:(()=>void)[]=[];this.previewHosts.set(host,()=>{for(const fn of cleanup)fn();host.querySelectorAll<HTMLMediaElement>('video,audio').forEach(p=>{p.pause();p.removeAttribute('src');p.load();});component.unload();});
    try{const path=hasOwnText(item)?null:item.origin?.filePath??item.sourceReferencePath;const file=path?this.root.app.vault.getAbstractFileByPath(path):null;
      if(file instanceof TFile&&file.extension.toLowerCase()==='pdf'){const entry=this.root.modules.pdf.pool.acquire(file);cleanup.push(entry.release);const pdf=await entry.document;if(generation!==this.generation||!host.isConnected)return;const page=await pdf.getPage(1);if(generation!==this.generation||!host.isConnected)return;const viewport=page.getViewport({scale:compact?.45:.8}),canvas=host.createEl('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);const task=page.render({canvasContext:canvas.getContext('2d'),viewport});cleanup.push(()=>task.cancel());await task.promise;return;}
      if(file instanceof TFile&&mediaKind(file.name)==='audio'){const audio=host.createEl('audio',{attr:{src:this.root.app.vault.getResourcePath(file)}});audio.controls=!compact;if(compact)host.createSpan({text:'♫ '+file.name});return;}
      let rendered:any=item.uctPreviewGroup?{...item,type:'group',group:item.uctPreviewGroup,cutFromCanvas:false}:{...item,cutFromCanvas:false};if(file instanceof TFile&&file.extension.toLowerCase()==='md'){rendered={...rendered,type:'markdown',content:await this.root.app.vault.cachedRead(file)};}if(compact&&(item.type==='card'||file instanceof TFile&&file.extension.toLowerCase()==='md')){const node={id:'preview',type:file?'file':'text',file:file?.path,text:rendered.content??'',x:0,y:0,width:400,height:280};rendered={...rendered,type:'group',group:{bounds:{width:400,height:280},nodes:[node],edges:[]}};}if(!host.isConnected)return;const target=!compact&&(rendered.type==='markdown'||rendered.type==='card')?host.createDiv({cls:'uct-markdown-preview markdown-rendered'}):host;await new PreviewService(this.root.app,component,this.root.modules.pdf.pool).render(target,rendered,compact);
    }catch(error:any){thumbnailKey=undefined;if(error?.name!=='RenderingCancelledException'&&host.isConnected&&generation===this.generation)host.setText('미리보기를 열 수 없습니다.');}
    finally{if(compact&&thumbnailKey)while(valid()&&unscaled())await nextFrame();if(compact&&thumbnailKey&&valid())this.thumbnails?.capture(thumbnailKey,host,inPlace(),display);}
  }
}
