import {FuzzySuggestModal,TFile} from 'obsidian';
import type UctPlugin from './main';
import {renameSource} from './library';

/** Lets the user point Mini items at the file that replaced a missing original. */
export function openSourceRelink(root:UctPlugin,missing:string){
  const extension=missing.split('.').at(-1)?.toLowerCase();
  class SourcePicker extends FuzzySuggestModal<TFile>{
    getItems(){return root.app.vault.getFiles().filter(file=>file.extension.toLowerCase()===extension);}
    getItemText(file:TFile){return file.path;}
    onChooseItem(file:TFile){renameSource(root.library,missing,file.path);void root.saveLibraryOrWarn();}
  }
  const picker=new SourcePicker(root.app);picker.setPlaceholder('새 원본 파일 선택 · 이전 위치: '+missing);picker.open();
}
