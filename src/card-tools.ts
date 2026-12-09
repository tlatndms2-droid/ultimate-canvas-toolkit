import {Modal,Notice,Setting,normalizePath,type App,type Plugin} from 'obsidian';
import {encapsulate,groupBox,mergeCards,splitParts,splitPosition,type NodeData,type SplitMode} from './canvas-tools';

// Same padding Advanced Canvas uses for "Group selected nodes".
const GROUP_PADDING=20;

interface Host extends Plugin {canvasView():any}

function selectedCanvas(host:Host){const view=host.canvasView(),c=view?.canvas;if(!c||c.readonly)return null;const nodes=[...c.selection].filter((n:any)=>c.nodes.has(n.id));return nodes.length?{view,c,nodes}:null;}

function groupSelection(host:Host){
  const s=selectedCanvas(host);if(!s)return;
  const box=groupBox(s.nodes.map((n:any)=>n.getData()),GROUP_PADDING);
  s.c.createGroupNode({pos:{x:box.x,y:box.y},size:{width:box.width,height:box.height}});
  s.c.requestSave();
}

class CanvasNameModal extends Modal {
  constructor(app:App,private initial:string,private done:(name:string)=>void){super(app);}
  onOpen(){
    let value=this.initial;this.setTitle('새 캔버스 이름');
    const submit=()=>{const name=value.trim();if(!name)return;this.close();this.done(name);};
    new Setting(this.contentEl).setName('파일 이름').addText(t=>{t.setValue(value).onChange(v=>value=v);t.inputEl.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();submit();}});window.setTimeout(()=>t.inputEl.select(),0);});
    new Setting(this.contentEl).addButton(b=>b.setButtonText('취소').onClick(()=>this.close())).addButton(b=>b.setButtonText('만들기').setCta().onClick(submit));
  }
  onClose(){this.contentEl.empty();}
}

function freePath(app:App,folder:string,name:string){
  const base=normalizePath((folder?folder+'/':'')+name.replace(/\.canvas$/i,'').replace(/[\\/:*?"<>|]/g,'_'));
  let path=base+'.canvas';for(let i=2;app.vault.getAbstractFileByPath(path);i++)path=`${base} ${i}.canvas`;
  return path;
}

async function encapsulateSelection(host:Host,name:string){
  const s=selectedCanvas(host);if(!s)return;
  const data=s.c.getData(),ids=new Set<string>(s.nodes.map((n:any)=>n.id));
  const {inner,box,dropped}=encapsulate(data.nodes as NodeData[],data.edges,ids);
  const file=await host.app.vault.create(freePath(host.app,s.view.file?.parent?.path??'',name),JSON.stringify(inner,null,'\t'));
  for(const n of s.nodes)s.c.removeNode(n);
  // Same size as Advanced Canvas: a 300×300 file card centered where the selection was.
  const node=s.c.createFileNode({pos:{x:box.x+box.width/2-150,y:box.y+box.height/2-150},size:{width:300,height:300},file});
  s.c.selectOnly(node);s.c.requestSave();
  new Notice(`${inner.nodes.length}개 카드를 ${file.basename}(으)로 옮겼습니다.`+(dropped.length?` 바깥과 이어진 선 ${dropped.length}개는 지웠습니다.`:''));
}


// Obsidian's own "double-click the bottom handle" fit, as Canvas Loom's Auto height does.
function fitHeight(nodes:any[]){
  const evt=new MouseEvent('dblclick',{bubbles:true,cancelable:true,view:activeWindow});
  for(const node of nodes){const type=node.getData?.().type;if((type==='text'||type==='file')&&!node.isEditing&&typeof node.onResizeDblclick==='function')node.onResizeDblclick(evt,'bottom');}
}

function mergeSelection(host:Host){
  const s=selectedCanvas(host);if(!s)return;
  if(s.nodes.some((n:any)=>n.isEditing)){new Notice('편집 중인 카드를 먼저 닫아 주세요.');return;}
  const plan=mergeCards(s.nodes.map((n:any)=>n.getData()));
  if(!plan){new Notice('글 카드를 두 개 이상 골라 주세요.');return;}
  const card=plan.card,merged=s.c.createTextNode({pos:{x:card.x,y:card.y},size:{width:card.width,height:card.height},text:card.text,focus:false});
  // Unlike Loom's delete mode, only cards whose text went into the merge are removed; selected images,
  // notes and groups stay. Removing a card also removes its connections, as in Loom.
  for(const src of plan.sources){const node=s.c.nodes.get(src.id);if(node)s.c.removeNode(node);}
  s.c.selectOnly(merged);s.c.requestSave();
  window.setTimeout(()=>{fitHeight([merged]);s.c.requestSave();},50);
}

function splitNode(host:Host,mode:SplitMode){
  const s=selectedCanvas(host);if(!s||s.nodes.length!==1)return;const node=s.nodes[0],data=node.getData();
  if(node.isEditing){new Notice('편집 중인 카드를 먼저 닫아 주세요.');return;}
  const parts=splitParts(data.text??'',mode);if(parts.length<2){new Notice('나눌 곳이 없습니다.');return;}
  node.setText(parts[0]);
  parts.slice(1).forEach((text,i)=>{const pos=splitPosition(data,i+1);s.c.createTextNode({pos,size:{width:data.width,height:data.height},text,focus:false});});
  s.c.requestSave();new Notice(`카드를 ${parts.length}개로 나눴습니다.`);
}

class SplitModal extends Modal {
  constructor(private host:Host,private text:string){super(host.app);}
  onOpen(){
    this.setTitle('카드 나누기');
    const modes:[string,SplitMode][]=[['구분선(---)마다',{kind:'delimiter',delimiter:'---'}],['빈 줄마다',{kind:'blank'}],...[1,2,3,4,5,6].map(level=>['제목 '+'#'.repeat(level)+'마다',{kind:'heading',level}] as [string,SplitMode])];
    let shown=0;
    for(const [name,mode] of modes){const count=splitParts(this.text,mode).length;if(count<2)continue;shown++;
      new Setting(this.contentEl).setName(name).setDesc(count+'개로 나뉨').addButton(b=>b.setButtonText('나누기').onClick(()=>{this.close();splitNode(this.host,mode);}));}
    if(!shown)this.contentEl.createEl('p',{text:'나눌 곳이 없습니다. 구분선(---), 빈 줄, 제목이 있어야 합니다.'});
  }
  onClose(){this.contentEl.empty();}
}

// Advanced Canvas stores auto resize per card as dynamicHeight. Fit such cards when editing ends.
// Save only when the height changed: picking and releasing a card also ends editing, and an unneeded
// save rewrites the whole canvas file (about 0.9s on a 1,200-card canvas).
function watchAutoHeight(host:Host,node:any){
  const proto=Object.getPrototypeOf(node);if(!proto||proto.__uctAutoHeight)return;
  const original=proto.setIsEditing;if(typeof original!=='function')return;
  const patched=function(this:any,editing:boolean,...rest:any[]){const result=original.call(this,editing,...rest);if(!editing&&this.getData?.().dynamicHeight)window.setTimeout(()=>{if(!this.isEditing){const before=this.height;fitHeight([this]);if(this.height!==before)this.canvas?.requestSave();}},10);return result;};
  proto.setIsEditing=patched;proto.__uctAutoHeight=true;
  host.register(()=>{if(proto.setIsEditing===patched)proto.setIsEditing=original;delete proto.__uctAutoHeight;});
}

function toggleAutoHeight(host:Host){
  const s=selectedCanvas(host);if(!s)return;
  const nodes=s.nodes.filter((n:any)=>{const d=n.getData();return d.type==='text'||(d.type==='file'&&String(d.file).endsWith('.md'));});
  if(!nodes.length){new Notice('글 카드나 노트 카드를 골라 주세요.');return;}
  const on=!nodes.some((n:any)=>n.getData().dynamicHeight);
  for(const n of nodes){watchAutoHeight(host,n);const d={...n.getData()};if(on)d.dynamicHeight=true;else delete d.dynamicHeight;n.setData(d);}
  if(on)fitHeight(nodes);s.c.requestSave();
  new Notice(on?`자동 높이를 켰습니다(${nodes.length}개). 편집을 마칠 때마다 높이를 맞춥니다.`:'자동 높이를 껐습니다.');
}

export function registerCardTools(host:Host){
  host.registerEvent(host.app.workspace.on('active-leaf-change',()=>{const c=host.canvasView()?.canvas;const first=c&&[...c.nodes.values()].find((n:any)=>n.getData().dynamicHeight);if(first)watchAutoHeight(host,first);}));
  host.addCommand({id:'merge-selection',name:'선택 글 카드 합치기(원본 지움)',checkCallback:checking=>{if(!selectedCanvas(host))return false;if(!checking)mergeSelection(host);return true;}});
  host.addCommand({id:'split-card',name:'선택 카드 나누기',checkCallback:checking=>{const s=selectedCanvas(host);if(!s||s.nodes.length!==1||s.nodes[0].getData().type!=='text')return false;if(!checking)new SplitModal(host,s.nodes[0].getData().text??'').open();return true;}});
  host.addCommand({id:'fit-height',name:'선택 카드 높이를 내용에 맞추기',checkCallback:checking=>{const s=selectedCanvas(host);if(!s)return false;if(!checking){fitHeight(s.nodes);s.c.requestSave();}return true;}});
  host.addCommand({id:'toggle-auto-height',name:'선택 카드 자동 높이 켜기/끄기',checkCallback:checking=>{if(!selectedCanvas(host))return false;if(!checking)toggleAutoHeight(host);return true;}});
  host.addCommand({id:'group-selection',name:'선택 카드 그룹으로 묶기',checkCallback:checking=>{if(!selectedCanvas(host))return false;if(!checking)groupSelection(host);return true;}});
  host.addCommand({id:'encapsulate-selection',name:'선택 카드를 새 캔버스로 옮기기',checkCallback:checking=>{
    const s=selectedCanvas(host);if(!s)return false;
    if(!checking)new CanvasNameModal(host.app,(s.view.file?.basename??'canvas')+' 묶음',name=>void encapsulateSelection(host,name).catch(error=>{console.error('UCT encapsulate',error);new Notice('새 캔버스로 옮기지 못했습니다: '+(error?.message??error));})).open();
    return true;
  }});
}

