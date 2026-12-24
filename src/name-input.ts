export interface NameEditOptions {value:string;label:string;multiline?:boolean;save:(name:string)=>void;done?:()=>void;}
/** Turns a shown name into a text box where it stands: Enter or clicking elsewhere saves, Esc or an empty name keeps the old one.
 * Returns a function that ends the edit from outside. */
export function editNameInPlace(shown:HTMLElement,{value,label,multiline,save,done}:NameEditOptions):(save:boolean)=>void{
  const input=shown.ownerDocument.createElement(multiline?'textarea':'input');
  input.className='uct-name-input'+(multiline?' is-multiline':'');input.value=value;input.setAttribute('aria-label',label);
  // Inside a draggable card or row, selecting text in the box would start a drag instead.
  const dragged=shown.closest<HTMLElement>('[draggable=true]'),owner=shown.closest<HTMLElement>('button,[tabindex]');
  if(dragged)dragged.draggable=false;
  shown.replaceWith(input);input.focus({preventScroll:true});input.select();
  let ended=false;
  const finish=(keep:boolean,refocus=false)=>{
    if(ended)return;ended=true;
    const name=input.value.replace(/\s*\n\s*/g,' ').trim();
    input.replaceWith(shown);if(dragged)dragged.draggable=true;if(refocus)owner?.focus({preventScroll:true});
    if(keep&&name&&name!==value)save(name);
    done?.();
  };
  input.addEventListener('keydown',event=>{
    const e=event as KeyboardEvent;e.stopPropagation();
    // Enter that only completes a Hangul syllable must not end the edit.
    if(e.isComposing)return;
    if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();finish(e.key==='Enter',true);}
  });
  // A folder row is a <button>: the browser presses it when Space is released inside, which would end the edit.
  input.addEventListener('keyup',event=>{const e=event as KeyboardEvent;e.stopPropagation();if(e.key===' ')e.preventDefault();});
  for(const type of ['click','dblclick','pointerdown','mousedown','contextmenu'])input.addEventListener(type,e=>e.stopPropagation());
  input.addEventListener('blur',()=>finish(true));
  return finish;
}
