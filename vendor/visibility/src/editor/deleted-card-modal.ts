import {App,Modal,Setting} from 'obsidian';

export type DeletedCardChoice='copy'|'discard'|'keep-editing';

/** Asked when an editor closes with unsaved text whose card is no longer on the Canvas. */
export function askDeletedCard(app:App):Promise<DeletedCardChoice>{
 return new Promise(resolve=>{
  let choice:DeletedCardChoice='keep-editing';const modal=new Modal(app);modal.setTitle('카드가 캔버스에서 삭제되었습니다');
  modal.contentEl.createEl('p',{text:'편집하던 글을 저장할 카드가 없습니다. 어떻게 할까요?'});
  const pick=(value:DeletedCardChoice)=>{choice=value;modal.close();};
  new Setting(modal.contentEl).addButton(b=>b.setButtonText('새 카드로 저장').setCta().onClick(()=>pick('copy'))).addButton(b=>b.setButtonText('버리고 닫기').setWarning().onClick(()=>pick('discard'))).addButton(b=>b.setButtonText('계속 편집').onClick(()=>pick('keep-editing')));
  modal.onClose=()=>{modal.contentEl.empty();resolve(choice);};modal.open();
 });
}
