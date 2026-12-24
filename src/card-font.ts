import {Notice,type Plugin} from 'obsidian';
import {join} from 'node:path';
import {holdCanvasKeys} from './typing-scope';
import type {CanvasOptionStore} from './canvas-options';
import {TextScale,type TextTool} from './text-tool';
import {queueJsonWrite} from './json-write';
import {BASE,DEFAULT,DRAG_STEP_PX,clampScale,copySizes,decodeSizes,dragScale,migrateOriginalSizes,resize,sameSize,scaleCard,setSize,stateWithSize,supports,type CardSize,type FontState,type Pair} from './card-font-model';

// Canvas Card Font 0.1.4 (tlatndms2-droid/canvas-card-font), moved into UCT. The badge, the drag,
// the commands and their names are the same. Two things differ:
// - A size is remembered by canvas file and card id only. The original also used the portal space,
//   so a card lost its size when it was put into a portal or taken out (its id stays the same).
// - When a portal is cloned, pasted or moved to another canvas, the portal module reports the new
//   card ids and the sizes are copied to them.
// Sizes stay in their own small file. Writing them into the cards would save the whole canvas file
// (brainsystem.canvas is 78 MB) on every change.

const ORIGINAL_ID='canvas-card-font';
interface Change{key:string;start:CardSize;end:CardSize}
interface Group{scope:string;changes:Change[];texts:TextScale;cleanup:()=>void}
interface Host extends Plugin{rootDir:string;basePath:string;portal:any;canvasRuntime:any;options:CanvasOptionStore;textTool:TextTool;readJSON(relative:string,fallback?:any):Promise<any>}

interface Badge{node:any;element:HTMLElement;key:string|null;endTyping?:(save:boolean)=>void}

class CanvasCards {
  canvas:any;element:HTMLElement;win:Window&typeof globalThis;painted=new Map<any,HTMLElement>();appliedSizes=new WeakMap<any,Pair>();
  editorStyles=new Map<any,HTMLStyleElement>();badges=new Map<any,Badge>();frame:number|null=null;
  scan=false;space:string|undefined;observer:MutationObserver;onFrameLoad:(event:Event)=>void;
  constructor(public fonts:CardFont,public view:any){
    this.canvas=view.canvas;this.element=this.canvas.canvasEl;this.win=this.element.ownerDocument.defaultView as any;
    this.startDrag=this.startDrag.bind(this);
    this.onFrameLoad=event=>{if((event.target as HTMLElement).tagName==='IFRAME')this.schedule();};
    this.element.addEventListener('load',this.onFrameLoad,true);
    this.observer=new this.win.MutationObserver(records=>{
      let scan=false,refresh=false;
      for(const record of records){
        const target=record.target as HTMLElement;
        if(target===this.element&&record.type==='childList')scan=true;
        if(record.type==='childList'&&target.classList?.contains('markdown-embed-content'))refresh=true;
        if(target.classList?.contains('canvas-node')||target===this.canvas.wrapperEl){if(record.type==='attributes'||record.removedNodes.length)refresh=true;}
      }
      if(scan||refresh)this.schedule(scan);
    });
    this.observer.observe(this.canvas.wrapperEl,{subtree:true,childList:true,attributes:true,attributeFilter:['class']});
    this.refresh(true);
  }
  schedule(scan=false){
    this.scan||=scan;
    if(this.frame!==null)return;
    this.frame=this.win.requestAnimationFrame(()=>{this.frame=null;const shouldScan=this.scan;this.scan=false;this.refresh(shouldScan);});
  }
  scope(){return this.fonts.scope(this.view);}
  key(node:any,scope=this.scope()){return scope&&supports(node)?JSON.stringify([...scope,node.id]):null;}
  selected():any[]{
    const {canvas}=this,scope=this.scope();
    if(canvas.readonly||!scope||!canvas.selection?.size)return [];
    const selected=[...canvas.selection];
    if(selected.some((node:any)=>node?.isEditing))return [];
    return selected.filter((node:any)=>this.key(node,scope)&&typeof node.resize==='function');
  }
  clearPaint(node:any){
    this.clearEditorStyle(node);
    const content=this.painted.get(node);if(!content)return;
    content.classList.remove('ccf-scaled');content.style.removeProperty('--ccf-font-scale');this.painted.delete(node);
  }
  clearEditorStyle(node:any){this.editorStyles.get(node)?.remove();this.editorStyles.delete(node);}
  paintEditor(node:any,scale:string){
    // Current Obsidian builds mount the native inline editor in its own document.
    const doc=node.isEditing&&node.contentEl.querySelector('iframe.embed-iframe.is-controlled')?.contentDocument;
    if(!doc?.head){this.clearEditorStyle(node);return;}
    let style=this.editorStyles.get(node);
    if(!style||style.ownerDocument!==doc||!style.isConnected){this.clearEditorStyle(node);style=doc.createElement('style') as HTMLStyleElement;doc.head.appendChild(style);this.editorStyles.set(node,style);}
    const size=`calc(var(--ccf-editor-font-base) * ${scale})`;
    const css='body { --ccf-editor-font-base: var(--font-text-size, 16px); }\n'+
      `.markdown-source-view.mod-inside-iframe { --font-text-size: ${size}; }\n`+
      `.markdown-source-view.mod-inside-iframe .cm-editor { font-size: ${size}; }`;
    if(style.textContent!==css)style.textContent=css;
  }
  paint(node:any,scope:string[]|null){
    this.fonts.host.textTool.paint(this.view,node);
    const key=this.key(node,scope),state=this.fonts.state(key);
    if(state.to&&this.appliedSizes.get(node)!==state.to&&typeof node.resize==='function'){
      this.appliedSizes.set(node,state.to);
      // A native manual resize takes precedence over a saved automatic size.
      if(sameSize(node,state.from))resize(node,state.to);
    }
    const icon=node.nodeEl?.querySelector(':scope > .cp-large-icon');
    if(icon&&node.nodeEl.style.getPropertyValue('--cp-card-scale')!==String(state.scale/BASE)){
      node.nodeEl.style.setProperty('--cp-card-scale',String(state.scale/BASE));this.fonts.redrawPortal(this.view);
    }
    if(state.scale===BASE||!node.contentEl||node.nodeEl.parentElement!==this.element){this.clearPaint(node);return;}
    if(this.painted.get(node)!==node.contentEl)this.clearPaint(node);
    const scale=String(state.scale/BASE);
    node.contentEl.style.setProperty('--ccf-font-scale',scale);node.contentEl.classList.add('ccf-scaled');
    this.painted.set(node,node.contentEl);this.paintEditor(node,scale);
  }
  refresh(scan=false){
    const scope=this.scope(),label=JSON.stringify(scope);
    // A portal is still swapping its cards. The change notice may already be gone, so look again shortly.
    if(!scope&&this.fonts.switching(this.view))this.win.setTimeout(()=>this.schedule(true),100);
    if(this.space!==label){this.space=label;scan=true;}
    if(scan){
      for(const node of this.painted.keys())if(this.canvas.nodes.get(node.id)!==node||node.nodeEl.parentElement!==this.element)this.clearPaint(node);
      for(const node of this.canvas.nodes.values())if(node.nodeEl.parentElement===this.element||this.fonts.state(this.key(node,scope)).to)this.paint(node,scope);
    }else{
      for(const [node,content] of this.painted)if(node.isEditing||this.editorStyles.has(node))this.paintEditor(node,content.style.getPropertyValue('--ccf-font-scale'));
    }
    if(!scan)this.fonts.host.textTool.refresh(this.view);
    const selected=this.selected(),mounted=new Set(selected.filter(node=>node.nodeEl.parentElement===this.element));
    for(const [node,badge] of this.badges)if(!mounted.has(node)||badge.key!==this.key(node,scope)||badge.element.parentElement!==node.nodeEl){badge.endTyping?.(true);badge.element.remove();this.badges.delete(node);}
    for(const node of mounted){
      if(this.badges.has(node))continue;
      const element=this.element.ownerDocument.createElement('span');
      element.className='ccf-size';element.title='누른 채 위로 끌어 확대 · 아래로 끌어 축소 · 더블클릭해 수치 입력';
      element.addEventListener('click',event=>event.stopPropagation());
      const badge:Badge={node,element,key:this.key(node,scope)};
      element.addEventListener('dblclick',event=>{event.stopPropagation();this.typeScale(badge);});
      node.nodeEl.append(element);this.badges.set(node,badge);
    }
    if(this.badges.size)this.win.addEventListener('pointerdown',this.startDrag,true);else this.win.removeEventListener('pointerdown',this.startDrag,true);
    this.updateBadges();
  }
  updateBadges(){for(const badge of this.badges.values())this.updateBadge(badge);}
  updateBadge(badge?:Badge){
    if(!badge||badge.endTyping)return;
    const text=`${this.fonts.scaleOf(this.view,badge.node)}%`;
    if(badge.element.textContent!==text)badge.element.textContent=text;
  }
  /** Type the % instead of dragging. Like a drag, it applies to every selected card. */
  typeScale(badge:Badge){
    const nodes=this.selected();
    if(badge.endTyping||!nodes.length)return;
    this.fonts.commit();
    const input=this.element.ownerDocument.createElement('input');
    input.className='ccf-input';input.inputMode='numeric';input.setAttribute('aria-label','글자 크기 %');
    input.value=String(this.fonts.scaleOf(this.view,badge.node));
    const releaseKeys=holdCanvasKeys(this.fonts.host.app);
    badge.endTyping=save=>{
      badge.endTyping=undefined;releaseKeys();
      const scale=save?clampScale(input.value):null;
      input.remove();this.updateBadge(badge);
      if(scale!==null)this.fonts.setScale(this,nodes,scale);
      else if(save&&input.value.trim())new Notice('숫자를 입력해 주세요.');
    };
    input.addEventListener('pointerdown',event=>event.stopPropagation());
    input.addEventListener('blur',()=>badge.endTyping?.(true));
    input.addEventListener('keydown',event=>{
      event.stopPropagation();
      if(event.isComposing||event.key!=='Enter'&&event.key!=='Escape')return;
      event.preventDefault();badge.endTyping?.(event.key==='Enter');this.canvas.wrapperEl.focus();
    });
    badge.element.replaceChildren(input);input.focus({preventScroll:true});input.select();
  }
  applyKey(key:string){
    const [path,id]=JSON.parse(key),scope=this.scope();
    if(!scope||scope[0]!==path)return;
    const node=this.canvas.nodes.get(id);
    if(node)this.paint(node,scope);
    this.updateBadge(this.badges.get(node));
  }
  startDrag(event:PointerEvent){
    const target=event.target as HTMLElement;
    if(!target?.classList?.contains('ccf-size')||event.button!==0||!event.isPrimary||this.canvas.isHoldingSpace)return;
    // A press on the edge of the badge while typing must not start a drag or move the card.
    const typing=[...this.badges.values()].some(badge=>badge.element===target&&badge.endTyping);
    if(typing){event.preventDefault();event.stopImmediatePropagation();return;}
    const selected=this.selected(),anchor=selected.find(node=>this.badges.get(node)?.element===target);
    if(!anchor||this.key(anchor)!==this.badges.get(anchor)!.key)return;
    event.preventDefault();event.stopImmediatePropagation();
    this.fonts.drag(this,anchor,selected,event);
  }
  removeBadges(){for(const badge of this.badges.values()){badge.endTyping?.(false);badge.element.remove();}this.badges.clear();this.win.removeEventListener('pointerdown',this.startDrag,true);}
  dispose(){
    this.observer.disconnect();this.element.removeEventListener('load',this.onFrameLoad,true);
    if(this.frame!==null)this.win.cancelAnimationFrame(this.frame);
    this.removeBadges();for(const node of this.painted.keys())this.clearPaint(node);
  }
}

export class CardFont {
  committed=new Map<string,FontState>();visible=new Map<string,FontState>();views=new Map<any,CanvasCards>();
  history=new Map<string,{undo:Change[][];redo:Change[][]}>();renames=new Set<{to:string}>();queue:Promise<void>=Promise.resolve();
  writes=new Map<string,Promise<void>>();pending:Group|null=null;generation=0;versions=new Map<string,number>();loaded=false;loading:Promise<void>|null=null;stopped=false;noticeShown=false;
  constructor(public host:Host){}
  get file(){return this.host.rootDir+'/card-font.json';}
  available(){return this.loaded&&!this.stopped&&!this.originalOn();}
  /** The original plugin paints the same cards. Run only while it is off, so sizes are not applied twice. */
  originalOn(){return !!(this.host.app as any).plugins?.enabledPlugins?.has(ORIGINAL_ID);}
  async load(){
    const saved=await this.host.readJSON(this.file);
    if(saved){this.committed=decodeSizes(saved);}
    else{
      // First start: carry over the sizes Canvas Card Font saved. Its own file is left as it is.
      const original=await this.host.readJSON(this.host.app.vault.configDir+'/plugins/'+ORIGINAL_ID+'/data.json');
      if(original){
        const spaces=await this.cardSpaces(original);
        this.committed=migrateOriginalSizes(original,(path,id)=>spaces.get(path)?.get(id));
        await this.save(this.committed);
      }
    }
    this.visible=new Map(this.committed);this.loaded=true;
  }
  /** Where each card is now (root or a portal id), read only for canvases that have two entries for one card. */
  async cardSpaces(original:any){
    const counts=new Map<string,number>(),paths=new Set<string>();
    for(const entry of original?.sizes??[]){const id=entry?.[0];if(!Array.isArray(id))continue;const key=JSON.stringify([id[0],id[2]]);counts.set(key,(counts.get(key)??0)+1);if(counts.get(key)===2)paths.add(id[0]);}
    const spaces=new Map<string,Map<string,string|null>>();
    for(const path of paths){
      const data=await this.host.readJSON(path).catch(()=>null),where=new Map<string,string|null>();
      for(const node of data?.nodes??[])where.set(node.id,null);
      for(const [portal,record] of Object.entries<any>(data?.canvasPortal?.portals??{}))for(const node of record?.graph?.nodes??[])where.set(node.id,portal);
      spaces.set(path,where);
    }
    return spaces;
  }
  switching(view:any){const session=this.host.portal?.sessions?.get?.(view);return !!session&&(session.busy||session.switching);}
  scope(view:any):string[]|null{
    const path=view.file?.path;
    if(!path||[...this.renames].some(move=>path===move.to||path.startsWith(move.to+'/')))return null;
    const session=this.host.portal?.sessions?.get?.(view);
    // Cards are being swapped while a portal opens or closes.
    if(session&&(session.busy||session.switching||session.v?.file?.path!==path))return null;
    return [path];
  }
  /** The portal module sizes the icon of its cards. */
  redrawPortal(view:any){const portal=this.host.portal,session=portal?.sessions?.get?.(view);if(session)portal.queue(session);}
  syncViews(){
    if(this.stopped)return;
    if(this.originalOn()){
      if(!this.noticeShown){this.noticeShown=true;new Notice('Canvas Card Font 플러그인이 켜져 있어 UCT 카드 글자 크기는 쉽니다. Canvas Card Font를 끄면 UCT가 이어받습니다.');}
      for(const controller of this.views.values())controller.dispose();this.views.clear();return;
    }
    if(!this.loaded){this.loading??=this.load().then(()=>this.syncViews(),error=>{console.error('UCT card font: load failed',error);new Notice('카드 글자 크기를 불러오지 못했습니다.');});return;}
    const live=new Set(this.host.app.workspace.getLeavesOfType('canvas').map(leaf=>leaf.view as any));
    for(const [view,controller] of this.views)if(!live.has(view)||view.canvas!==controller.canvas){controller.dispose();this.views.delete(view);}
    for(const view of live){
      if(!view.canvas?.canvasEl||!view.file)continue;
      if(!this.views.has(view))this.views.set(view,new CanvasCards(this,view));else this.views.get(view)!.schedule();
    }
  }
  /** The % shown on the badge. A text keeps its own size, everything else is in the saved sizes. */
  scaleOf(view:any,node:any){const {textTool}=this.host;return textTool.owns(node)?textTool.percent(view,node):this.state(this.views.get(view)?.key(node)??null).scale;}
  private cards(nodes:any[]){return nodes.filter(node=>!this.host.textTool.owns(node));}
  private texts(view:CanvasCards,nodes:any[]){return new TextScale(this.host.textTool,view.view,nodes.filter(node=>this.host.textTool.owns(node)));}
  /** Forget a saved size without touching the card. */
  drop(key:string){
    const state=this.state(key);if(state===DEFAULT)return;
    this.paint(key,DEFAULT);this.persist('',[{key,start:{state,size:[1,1]},end:{state:DEFAULT,size:[1,1]}}],'change');
  }
  state(key:string|null):FontState{return (key&&this.visible.get(key))||DEFAULT;}
  paint(key:string,state:FontState,prior?:Pair,size?:Pair){
    setSize(this.visible,key,state);
    if(prior&&size){
      const [path,id]=JSON.parse(key);
      for(const view of this.views.values()){const scope=view.scope(),node=view.canvas.nodes.get(id);if(scope?.[0]===path&&sameSize(node??{},prior))resize(node,size);}
    }
    for(const view of this.views.values())view.applyKey(key);
  }
  snapshot(view:CanvasCards,nodes:any[]):Change[]{
    const nativeSizes=new Map<string,Pair>(view.canvas.data?.nodes?.map((node:any)=>[node.id,[node.width,node.height]]));
    return nodes.map(node=>{const key=view.key(node)!,state=this.state(key),size:Pair=[node.width,node.height];return {key,start:{state,size,native:nativeSizes.get(node.id)},end:{state,size}};});
  }
  drag(view:CanvasCards,anchor:any,nodes:any[],event:PointerEvent){
    this.commit();
    const scope=JSON.stringify(view.scope()),startScale=this.scaleOf(view.view,anchor);
    const {pointerId,clientY}=event,target=event.target as HTMLElement,{win}=view;
    const group:Group={scope,changes:this.snapshot(view,this.cards(nodes)),texts:this.texts(view,nodes),cleanup:()=>{}};
    let previousSteps=0;
    const move=(pointer:PointerEvent)=>{
      if(pointer.pointerId!==pointerId)return;
      if(JSON.stringify(view.scope())!==scope)return this.cancel();
      pointer.preventDefault();pointer.stopImmediatePropagation();
      const distance=clientY-pointer.clientY,steps=Math.trunc(distance/DRAG_STEP_PX);
      if(steps===previousSteps)return;
      previousSteps=steps;
      const next=dragScale(startScale,distance,this.host.options.values.snap);
      if(steps===0)group.texts.restore();else group.texts.set(next);
      view.updateBadges();
      for(const change of group.changes){const nextCard=steps===0?change.start:scaleCard(change.start,next);this.paint(change.key,nextCard.state,change.end.size,nextCard.size);change.end=nextCard;}
    };
    const finish=(pointer:PointerEvent)=>{if(pointer.pointerId!==pointerId)return;move(pointer);if(this.pending===group)this.commit();};
    const interrupt=(pointer:PointerEvent)=>{if(pointer.pointerId===pointerId)this.cancel();};
    const escape=(key:KeyboardEvent)=>{if(key.key!=='Escape'||key.isComposing)return;key.preventDefault();key.stopImmediatePropagation();this.cancel();};
    const blur=()=>this.cancel();
    const listeners:[string,any][]=[['pointermove',move],['pointerup',finish],['pointercancel',interrupt],['lostpointercapture',interrupt],['keydown',escape],['blur',blur]];
    group.cleanup=()=>{
      for(const [type,handler] of listeners)win.removeEventListener(type,handler,true);
      target.classList.remove('is-dragging');
      if(target.hasPointerCapture(pointerId))target.releasePointerCapture(pointerId);
    };
    this.pending=group;
    for(const [type,handler] of listeners)win.addEventListener(type,handler,true);
    target.classList.add('is-dragging');target.setPointerCapture(pointerId);
  }
  setScale(view:CanvasCards,nodes:any[],scale:number){
    const scope=JSON.stringify(view.scope()),live=nodes.filter(node=>view.canvas.nodes.get(node.id)===node&&view.key(node));
    const changes=this.snapshot(view,this.cards(live)).map(change=>({...change,end:scaleCard(change.start,scale)}));
    const texts=this.texts(view,live);texts.set(scale);texts.commit();view.updateBadges();
    for(const {key,start,end} of changes)this.paint(key,end.state,start.size,end.size);
    this.persist(scope,changes,'change');
  }
  /** A card just made at its final size: remember only the %, there is nothing to resize or undo. */
  startWith(canvas:any,id:string,scale:number){
    const path=canvas.view?.file?.path;
    if(!path||scale===BASE||!this.available())return;
    const key=JSON.stringify([path,id]),state={scale};
    this.paint(key,state);
    this.persist('',[{key,start:{state:DEFAULT,size:[1,1]},end:{state,size:[1,1]}}],'change');
  }
  takePending(){const group=this.pending;if(!group)return null;this.pending=null;group.cleanup();return group;}
  cancel(){const group=this.takePending();group?.texts.restore();for(const change of group?.changes??[])this.paint(change.key,change.start.state,change.end.size,change.start.size);for(const view of group?this.views.values():[])view.updateBadges();}
  commit(){const group=this.takePending();if(!group)return;group.texts.commit();this.persist(group.scope,group.changes,'change');}
  save(sizes:Map<string,FontState>){
    // Compact JSON, like the original file, so one change stays one small write.
    const raw=JSON.stringify({version:3,sizes:[...sizes].map(([key,value])=>[JSON.parse(key),value])});
    return queueJsonWrite(this.writes,this.file,join(this.host.basePath,this.file),raw);
  }
  persist(scope:string,changes:Change[],action:'change'|'undo'|'redo',operation:Change[]|null=null){
    changes=changes.filter(({start,end})=>JSON.stringify(start.state)!==JSON.stringify(end.state));
    if(!changes.length)return;
    const generation=++this.generation;
    for(const {key} of changes)this.versions.set(key,generation);
    const run=async()=>{
      const history=this.history.get(scope)??{undo:[],redo:[]};
      let savedChanges=false;
      try{
        if((action==='undo'||action==='redo')&&history[action].at(-1)!==operation)return;
        const update=new Map(this.committed);
        for(const {key,end} of changes)setSize(update,key,end.state);
        await this.save(update);
        this.committed=update;savedChanges=true;this.history.set(scope,history);
        if(action==='undo')history.redo.push(history.undo.pop()!);
        else if(action==='redo')history.undo.push(history.redo.pop()!);
        else{history.undo.push(changes);history.redo.length=0;}
      }catch(error){
        console.error('UCT card font: save failed',error);
        new Notice('카드 글자 크기를 저장하지 못했습니다. 마지막 저장값으로 돌아갑니다.');
      }finally{
        for(const {key,start,end} of changes){
          if(this.versions.get(key)!==generation)continue;
          this.versions.delete(key);
          if(savedChanges||this.pending?.changes.some(change=>change.key===key))continue;
          const saved=this.committed.get(key)??DEFAULT;
          if(saved!==end.state){const restored=saved===start.state?start.size:saved.to??start.size;this.paint(key,saved,end.size,restored);}
        }
      }
    };
    this.queue=this.queue.then(run);
  }
  runCommand(action:'undo'|'redo'|'reset',checking:boolean){
    const view=this.views.get(this.host.app.workspace.activeLeaf?.view),nodes=view?.selected();
    if(!view||!nodes?.length)return false;
    const scope=JSON.stringify(view.scope());
    const operation=action==='reset'?null:this.history.get(scope)?.[action].at(-1)??null;
    if(action==='reset'?!nodes.some(node=>this.scaleOf(view.view,node)!==BASE):!operation)return false;
    if(!checking){
      this.commit();
      if(action==='reset'){this.setScale(view,nodes,BASE);return true;}
      let changes:Change[]=action==='undo'?operation!.map(({key,start,end})=>({key,start:end,end:start}))
        :operation!.slice();
      if(operation){
        const nativeSizes=new Map<string,Pair>(view.canvas.data?.nodes?.map((node:any)=>[node.id,[node.width,node.height]]));
        changes=changes.map(change=>{
          const id=JSON.parse(change.key)[1],native=nativeSizes.get(id),node=view.canvas.nodes.get(id);
          if(!native||!node||!sameSize(node,change.start.size))return change;
          const {end}=change;
          return {...change,end:{...end,state:stateWithSize(end.state.scale,native,end.size)}};
        });
      }
      for(const {key,start,end} of changes)this.paint(key,end.state,start.size,end.size);
      this.persist(scope,changes,action as 'undo'|'redo',operation);
    }
    return true;
  }
  /** A portal clone, paste or move to another canvas gave cards new ids (portal module `uctIdsCopied`). */
  idsCopied(targetPath:string,ids?:Map<string,string>){
    if(!this.loaded||!ids?.size)return;
    const copied=copySizes(this.committed,targetPath,ids);
    if(!copied.length)return;
    const changes:Change[]=copied.map(([key,state])=>({key,start:{state:DEFAULT,size:[1,1]},end:{state,size:[1,1]}}));
    for(const [key,state] of copied)setSize(this.visible,key,state);
    // No undo entry: undoing the portal operation removes the new cards, and their sizes do no harm.
    this.persist('',changes,'change');
    for(const view of this.views.values())view.schedule(true);
  }
  rename(path:string,oldPath:string){
    const rename={to:path};
    const moveKey=(key:string)=>{const identity=JSON.parse(key);if(identity[0]!==oldPath&&!identity[0].startsWith(oldPath+'/'))return key;identity[0]=path+identity[0].slice(oldPath.length);return JSON.stringify(identity);};
    const move=<T>(entries:Map<string,T>)=>new Map([...entries].map(([key,value])=>[moveKey(key),value]));
    this.commit();this.renames.add(rename);
    this.queue=this.queue.then(async()=>{
      try{
        if(![...this.committed.keys()].some(key=>key!==moveKey(key)))return;
        const updated=move(this.committed);
        await this.save(updated);
        this.committed=updated;this.visible=move(this.visible);this.history.clear();
      }catch(error){
        console.error('UCT card font: rename failed',error);
        new Notice('Canvas 이름 변경에 맞춰 카드 글자 크기를 옮기지 못했습니다.');
      }finally{
        this.renames.delete(rename);
        for(const view of this.views.values())view.schedule(true);
      }
    });
  }
  flush(){this.commit();return this.queue;}
  unload(){this.stopped=true;void this.flush();for(const view of this.views.values())view.dispose();this.views.clear();}
}

export function registerCardFont(host:Host){
  const fonts=new CardFont(host),workspace=host.app.workspace,sync=()=>fonts.syncViews();
  workspace.onLayoutReady(sync);
  host.registerEvent(workspace.on('layout-change',sync));
  host.registerEvent(workspace.on('file-open',sync));
  host.registerEvent(workspace.on('css-change',()=>{for(const view of fonts.views.values())view.schedule(true);}));
  host.registerEvent(workspace.on('active-leaf-change',()=>{fonts.commit();sync();}));
  host.registerEvent(workspace.on('quit',(tasks:any)=>tasks.add(()=>fonts.flush())));
  host.registerEvent(host.app.vault.on('rename',(file:any,oldPath:string)=>{if(fonts.loaded&&(file.extension==='canvas'||'children' in file))fonts.rename(file.path,oldPath);}));
  host.register(host.canvasRuntime.subscribe(({view,kinds}:{view:any;kinds:Set<string>})=>fonts.views.get(view)?.schedule(kinds.has('space')||kinds.has('graph'))));
  host.textTool.legacy=fonts;host.textTool.onTakeOver=()=>{for(const view of fonts.views.values())view.schedule(true);};host.textTool.onScaled=view=>fonts.views.get(view)?.updateBadges();
  if(host.portal)host.portal.uctIdsCopied=(path:string,ids?:Map<string,string>)=>fonts.idsCopied(path,ids);
  host.addCommand({id:'undo-card-font',name:'카드 글자 크기 되돌리기',checkCallback:checking=>fonts.runCommand('undo',checking)});
  host.addCommand({id:'redo-card-font',name:'카드 글자 크기 다시 실행',checkCallback:checking=>fonts.runCommand('redo',checking)});
  host.addCommand({id:'reset-card-font',name:'카드 글자 크기 100%로 복원',checkCallback:checking=>fonts.runCommand('reset',checking)});
  host.register(()=>fonts.unload());
  return fonts;
}
