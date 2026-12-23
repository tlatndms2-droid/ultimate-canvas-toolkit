import {Notice} from 'obsidian';

/** Reports a deletion and offers to take it back while the message is on screen. */
export function undoNotice(message:string,undo:()=>void){
  const body=createFragment();body.createSpan({text:message+' '});
  const button=body.createEl('button',{text:'되돌리기'}),notice=new Notice(body,10000);
  button.onclick=()=>{undo();notice.hide();};
}
