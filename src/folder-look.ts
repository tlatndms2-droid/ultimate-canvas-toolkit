import {setIcon} from 'obsidian';
import type {LibraryFolder} from './library';

const DEFAULT_ICON='folder-open';
const ICONS:[string,string][]=[[DEFAULT_ICON,'폴더'],['star','별'],['box','상자'],['brain','두뇌'],['book-open','책'],['code','코드'],['palette','팔레트'],['layers','층'],['wrench','도구'],['film','필름'],['image','그림'],['music','음악'],['globe','지구'],['file-text','문서'],['archive','보관'],['sticky-note','메모']];
const COLORS:[string,string][]=[['','기본'],['#e03131','빨강'],['#e8590c','주황'],['#c99700','노랑'],['#2f9e44','초록'],['#1c7ed6','파랑'],['#8b5cf6','보라'],['#d6336c','분홍']];

/** Only the icon takes the color; a colored name would look like the selected folder. */
export function paintFolderIcon(host:HTMLElement,folder:LibraryFolder){
  host.dataset.folderIcon=folder.id;setIcon(host,folder.icon??DEFAULT_ICON);host.style.color=folder.color??'';
}

/** The small window for a folder's icon and color. Every choice applies at once; clicking elsewhere or Esc closes it. */
export function openFolderLook(doc:Document,at:{x:number;y:number},folder:LibraryFolder,change:(apply:()=>void)=>void):()=>void{
  const popup=doc.body.createDiv({cls:'uct-folder-look',attr:{role:'dialog','aria-label':'폴더 아이콘과 색상'}});
  const choose=(look:Pick<LibraryFolder,'icon'|'color'>)=>{
    change(()=>{for(const key of ['icon','color'] as const){if(look[key])folder[key]=look[key];else delete folder[key];}});
    draw();
  };
  const option=(grid:HTMLElement,cls:string,label:string,active:boolean,pick:()=>void)=>{
    const button=grid.createEl('button',{cls:cls+(active?' is-active':''),attr:{'aria-label':label,'aria-pressed':String(active)}});
    button.onclick=pick;return button;
  };
  const draw=()=>{
    const focused=[...popup.querySelectorAll('button')].indexOf(doc.activeElement as HTMLButtonElement);popup.empty();
    popup.createEl('p',{text:'아이콘'});const icons=popup.createDiv({cls:'uct-folder-look__grid'});
    for(const [icon,label] of ICONS){
      const button=option(icons,'uct-folder-look__icon',label,(folder.icon??DEFAULT_ICON)===icon,()=>choose({icon:icon===DEFAULT_ICON?undefined:icon,color:folder.color}));
      setIcon(button,icon);button.style.color=folder.color??'';
    }
    popup.createEl('p',{text:'색상'});const colors=popup.createDiv({cls:'uct-folder-look__grid'});
    for(const [color,label] of COLORS)option(colors,'uct-folder-look__color',label,(folder.color??'')===color,()=>choose({icon:folder.icon,color:color||undefined})).style.setProperty('--swatch',color||'var(--text-normal)');
    popup.createEl('button',{text:'기본으로 되돌리기',cls:'uct-folder-look__reset'}).onclick=()=>choose({});
    if(focused>=0)popup.querySelectorAll('button')[focused]?.focus();
  };
  const outside=(event:Event)=>{if(!popup.contains(event.target as Node))close();};
  const close=()=>{doc.removeEventListener('pointerdown',outside,true);popup.remove();};
  popup.addEventListener('keydown',event=>{event.stopPropagation();if(event.key==='Escape'){event.preventDefault();close();}});
  doc.addEventListener('pointerdown',outside,true);
  draw();
  const view=doc.defaultView!;
  popup.style.left=Math.max(8,Math.min(at.x,view.innerWidth-popup.offsetWidth-8))+'px';popup.style.top=Math.max(8,Math.min(at.y,view.innerHeight-popup.offsetHeight-8))+'px';
  popup.querySelector<HTMLElement>('.is-active')?.focus();
  return close;
}
