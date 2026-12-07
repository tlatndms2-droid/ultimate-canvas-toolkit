export type CollectMode='group'|'individual';

/** Decides whether the Collect button must ask "group or individual".
 * A single card and a selection of existing groups only already have one fixed meaning,
 * so asking there would only add a click. */
export function collectNeedsChoice(nodes:Array<{type?:string;canvasPortalRef?:{role?:string}}>):boolean{
  const picked=nodes.filter(n=>n.canvasPortalRef?.role!=='exit');
  if(picked.length<2)return false;
  return !picked.every(n=>n.type==='group');
}

const GROUP_ICON='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="4.5"/><rect x="5" y="5.5" width="9" height="7" rx="1.6" class="uct-collect-choice__fill"/><rect x="7.2" y="8" width="9" height="7" rx="1.6" class="uct-collect-choice__fill"/><rect x="9.4" y="10.5" width="9.6" height="8" rx="1.6" class="uct-collect-choice__fill"/></svg>';
const SINGLE_ICON='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="2.5" width="12" height="16.5" rx="2.6"/><circle cx="17" cy="18" r="4.6" class="uct-collect-choice__fill"/><path d="M16 16.6 17.4 15.4V20.6"/></svg>';

let openChoice:(()=>void)|null=null,openAnchor:HTMLElement|null=null;

/** Shows the user's two-option popup just above the Collect button. */
export function showCollectChoice(anchor:HTMLElement,onPick:(mode:CollectMode)=>void){
  // A second press on the same button closes the popup, like a toggle.
  const again=openAnchor===anchor&&openChoice;openChoice?.();if(again)return;
  const doc=anchor.ownerDocument,win=doc.defaultView??window;
  const box=doc.body.createDiv({cls:'uct-collect-choice',attr:{role:'menu'}});
  const close=()=>{box.remove();doc.removeEventListener('pointerdown',outside,true);doc.removeEventListener('keydown',escape,true);if(openChoice===close){openChoice=null;openAnchor=null;}};
  const outside=(e:Event)=>{if(!box.contains(e.target as Node)&&!anchor.contains(e.target as Node))close();};
  const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopPropagation();close();}};
  const row=(icon:string,label:string,mode:CollectMode)=>{
    const button=box.createEl('button',{cls:'uct-collect-choice__row',attr:{type:'button',role:'menuitem'}});
    button.createSpan({cls:'uct-collect-choice__icon'}).innerHTML=icon;button.createSpan({text:label});
    button.addEventListener('pointerdown',e=>e.stopPropagation());
    button.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();close();onPick(mode);});
  };
  row(GROUP_ICON,'그룹으로 저장','group');row(SINGLE_ICON,'개별로 저장','individual');
  const at=anchor.getBoundingClientRect(),size=box.getBoundingClientRect();
  const left=Math.min(Math.max(8,at.left+at.width/2-size.width/2),win.innerWidth-size.width-8);
  const top=at.top-size.height-8>=8?at.top-size.height-8:at.bottom+8;
  box.style.left=`${left}px`;box.style.top=`${top}px`;
  doc.addEventListener('pointerdown',outside,true);doc.addEventListener('keydown',escape,true);
  openChoice=close;openAnchor=anchor;
}
