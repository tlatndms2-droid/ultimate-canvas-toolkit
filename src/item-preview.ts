import {itemTitle} from './plain-title';
import {Modal,Component,Scope,TFile,Notice} from 'obsidian';
import type UctPlugin from './main';
import {itemKind} from './item-kind';
import {hasOwnText} from './library';
import {editNameInPlace} from './name-input';
const {PreviewService}=require('../vendor/palette/src/preview/preview-service');
/** Shows the item's name in a preview window; double-clicking renames it there. Returns what the window calls on closing to keep a name still being typed. */
export type NameMount=(host:HTMLElement)=>()=>void;
function itemName(root:UctPlugin,id:string):NameMount{
  return host=>{
    const title=()=>itemTitle(root.library.items[id]);
    host.empty();const shown=host.createSpan({text:title()});let end:((save:boolean)=>void)|undefined;
    host.ondblclick=()=>{
      if(!shown.isConnected)return;
      // The window's own keys (Esc closes, Space plays) run before the text box sees them; a scope without a parent leaves every key to the name.
      const typing=new Scope();typing.register([],'Escape',()=>{end?.(false);return false;});root.app.keymap.pushScope(typing);
      end=editNameInPlace(shown,{value:title(),label:'자료 이름',done:()=>root.app.keymap.popScope(typing),save:name=>{root.mini.renameItem(id,name);shown.setText(name);}});
    };
    return ()=>end?.(true);
  };
}
export function openItemPreview(root:UctPlugin,id:string){
  const item=root.library.items[id];if(!item)return;const source=hasOwnText(item)?null:item.origin?.filePath??item.sourceReferencePath;const file=source?root.app.vault.getAbstractFileByPath(source):null;
  if(file instanceof TFile&&!item.uctPreviewGroup&&root.media.openFile(file,itemName(root,id)))return;
  if(itemKind(item).label==='PDF'){if(file instanceof TFile)root.modules.pdf.openPopup(file,1,itemName(root,id));else new Notice('원본 PDF가 없습니다.');return;}
  class Preview extends Modal {
    component=new Component();closed=false;keepName?:()=>void;
    onOpen(){this.component.load();this.modalEl.addClasses(['canvas-palette','uct-large-preview']);this.keepName=itemName(root,id)(this.titleEl);const header=this.contentEl.createDiv({cls:'uct-preview-kind',text:itemKind(item).label});const body=this.contentEl.createDiv({cls:'uct-large-preview-body'});const render=new PreviewService(root.app,this.component,root.modules.pdf.pool);const stored:any=item.uctPreviewGroup?{...item,type:'group',group:item.uctPreviewGroup,cutFromCanvas:false}:{...item,cutFromCanvas:false};
      void (async()=>{try{if(file instanceof TFile&&file.extension.toLowerCase()==='md')stored.content=await root.app.vault.cachedRead(file);if(this.closed)return;
        if(itemKind(item).label==='오디오'&&file instanceof TFile)body.createEl('audio',{attr:{src:root.app.vault.getResourcePath(file),controls:'true'}});
        else if(item.type==='link'&&item.webLink&&render.renderYouTubePlayer(body,item.webLink.url)){}
        else await render.render(body,stored,false,360,'front');
      }catch(error){if(!this.closed)body.setText('미리보기를 열 수 없습니다.');}})();
      this.scope.register([],'Escape',()=>{this.close();return false;});
    }
    onClose(){this.keepName?.();root.previewWindows.delete(this);this.closed=true;this.contentEl.querySelectorAll<HTMLMediaElement>('video,audio').forEach(p=>{p.pause();p.removeAttribute('src');p.load();});this.component.unload();this.contentEl.empty();}
  }
  const preview=new Preview(root.app);root.previewWindows.add(preview);preview.open();
}
