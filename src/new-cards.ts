import {setTooltip,type Plugin} from 'obsidian';
import {BASE,MAX,MIN,clampScale} from './card-font-model';
import {newCardScale} from './canvas-options-model';
import type {CanvasOptionStore} from './canvas-options';
import {holdCanvasKeys} from './typing-scope';
import type {CardFont} from './card-font';
import {watchEditingState} from './card-tools';

// What a new text card starts with: its size (%) and auto resize.
interface Host extends Plugin{canvasView():any;metadata(path:string,id:string,view:any):any;spaceKey(path:string,view:any):string;palette:any;options:CanvasOptionStore;cardFont:CardFont;canvasRuntime:any;modules:Record<string,any>}

const SLIDER_MAX=400;
/** Advanced Canvas has the same auto resize with its own default; while it is on, it decides. */
export const advancedCanvasOn=(app:any)=>!!app.plugins?.enabledPlugins?.has('advanced-canvas');

const startFields=(host:Host)=>host.options.values.newCardAutoResize&&!advancedCanvasOn(host.app)?{dynamicHeight:true}:null;
const startScale=(host:Host)=>host.cardFont.available()?newCardScale(host.options.values):BASE;

/** Every card the user makes on the Canvas goes through createTextNode; UCT's own copies pass focus:false and keep their size. */
function patchCreation(host:Host,canvas:any){
  const proto=Object.getPrototypeOf(canvas);if(!proto||proto.__uctNewCards||typeof proto.createTextNode!=='function')return;
  const original=proto.createTextNode;
  const patched=function(this:any,options:any){
    if(options?.focus===false)return original.call(this,options);
    const scale=startScale(host),standard=this.config.defaultTextNodeDimensions;
    // A box the user drew keeps the drawn size; only the text in it starts at the %.
    const drawn=options.size&&(options.size.width!==standard.width||options.size.height!==standard.height);
    const size=drawn?options.size:{width:Math.round(standard.width*scale/BASE),height:Math.round(standard.height*scale/BASE)};
    const node=original.call(this,{...options,size});
    const fields=startFields(host);
    if(fields){watchEditingState(host,node);node.setData({...node.getData(),...fields});}
    host.cardFont.startWith(this,node.id,scale);
    return node;
  };
  proto.createTextNode=patched;proto.__uctNewCards=true;
  host.register(()=>{if(proto.createTextNode===patched)proto.createTextNode=original;delete proto.__uctNewCards;});
}

/** The % button in the Canvas controls on the right, with its on/off switch and number. */
class SizeControl{
  private group:HTMLElement;private button:HTMLElement;private popover:HTMLElement|null=null;private releaseKeys:(()=>void)|null=null;private closeOutside:(event:Event)=>void;
  constructor(private host:Host,private canvas:any){
    this.group=canvas.canvasControlsEl.createDiv({cls:'canvas-control-group mod-raised uct-new-size'});
    this.button=this.group.createEl('button',{cls:'canvas-control-item'});setTooltip(this.button,'새 카드 기본 글자 크기',{placement:'left'});
    this.button.setAttribute('aria-label','새 카드 기본 글자 크기');
    this.button.addEventListener('click',()=>this.popover?this.close():this.open());
    this.closeOutside=event=>{if(!event.composedPath().some(target=>target===this.popover||target===this.button))this.close();};
    this.draw();
  }
  get connected(){return this.group.isConnected;}
  draw(){
    const {newCardScaleOn:on,newCardScale:scale}=this.host.options.values;
    this.button.setText((on?scale:BASE)+'%');this.button.toggleClass('is-active',on);
    this.button.setAttribute('aria-pressed',String(on));
    const box=this.popover;if(!box)return;
    box.querySelector<HTMLInputElement>('[type=checkbox]')!.checked=on;
    box.querySelector('.checkbox-container')!.classList.toggle('is-enabled',on);
    box.querySelector<HTMLInputElement>('[type=range]')!.value=String(scale);
    const number=box.querySelector<HTMLInputElement>('[type=number]')!;if(number!==number.ownerDocument.activeElement)number.value=String(scale);
  }
  private open(){
    const {options}=this.host,box=this.popover=this.canvas.wrapperEl.createDiv({cls:'uct-size-popover'}) as HTMLElement;
    const row=box.createEl('label',{cls:'uct-size-popover__switch'});row.createSpan({text:'새 카드에 기본 크기 적용'});
    const toggle=row.createDiv({cls:'checkbox-container'}).createEl('input',{type:'checkbox'});
    toggle.addEventListener('change',()=>void options.set({newCardScaleOn:toggle.checked}));
    const values=box.createDiv({cls:'uct-size-popover__value'});
    const slider=values.createEl('input',{type:'range',attr:{min:MIN,max:SLIDER_MAX,step:5,'aria-label':'기본 글자 크기'}});
    const number=values.createEl('input',{type:'number',attr:{min:MIN,max:MAX,'aria-label':'기본 글자 크기 수치'}});values.createSpan({text:'%'});
    // Choosing a number means wanting it, so the switch goes on with it.
    const choose=(value:string)=>{const scale=clampScale(value);if(scale!==null)void options.set({newCardScale:scale,newCardScaleOn:true});};
    slider.addEventListener('input',()=>choose(slider.value));
    number.addEventListener('change',()=>{choose(number.value);number.value=String(options.values.newCardScale);});
    // Keep the Canvas from treating presses, wheel and keys in the popover as its own.
    for(const type of ['pointerdown','dblclick','wheel','contextmenu','keydown'])box.addEventListener(type,event=>event.stopPropagation());
    box.addEventListener('keydown',event=>{if(event.key==='Escape'){this.close();this.button.focus();}});
    const button=this.button.getBoundingClientRect(),wrapper=this.canvas.wrapperEl.getBoundingClientRect();
    box.style.top=button.top-wrapper.top+'px';box.style.right=wrapper.right-button.left+8+'px';
    this.draw();this.releaseKeys=holdCanvasKeys(this.host.app);
    box.ownerDocument.addEventListener('pointerdown',this.closeOutside,true);
  }
  private close(){this.popover?.ownerDocument.removeEventListener('pointerdown',this.closeOutside,true);this.popover?.remove();this.popover=null;this.releaseKeys?.();this.releaseKeys=null;}
  remove(){this.close();this.group.remove();}
}

export function registerNewCards(host:Host){
  const controls=new Map<any,SizeControl>();
  const sync=()=>{
    const canvases=new Set(host.canvasRuntime.all().map((view:any)=>view.canvas));
    for(const [canvas,control] of controls)if(!canvases.has(canvas)||!control.connected){control.remove();controls.delete(canvas);}
    for(const canvas of canvases as Set<any>){
      patchCreation(host,canvas);
      if(canvas.canvasControlsEl&&!controls.has(canvas))controls.set(canvas,new SizeControl(host,canvas));
    }
  };
  // Mindmap cards are imported instead of created one by one, so it asks for the size and reports the new card.
  host.modules.mindmap.uctNewCard=()=>{
    const scale=startScale(host),fields=startFields(host);
    return {scale:scale/BASE,fields:fields??{},created:(canvas:any,id:string)=>{
      if(fields)watchEditingState(host,canvas.nodes.get(id));
      host.cardFont.startWith(canvas,id,scale);
    }};
  };
  const {workspace}=host.app;
  workspace.onLayoutReady(sync);
  for(const event of ['layout-change','file-open','active-leaf-change'] as const)host.registerEvent(workspace.on(event as any,sync));
  host.register(host.options.onChange(()=>{for(const control of controls.values())control.draw();}));
  host.register(()=>{for(const control of controls.values())control.remove();controls.clear();});
}
