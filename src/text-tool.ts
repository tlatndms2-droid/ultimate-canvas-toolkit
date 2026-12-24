import {FuzzySuggestModal,Notice,setIcon,setTooltip,type App,type Plugin} from 'obsidian';
import {LINE_HEIGHT,anchorRect,draggedPercent,draggedSize,drawnWidth,isTextData,largestPercent,newStyle,percentOf,readStyle,scaledPercent,sizeOf,type Rect,type TextStyle} from './text-model';
import {newCardScale} from './canvas-options-model';
import type {CanvasOptionStore} from './canvas-options';
import {BASE,MAX,MIN,type FontState} from './card-font-model';
import {installedFonts} from './composition';
import {holdCanvasKeys} from './typing-scope';

// Canvas Text Tool 0.1.0 (tlatndms2-droid/obsidian-canvas-text-tool), moved into UCT: transparent text without a
// border, made with the T button. Its cards (`cdtText`) are read and written in the same form. What differs:
// - The text fits the box only while the box is dragged, and it is measured the same way until the end, so nothing jumps
//   on release. The original also refitted when typing ended; here typing keeps the size and the box grows.
// - The panel holds only the font. It opens and closes as the original did; the toolbar button also sets the font.

const ORIGINAL_ID='canvas-text-tool',STYLE_ID='uct-text-style',FONT_BUTTON_CLASS='uct-text-font';
const CONTROLS='.canvas-card-menu,.canvas-controls,.canvas-menu,.uct-size-popover,.uct-text-panel,.cdt-toolbar,.cdt-panel,.cdt-layers,.cdt-history';
interface Host extends Plugin{options:CanvasOptionStore;canvasRuntime:any;canvasView():any;usesDefaultHotkey(command:string):boolean}
interface LegacySizes{state(key:string|null):FontState;drop(key:string):void}
/** `saved` is what the card holds, `style` what is shown; they differ only while an old card font size applies. */
interface Start{node:any;percent:number;saved:any;style:TextStyle;rect:Rect}

export const isText=(node:any)=>isTextData({type:node?.getData?.().type,cdtText:node?.unknownData?.cdtText});
const rectOf=(node:any):Rect=>({x:node.x,y:node.y,width:node.width,height:node.height});

/** One size change of one or more texts: preview any number of times, then keep or take back. */
export class TextScale{
  private starts:Start[];
  constructor(private tool:TextTool,private view:any,nodes:any[]){
    this.starts=nodes.map(node=>({node,percent:tool.percent(view,node),saved:node.unknownData.cdtText,style:tool.style(view,node),rect:rectOf(node)}));
  }
  get count(){return this.starts.length;}
  set(percent:number){for(const start of this.starts)this.tool.resize(start.node,start,percent);}
  setBox(dx:number,dy:number,direction:string){
    for(const start of this.starts)this.tool.fitText(start.node,start,draggedSize(start.rect,dx,dy,direction),direction);
  }
  restore(){
    for(const start of this.starts)this.tool.restore(start.node,start);
  }
  commit(){
    const changed=this.starts.filter(({node,percent,rect})=>this.tool.percent(this.view,node)!==percent||node.width!==rect.width||node.height!==rect.height);
    if(!changed.length)return;
    for(const {node} of changed)this.tool.dropLegacy(this.view,node);
    this.view.canvas.requestSave();
  }
}

class FontModal extends FuzzySuggestModal<string>{
  constructor(app:App,private fonts:string[],private choose:(font:string)=>void){super(app);this.setPlaceholder('폰트 검색');}
  getItems(){return ['',...this.fonts];}
  getItemText(font:string){return font||'Obsidian 기본';}
  renderSuggestion(match:any,el:HTMLElement){super.renderSuggestion(match,el);if(match.item)el.style.fontFamily=JSON.stringify(match.item);}
  onChooseItem(font:string){this.choose(font);}
}

/** The font of the chosen texts and of the next one. Open from the T button or an edit until it is closed or nothing is chosen. */
class TextPanel{
  private el:HTMLElement|null=null;private select!:HTMLSelectElement;private releaseKeys:(()=>void)|null=null;private fonts:string[]=[];
  constructor(private tool:TextTool,private canvas:any){}
  get isOpen(){return !!this.el;}
  open(){
    if(this.el){this.show();return;}
    const el=this.el=this.canvas.wrapperEl.createEl('aside',{cls:'uct-text-panel',attr:{'aria-label':'텍스트 속성'}}) as HTMLElement;
    // Otherwise the Canvas below takes the press, the double-click or the wheel.
    for(const type of ['pointerdown','click','dblclick','wheel','contextmenu'])el.addEventListener(type,event=>event.stopPropagation());
    const head=el.createDiv({cls:'uct-text-panel__head'});head.createEl('strong',{text:'텍스트'});
    this.button(head,'x','텍스트 속성 닫기',()=>this.close());
    const row=el.createEl('label',{cls:'uct-text-panel__field'});row.createSpan({text:'폰트'});
    this.select=row.createEl('select',{cls:'dropdown',attr:{'aria-label':'폰트'}});
    this.select.addEventListener('change',()=>{this.tool.setFont(this.canvas,this.tool.selectedTexts(this.canvas),this.select.value);this.returnFocus();});
    // Delete and the like would reach the chosen cards while the list has the keyboard.
    el.addEventListener('focusin',()=>{this.releaseKeys??=this.tool.holdKeys();});
    el.addEventListener('focusout',()=>this.release());
    this.button(row,'refresh-cw','설치 폰트 새로고침',()=>void this.load(true));
    this.show();void this.load();
  }
  close(){
    if(!this.el)return;
    const focused=this.el.contains(this.el.ownerDocument.activeElement);
    this.el.remove();this.el=null;this.release();if(focused)this.returnFocus();
  }
  private release(){this.releaseKeys?.();this.releaseKeys=null;}
  /** Back to the text being typed, or to the Canvas. */
  private returnFocus(){
    const editor=[...this.canvas.selection].find((node:any)=>node.isEditing)?.child?.editMode?.cm;
    if(editor)editor.focus();else this.canvas.wrapperEl.focus();
  }
  private button(parent:HTMLElement,icon:string,label:string,action:()=>void){
    const button=parent.createEl('button',{cls:'clickable-icon'});setIcon(button,icon);setTooltip(button,label);
    button.addEventListener('click',event=>{event.preventDefault();action();});
  }
  private async load(refresh=false){
    const fonts=await installedFonts(refresh);
    if(!fonts.length){new Notice('설치된 폰트 목록을 읽지 못했습니다.');return;}
    this.fonts=fonts;this.show();
  }
  show(){
    if(!this.el)return;
    const used=new Set(this.tool.selectedTexts(this.canvas).map(node=>readStyle(node.unknownData.cdtText).fontFamily)),mixed=used.size>1;
    const current=mixed?'':[...used][0]??this.tool.nextFont;
    this.select.empty();
    if(mixed){const option=this.select.createEl('option',{text:'여러 폰트'});option.disabled=option.selected=true;}
    // A font that is not installed here still shows by its name.
    for(const font of new Set(['',...(current?[current]:[]),...this.fonts]))this.select.createEl('option',{value:font,text:font||'Obsidian 기본'});
    if(!mixed)this.select.value=current;
  }
}

/** The T button and the drag that makes a text, for one Canvas tab. */
class TextSession{
  armed=false;private button:HTMLElement|null=null;private band:HTMLElement|null=null;private stopDrag:(()=>void)|null=null;
  readonly panel:TextPanel;
  private down=(event:PointerEvent)=>this.start(event);
  private keydown=(event:KeyboardEvent)=>{
    // The main window's keys go through main.ts, which knows what else is open; a separate window has only this listener.
    if(this.win!==window&&this.tool.handleKey(event,this.view))return;
    if(event.key==='Escape'&&(this.armed||this.stopDrag)&&!event.isComposing){event.preventDefault();event.stopImmediatePropagation();this.disarm();this.syncPanel();}
    else if(event.key==='Escape'&&this.panel.isOpen&&!event.isComposing&&!(event.target as HTMLElement).closest('.modal'))this.panel.close();
  };
  syncPanel(){
    const chosen=this.canvas.selection.size;
    if(this.armed||this.stopDrag||chosen&&this.tool.selectedTexts(this.canvas).length===chosen)this.panel.show();else this.panel.close();
  }
  constructor(private tool:TextTool,public view:any){
    this.panel=new TextPanel(tool,view.canvas);
    view.canvas.wrapperEl.addEventListener('pointerdown',this.down,true);
    this.win.addEventListener('keydown',this.keydown,true);
  }
  private get canvas(){return this.view.canvas;}
  private get win(){return this.canvas.wrapperEl.ownerDocument.defaultView as Window;}
  sync(){
    const wanted=this.tool.enabled&&!this.canvas.readonly;
    if(!wanted)this.panel.close();else if(this.panel.isOpen)this.panel.show();
    if(!wanted){this.disarm();this.button?.remove();this.button=null;return;}
    if(this.button?.isConnected||!this.canvas.cardMenuEl)return;
    const button=this.button=this.canvas.cardMenuEl.createDiv({cls:'canvas-card-menu-button uct-text-button',attr:{role:'button',tabindex:'0','aria-pressed':'false'}}) as HTMLElement;
    setIcon(button,'type');setTooltip(button,'텍스트 만들기 (T) · 누른 뒤 캔버스에서 드래그',{placement:'top'});
    button.addEventListener('click',()=>this.toggle());
    button.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();this.toggle();}});
  }
  toggle(){if(this.armed){this.disarm();this.syncPanel();}else this.arm();}
  private arm(){
    if(this.canvas.readonly)return;
    // The drawing tool bar leaves its drawing mode when it hears this, as it did for the original plugin.
    this.canvas.wrapperEl.dispatchEvent(new CustomEvent('canvas-text-tool:activate',{bubbles:true}));
    this.armed=true;this.show();this.panel.open();
  }
  private show(){this.button?.setAttribute('aria-pressed',String(this.armed));this.canvas.wrapperEl.classList.toggle('uct-text-armed',this.armed);}
  disarm(){this.armed=false;this.stopDrag?.();this.show();}
  private start(event:PointerEvent){
    const {canvas,win}=this;
    if(!this.armed||event.button!==0||!event.isPrimary||canvas.isHoldingSpace||(event.target as HTMLElement).closest(CONTROLS))return;
    event.preventDefault();event.stopImmediatePropagation();
    for(const node of canvas.nodes.values())if(node.isEditing)node.blur();
    canvas.deselectAll();
    const from=canvas.posFromEvt(event),wrapper=canvas.wrapperEl.getBoundingClientRect(),{pointerId,clientX,clientY}=event;
    const band=this.band=canvas.wrapperEl.createDiv({cls:'uct-text-band'}) as HTMLElement;
    let to=from,percent=this.tool.usualPercent,height=0;
    const move=(pointer:PointerEvent)=>{
      if(pointer.pointerId!==pointerId)return;
      pointer.preventDefault();pointer.stopImmediatePropagation();
      to=canvas.posFromEvt(pointer);percent=draggedPercent(Math.abs(to.y-from.y),canvas.scale,this.tool.base,this.tool.usualPercent);
      // Past the largest size the text stops growing, and so does the box that is shown.
      height=Math.abs(to.y-from.y);if(percent===MAX)height=Math.min(height,sizeOf(MAX,this.tool.base)*LINE_HEIGHT);
      Object.assign(band.style,{left:Math.min(clientX,pointer.clientX)-wrapper.left+'px',top:clientY-(to.y<from.y?height*canvas.scale:0)-wrapper.top+'px',width:Math.abs(pointer.clientX-clientX)+'px',height:height*canvas.scale+'px',fontSize:sizeOf(percent,this.tool.base)*canvas.scale+'px'});
      band.setText(`가 ${percent}%`);
    };
    const end=(pointer:PointerEvent)=>{
      if(pointer.pointerId!==pointerId)return;
      move(pointer);this.disarm();
      this.tool.create(this.view,{x:Math.min(from.x,to.x),y:to.y<from.y?from.y-height:from.y},percent,drawnWidth(Math.abs(to.x-from.x),canvas.scale,sizeOf(percent,this.tool.base)));
    };
    const cancel=()=>this.disarm();
    win.addEventListener('pointermove',move,true);win.addEventListener('pointerup',end,true);win.addEventListener('pointercancel',cancel,true);
    this.stopDrag=()=>{
      this.stopDrag=null;band.remove();this.band=null;
      win.removeEventListener('pointermove',move,true);win.removeEventListener('pointerup',end,true);win.removeEventListener('pointercancel',cancel,true);
    };
  }
  destroy(){this.disarm();this.panel.close();this.button?.remove();this.canvas.wrapperEl.removeEventListener('pointerdown',this.down,true);this.win.removeEventListener('keydown',this.keydown,true);}
}

export class TextTool{
  private sessions=new Map<any,TextSession>();private painted=new Map<any,()=>void>();private editing=new Map<any,{view:any;text:string;height:number}>();
  private frames=new WeakSet<Document>();private resized=new WeakSet<any>();private noticeShown=false;private wasOriginalOn=false;
  legacy:LegacySizes|null=null;
  constructor(private host:Host){}
  /** The original plugin draws the same cards. UCT rests while it is on, so nothing is drawn or resized twice. */
  get originalOn(){return !!(this.host.app as any).plugins?.enabledPlugins?.has(ORIGINAL_ID);}
  get enabled(){return this.host.options.values.textTool&&!this.originalOn;}
  get base(){return parseFloat(getComputedStyle(document.body).getPropertyValue('--font-text-size'))||16;}
  get usualPercent(){return newCardScale(this.host.options.values);}
  owns(node:any){return !this.originalOn&&isText(node);}

  get originalChanged(){return this.originalOn!==this.wasOriginalOn;}

  sync(){
    const original=this.originalOn;
    if(original&&!this.noticeShown&&this.host.options.values.textTool){this.noticeShown=true;new Notice('Canvas Text Tool 플러그인이 켜져 있어 UCT 텍스트 도구는 쉽니다. Canvas Text Tool을 끄면 UCT가 이어받습니다.');}
    if(original)for(const node of [...this.painted.keys()])this.unpaint(node);
    const views=new Set<any>(this.host.canvasRuntime.all());
    for(const [view,session] of this.sessions)if(!views.has(view)){session.destroy();this.sessions.delete(view);}
    for(const view of views){if(!this.sessions.has(view))this.sessions.set(view,new TextSession(this,view));this.sessions.get(view)!.sync();}
    if(original!==this.wasOriginalOn){this.wasOriginalOn=original;this.onTakeOver?.();}
  }
  /** T is a plain letter, so it only counts while the Canvas itself has the keyboard. */
  canStart(view:any){
    if(!view?.canvas)return false;
    const active=view.canvas.wrapperEl.ownerDocument.activeElement;
    return this.enabled&&this.sessions.has(view)&&!view.canvas.readonly&&this.host.app.workspace.activeLeaf?.view===view
      &&!active?.closest('input,textarea,select,[contenteditable=true],.modal,.menu,iframe')&&![...view.canvas.nodes.values()].some((node:any)=>node.isEditing);
  }
  toggle(view:any){this.sessions.get(view)?.toggle();}
  /** T by its place on the keyboard, so it also works while Korean is on. */
  handleKey(event:KeyboardEvent,view:any){
    if(event.code!=='KeyT'||event.defaultPrevented||event.repeat||event.isComposing||event.altKey||event.ctrlKey||event.shiftKey||event.metaKey)return false;
    if(!this.host.usesDefaultHotkey('create-text')||!this.canStart(view))return false;
    event.preventDefault();event.stopImmediatePropagation();this.toggle(view);return true;
  }

  private legacyKey(view:any,node:any){return JSON.stringify([view.file?.path,node.id]);}
  /** Before the merge a text could also have a card font size, and that one was shown. */
  private legacyScale(view:any,node:any){if(this.resized.has(node))return null;const state=this.legacy?.state(this.legacyKey(view,node));return state&&state.scale!==BASE?state.scale:null;}
  dropLegacy(view:any,node:any){this.legacy?.drop(this.legacyKey(view,node));}
  style(view:any,node:any):TextStyle{
    const style=readStyle(node.unknownData.cdtText),scale=this.legacyScale(view,node);
    return scale===null?style:{...style,size:sizeOf(scale,this.base)};
  }
  percent(view:any,node:any){
    return this.legacyScale(view,node)??percentOf(readStyle(node.unknownData.cdtText).size,this.base);
  }
  private write(node:any,style:TextStyle){node.unknownData.cdtText={...style};this.applyStyle(node,style);}
  /** Back to how a size change found the card. */
  restore(node:any,start:Start){this.resized.delete(node);this.write(node,start.saved);this.applyStyle(node,start.style);node.moveAndResize(start.rect);}

  resize(node:any,start:Start,percent:number){
    if(percent===start.percent){this.restore(node,start);return;}
    this.resized.add(node);this.write(node,{...start.style,size:sizeOf(percent,this.base),autoFit:false});
    const ratio=percent/start.percent,scaled={width:start.rect.width*ratio,height:start.rect.height*ratio};
    // The user's own box grows with the text, so the lines break at the same places.
    if(start.style.wrap){this.place(node,{...start.rect,width:Math.ceil(scaled.width),height:Math.ceil(scaled.height)});this.fitBox(node);}
    else node.moveAndResize({...start.rect,...this.measure(node)??scaled});
  }
  /** The card moves on screen at the next frame; measuring needs it now. */
  private place(node:any,rect:Rect){node.moveAndResize(rect);node.render();}
  /** The largest text that fits the dragged box. The box stays as dragged unless even the smallest text is higher. */
  fitText(node:any,start:Start,box:{width:number;height:number},direction:string){
    if(box.width===start.rect.width&&box.height===start.rect.height){this.restore(node,start);return;}
    this.resized.add(node);
    const style:TextStyle={...start.style,autoFit:false,words:true,...(start.style.hug?{wrap:true}:{})};
    this.applyStyle(node,style);this.place(node,anchorRect(start.rect,box,direction));
    const sizer=node.isEditing?null:node.nodeEl.querySelector('.markdown-preview-sizer') as HTMLElement|null;
    let percent=scaledPercent(start.percent,start.rect,box),height=box.height;
    if(sizer?.offsetHeight){
      const {classList,style:css}=node.nodeEl as HTMLElement,room=box.height-2*style.padding;
      const show=(value:number)=>css.setProperty('--uct-text-size',sizeOf(value,this.base)+'px');
      const fits=(value:number)=>{show(value);return sizer.scrollWidth<=sizer.clientWidth&&sizer.offsetHeight<=room;};
      classList.add('uct-text-measure');const whole=largestPercent(fits);classList.remove('uct-text-measure');
      // A word longer than the box may break.
      percent=whole??largestPercent(fits)??MIN;show(percent);height=Math.max(height,sizer.offsetHeight+2*style.padding);
    }
    this.write(node,{...style,size:sizeOf(percent,this.base)});
    if(height!==box.height)this.place(node,anchorRect(start.rect,{width:box.width,height},direction));
  }
  /** Size of the shown text; null when the card is not drawn or its box is the user's own. */
  private measure(node:any,lowest:number=this.editing.get(node)?.height??node.height){
    if(!node.unknownData.cdtText?.hug||!node.nodeEl?.isConnected)return null;
    const content=node.isEditing?this.frame(node)?.querySelector<HTMLElement>('.cm-content'):node.nodeEl.querySelector('.markdown-preview-sizer') as HTMLElement|null;
    if(!content?.offsetWidth||!content.offsetHeight)return null;
    const height=Math.ceil(content.offsetHeight);
    // While typing, the box gives back only the height that this typing added.
    return node.unknownData.cdtText.wrap?{width:node.width,height:Math.max(height,lowest)}:{width:Math.ceil(content.offsetWidth)+4,height};
  }
  private fitBox(node:any,lowest?:number){
    const size=this.measure(node,lowest);
    if(!size||(size.width===node.width&&size.height===node.height))return false;
    node.moveAndResize({x:node.x,y:node.y,...size});return true;
  }

  create(view:any,at:{x:number;y:number},percent:number,drawn:number|null=null){
    const {canvas}=view,size=sizeOf(percent,this.base),height=Math.round(size*LINE_HEIGHT);
    const node=canvas.createTextNode({pos:at,size:{width:drawn??Math.max(12,Math.round(size)),height},text:'',save:false,focus:false});
    node.unknownData.cdtText=newStyle(size,this.host.options.values.textFont,drawn!==null);
    node.attach();node.render();this.paint(view,node);
    canvas.selectOnly(node);node.startEditing();
  }

  /** Called whenever the card font module looks at a card, which is also when Obsidian draws or edits it. */
  paint(view:any,node:any){
    if(!this.owns(node)){if(this.painted.has(node))this.unpaint(node);return;}
    if(!this.painted.has(node))this.painted.set(node,this.adopt(view,node));
    this.applyStyle(node,this.style(view,node));
    if(node.isEditing){if(!this.editing.has(node)){this.editing.set(node,{view,text:node.text,height:node.height});this.sessions.get(view)?.panel.open();}this.watchEditor(node);}
    else if(this.editing.has(node))this.finishEditing(node);
  }
  /** Cards whose editor may have just opened, loaded or closed. */
  refresh(view:any){for(const node of this.painted.keys())if(node.canvas===view.canvas&&(node.isEditing||this.editing.has(node)))this.paint(view,node);}
  private adopt(view:any,node:any){
    const tool=this,had=Object.hasOwn(node,'onResizePointerdown'),original=node.onResizePointerdown;
    const wrapped=function(this:any,event:PointerEvent,direction:string){
      if(!tool.owns(node))return original.call(this,event,direction);
      if(!event.isPrimary||event.button!==0)return;
      event.preventDefault();
      tool.dragBox(view,node,event,direction);
    };
    node.onResizePointerdown=wrapped;
    // Obsidian's own fitting reads the card in a way that does not suit a text; here the height closes in on the text.
    const hadFit=Object.hasOwn(node,'onResizeDblclick'),originalFit=node.onResizeDblclick;
    const fitted=function(this:any,event:MouseEvent,direction:string){
      if(!tool.owns(node))return originalFit.call(this,event,direction);
      event.preventDefault();if(/^(top|bottom)$/.test(direction)&&!node.isEditing&&tool.fitBox(node,0))node.canvas.requestSave();
    };
    node.onResizeDblclick=fitted;
    // Undo and redo write the old data straight into the card.
    const hadData=Object.hasOwn(node,'setData'),originalData=node.setData;
    const withStyle=function(this:any,...args:any[]){
      const result=originalData.apply(this,args);
      if(tool.painted.has(node)&&tool.owns(node)){tool.applyStyle(node,tool.style(view,node));tool.onScaled?.(view);tool.syncPanel(node.canvas);}
      return result;
    };
    node.setData=withStyle;
    return ()=>{
      if(node.onResizeDblclick===fitted){if(hadFit)node.onResizeDblclick=originalFit;else delete node.onResizeDblclick;}
      if(node.setData===withStyle){if(hadData)node.setData=originalData;else delete node.setData;}
      if(node.onResizePointerdown===wrapped){if(had)node.onResizePointerdown=original;else delete node.onResizePointerdown;}
    };
  }
  private unpaint(node:any){
    this.painted.get(node)?.();this.painted.delete(node);this.editing.delete(node);
    node.nodeEl.classList.remove('uct-text','uct-text-hug','uct-text-wrap','uct-text-words');for(const name of ['--uct-text-size','--uct-text-font','--uct-text-padding'])node.nodeEl.style.removeProperty(name);
    this.frame(node)?.getElementById(STYLE_ID)?.remove();
  }
  private frame(node:any):Document|null{return node.contentEl?.querySelector('iframe')?.contentDocument??null;}
  private applyStyle(node:any,style:TextStyle){
    const font=style.fontFamily?JSON.stringify(style.fontFamily):'var(--font-text)',{classList,style:css}=node.nodeEl as HTMLElement;
    classList.add('uct-text');classList.toggle('uct-text-hug',!!style.hug);classList.toggle('uct-text-wrap',!!style.wrap);classList.toggle('uct-text-words',!!style.words);
    for(const [name,value] of [['--uct-text-size',style.size+'px'],['--uct-text-font',font],['--uct-text-padding',style.padding+'px']])if(css.getPropertyValue(name)!==value)css.setProperty(name,value);
    const frame=node.isEditing?this.frame(node):null;if(!frame?.head)return;
    let sheet=frame.getElementById(STYLE_ID);
    if(!sheet){sheet=frame.createElement('style');sheet.id=STYLE_ID;frame.head.append(sheet);}
    const text=editorCss(style,font);if(sheet.textContent!==text)sheet.textContent=text;
  }
  private watchEditor(node:any){
    const frame=this.frame(node);if(!frame?.querySelector('.cm-content')||this.frames.has(frame))return;
    this.frames.add(frame);
    frame.addEventListener('keydown',event=>{
      if(event.isComposing||event.key!=='Escape')return;
      event.preventDefault();event.stopImmediatePropagation();node.blur();node.canvas.wrapperEl.focus();this.sessions.get(node.canvas.view)?.panel.close();
    },true);
    // The box follows the text while it is typed, so nothing changes when typing ends.
    const observer=new (frame.defaultView as any).ResizeObserver(()=>{if(node.isEditing)this.fitBox(node);});
    observer.observe(frame.querySelector('.cm-content')!);this.fitBox(node);
  }
  private finishEditing(node:any){
    const {view,text,height}=this.editing.get(node)!;this.editing.delete(node);
    const {canvas}=view;if(canvas.nodes.get(node.id)!==node)return;
    if(!String(node.text??'').trim()){canvas.removeNode(node);canvas.requestSave();return;}
    if(node.text===text&&!node.unknownData.cdtText.hug)return;
    // Blank ends show only in the editor, so the box would jump each time the editor opens or closes.
    if(node.unknownData.cdtText.hug&&/\s$/.test(node.text)){node.setText(node.text.trimEnd());canvas.requestSave();}
    // The preview is drawn a moment after the editor closes.
    let tries=0,last=rectOf(node);const settle=()=>{
      if(node.isEditing||canvas.nodes.get(node.id)!==node)return;
      // The user changed the box meanwhile.
      if(node.width!==last.width||node.height!==last.height)return;
      // Measured from the height before typing, as blank ends were taken off and the preview may still show the old text.
      const changed=node.unknownData.cdtText.hug?this.fitBox(node,height):this.growBox(node);last=rectOf(node);
      if(changed)canvas.requestSave();
      if(++tries<4)window.setTimeout(settle,80);
    };
    window.setTimeout(settle,20);
  }
  /** Text from the original plugin keeps the box the user made, and the box only grows when the text no longer fits. */
  private growBox(node:any){
    const preview=node.nodeEl.querySelector('.markdown-preview-view') as HTMLElement|null;if(!preview?.clientHeight)return false;
    const missing=preview.scrollHeight-preview.clientHeight;if(missing<=0)return false;
    node.moveAndResize({...rectOf(node),height:node.height+missing});return true;
  }
  private dragBox(view:any,node:any,event:PointerEvent,direction:string){
    const {canvas}=view,win=node.nodeEl.ownerDocument.defaultView as Window,from=canvas.posFromEvt(event),{pointerId}=event;
    if(node.isEditing)node.blur();
    canvas.selectOnly(node);
    const scale=new TextScale(this,view,[node]);
    const move=(pointer:PointerEvent)=>{
      if(pointer.pointerId!==pointerId)return;
      pointer.preventDefault();pointer.stopImmediatePropagation();
      const to=canvas.posFromEvt(pointer);scale.setBox(to.x-from.x,to.y-from.y,direction);this.onScaled?.(view);
    };
    const stop=()=>{for(const [type,listener] of listeners)win.removeEventListener(type,listener as any,true);};
    const cancel=()=>{stop();scale.restore();this.onScaled?.(view);};
    const listeners:[string,any][]=[['pointermove',move],['pointerup',(pointer:PointerEvent)=>{if(pointer.pointerId!==pointerId)return;move(pointer);stop();scale.commit();}],['pointercancel',cancel],
      ['keydown',(key:KeyboardEvent)=>{if(key.key==='Escape'){key.preventDefault();key.stopImmediatePropagation();cancel();}}]];
    for(const [type,listener] of listeners)win.addEventListener(type,listener,true);
  }
  /** Asks for every card to be looked at again after the original plugin was switched on or off. */
  onTakeOver:(()=>void)|null=null;
  /** Lets the badge show the new number. */
  onScaled:((view:any)=>void)|null=null;

  holdKeys(){return holdCanvasKeys(this.host.app);}
  /** The font a new text starts with. */
  get nextFont(){return this.host.options.values.textFont;}
  selectedTexts(canvas:any):any[]{return [...canvas.selection].filter(node=>this.owns(node));}
  /** Called when the selection toolbar is drawn, which is also when the selection changes. */
  syncPanel(canvas:any){const session=this.sessions.get(canvas.view);if(session?.panel.isOpen)session.syncPanel();}

  /** Font button for the selection toolbar, only when every selected card is a text. */
  fontButton(canvas:any){
    const nodes=[...canvas.selection];
    if(canvas.readonly||!nodes.length||!nodes.every(node=>this.owns(node)))return null;
    const button=activeDocument.createElement('button');button.className='clickable-icon '+FONT_BUTTON_CLASS;setIcon(button,'case-sensitive');setTooltip(button,'폰트',{placement:'top'});
    button.addEventListener('click',()=>void this.chooseFont(canvas,nodes));
    return button;
  }
  private async chooseFont(canvas:any,nodes:any[]){
    const fonts=await installedFonts();
    if(!fonts.length){new Notice('설치된 폰트 목록을 읽지 못했습니다.');return;}
    new FontModal(this.host.app,fonts,font=>this.setFont(canvas,nodes,font)).open();
  }
  setFont(canvas:any,nodes:any[],font:string){
    for(const node of nodes){if(canvas.nodes.get(node.id)!==node)continue;const style={...readStyle(node.unknownData.cdtText),fontFamily:font};node.unknownData.cdtText=style;this.applyStyle(node,this.style(canvas.view,node));this.fitBox(node);}
    if(nodes.length)canvas.requestSave();
    // The next text starts with the font used last, as in the original plugin.
    void this.host.options.set({textFont:font});this.syncPanel(canvas);
  }
  destroy(){
    for(const session of this.sessions.values())session.destroy();this.sessions.clear();
    for(const [node] of this.editing)if(node.isEditing&&!String(node.text??'').trim()&&!node.getData().text){node.blur();node.canvas.removeNode(node);}
    for(const node of [...this.painted.keys()])this.unpaint(node);
  }
}

function editorCss({size,hug,wrap,words,padding}:TextStyle,font:string){
  const ink='#000000',darkInk='#ffffff';
  return `body{--uct-ink:${ink}}body.theme-dark{--uct-ink:${darkInk}}
html,body,.view-content,.markdown-source-view,.cm-editor,.cm-scroller{background:transparent!important}html,body{margin:0!important}
.markdown-source-view.mod-inside-iframe{--font-text-size:${size}px;--font-text:${font};--text-normal:var(--uct-ink);--h1-color:var(--uct-ink);--h2-color:var(--uct-ink);--h3-color:var(--uct-ink);--bold-color:var(--uct-ink);font-family:${font}!important;font-size:${size}px!important;padding:0!important}
.markdown-source-view.mod-inside-iframe .cm-editor{height:auto!important;min-height:0!important;font-size:${size}px!important}
.cm-content{padding:0!important;min-height:0!important}.cm-line{font-family:inherit}.cm-content,.cm-content span,.cm-line{color:var(--uct-ink)!important;caret-color:var(--uct-ink)!important}
.cm-scroller{padding:0!important;scrollbar-gutter:auto!important;overflow:${hug?'hidden':'auto'}!important}.cm-sizer{min-height:0!important;padding:0!important}
`+(hug?`.cm-scroller,.cm-line{line-height:${LINE_HEIGHT}!important}`:'')
    +(words?'.cm-content,.cm-line{word-break:keep-all!important;overflow-wrap:anywhere!important}':'')
    // As in the preview, a space at the end of a line takes no room; otherwise the lines break earlier while editing.
    +(hug&&wrap?'.cm-content.cm-lineWrapping{white-space:pre-wrap!important}':'')
    +(hug&&!wrap?`.cm-sizer,.cm-contentContainer{width:max-content!important;max-width:none!important}.cm-content.cm-lineWrapping{white-space:pre!important;width:max-content!important;max-width:none!important;flex-shrink:0!important}`:'')+(padding?'':'.cm-line{padding-block:0!important}.cm-line:not(.HyperMD-list-line){padding-inline:0!important}');
}

export function registerTextTool(host:Host){
  const tool=new TextTool(host),{workspace}=host.app,sync=()=>tool.sync();
  workspace.onLayoutReady(sync);
  for(const event of ['layout-change','file-open','active-leaf-change'])host.registerEvent(workspace.on(event as any,sync));
  host.register(host.options.onChange(sync));
  // Obsidian does not announce that a plugin was switched on or off.
  host.registerInterval(window.setInterval(()=>{if(tool.originalChanged)sync();},1000));
  // No default hotkey here: Obsidian swallows a hotkey's letter even when the command refuses, so T could not be typed anywhere.
  // `handleKey` listens for T on the Canvas instead.
  host.addCommand({id:'create-text',name:'텍스트 만들기',checkCallback:checking=>{
    const view=host.canvasView();if(!tool.canStart(view))return false;if(!checking)tool.toggle(view);return true;
  }});
  host.register(()=>tool.destroy());
  return tool;
}
