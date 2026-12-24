import {Modal,Notice,SuggestModal,editorInfoField,setIcon,setTooltip,type App,type Menu,type Plugin} from 'obsidian';
import {autoResizeHeight,groupBox,mergeCards,mergeMetadata,rewireEdges,splitParts,splitPosition,type SplitMode} from './canvas-tools';

// Names, menus, buttons and messages follow the original plugins (Canvas Loom 1.9.0, Advanced Canvas 7.1.3)
// so the tools are used exactly as before. The only change the user asked for: Quick merge deletes the merged cards.

const GROUP_PADDING=20; // Advanced Canvas GROUP_NODE_PADDING
const ENCAPSULATED_FILE_NODE_SIZE={width:300,height:300}; // Advanced Canvas
const LOOM_DELIMITER='---'; // Loom canvasCardDelimiter
const AUTO_HEIGHT_BUTTON_CLASS='canvas-loom-auto-height-toolbar-button';
const AUTO_RESIZE_BUTTON_ID='auto-resize-height';
const CARD_TOOLS_SECTION='uct-card-tools'; // groups these items in the right-click menu, with separators around them
// Same order as vendor/outliner/src/main.ts uctSections: before Obsidian's default and "delete" groups.
const placeUctSections=(menu:Menu)=>(menu as any).addSections?.(['uct-outliner',CARD_TOOLS_SECTION]);
const EDITING_CONFLICT='Exit card editing before modifying the Canvas';

interface Host extends Plugin {usesDefaultHotkey(command:string):boolean;modules:Record<string,any>;textTool?:{fontButton(canvas:any):HTMLElement|null;syncPanel(canvas:any):void};canvasView():any;metadata(path:string,id:string,view:any):any;spaceKey(path:string,view:any):string;palette:any;canvasRuntime:{changed(view:any,kind:'metadata',ids:string[]):void}}

const isEditing=(node:any)=>Boolean(node?.isEditing);
const selectionOf=(canvas:any):any[]=>canvas?.selection?[...canvas.selection].filter((n:any)=>canvas.nodes?.has(n.id)):[];

/** A portal looks like a text card, but its contents live elsewhere, so merging, moving or cutting its text would leave them behind. */
const isPortalCard=(node:any)=>Boolean(node?.getData?.()?.canvasPortalRef);
const hasPortalCard=(canvas:any)=>selectionOf(canvas).some(isPortalCard);

function activeCanvas(host:Host){const c=host.canvasView()?.canvas;return c&&!c.readonly?c:null;}

// ---- Advanced Canvas: Group selected nodes ----
function createGroupAroundSelection(canvas:any){
  const box=groupBox(selectionOf(canvas).map((n:any)=>n.getData()),GROUP_PADDING);
  canvas.createGroupNode({pos:{x:box.x,y:box.y},size:{width:box.width,height:box.height}});
  canvas.requestSave();
}

// ---- Advanced Canvas: Encapsulate ----
class FileNameModal extends SuggestModal<string> {
  private chosen:((path:string)=>void)|null=null;
  private readonly parentPath:string;
  constructor(app:App,parentPath:string,private readonly fileExtension:string){super(app);this.parentPath=parentPath.replace(/^\//,'').replace(/\/$/,'');}
  getSuggestions(query:string){
    const name=query.replace(new RegExp(`\\.${this.fileExtension}$`),'');if(name==='')return [];
    const withExtension=name+'.'+this.fileExtension,suggestions=[withExtension];
    if(this.parentPath.length>0)suggestions.splice(0,0,`${this.parentPath}/${withExtension}`);
    return suggestions.filter(s=>this.app.vault.getAbstractFileByPath(s)===null);
  }
  renderSuggestion(text:string,el:HTMLElement){el.setText(text);}
  onChooseSuggestion(text:string){this.chosen?.(text);}
  get promise(){return new Promise<string>(resolve=>{this.chosen=resolve;this.open();});}
}

async function encapsulateSelection(host:Host,canvas:any){
  const selection=canvas.getSelectionData();
  const options=(host.app as any).internalPlugins?.plugins?.canvas?.instance?.options??{};
  let folder=host.app.vault.getRoot().path;
  if(options.newFileLocation==='current')folder=canvas.view?.file?.parent?.path??folder;
  else if(options.newFileLocation==='folder')folder=options.newFileFolderPath??folder;
  const path=await new FileNameModal(host.app,folder,'canvas').promise;
  const file=await host.app.vault.create(path,JSON.stringify({nodes:selection.nodes,edges:selection.edges},null,2));
  for(const data of selection.nodes){const node=canvas.nodes.get(data.id);if(node)canvas.removeNode(node);}
  canvas.createFileNode({pos:{x:selection.center.x-ENCAPSULATED_FILE_NODE_SIZE.width/2,y:selection.center.y-ENCAPSULATED_FILE_NODE_SIZE.height/2},size:ENCAPSULATED_FILE_NODE_SIZE,file});
}

function runEncapsulate(host:Host,canvas:any){
  void encapsulateSelection(host,canvas).catch(error=>{console.error('UCT encapsulate',error);new Notice('Encapsulate failed: '+(error?.message??error));});
}

// ---- Canvas Loom: Auto height (one fit per click) ----
function fitTextCardsToHeight(nodes:any[]){
  const evt=new MouseEvent('dblclick',{bubbles:true,cancelable:true,view:activeWindow});let count=0;
  for(const node of nodes){if(typeof node.onResizeDblclick!=='function')continue;node.onResizeDblclick(evt,'bottom');count++;}
  return count;
}

// The box of a `hug` text already follows the text, so the button would only come and go around editing.
const isLoomAutoHeightNode=(node:any)=>{const data=node?.getData?.(),type=data?.type;return (type==='text'&&!data.cdtText?.hug||type==='file')&&!isEditing(node);};
const loomAutoHeightNodes=(canvas:any)=>selectionOf(canvas).filter(isLoomAutoHeightNode).filter((n:any)=>typeof n.onResizeDblclick==='function');

function applyAutoHeight(canvas:any,button:HTMLButtonElement){
  button.disabled=true;
  try{
    if(selectionOf(canvas).some(isEditing))throw Error('Exit card editing before using auto height');
    const nodes=loomAutoHeightNodes(canvas);if(!nodes.length)throw Error('Select at least one card that can use auto height');
    const count=fitTextCardsToHeight(nodes);canvas.requestSave();
    new Notice(`Auto-fitted ${count} card heights`);
  }catch(error:any){console.error('Auto height failed:',error);new Notice(`Auto height failed: ${error?.message??error}`);}
  finally{button.disabled=false;}
}

// ---- Canvas Loom: Quick merge (deletes the merged cards, as the user asked) ----
function quickMerge(host:Host,canvas:any){
  const nodes=selectionOf(canvas);
  if(nodes.some(isEditing)){new Notice(EDITING_CONFLICT);return;}
  const plan=mergeCards(nodes.map((n:any)=>n.getData()));
  if(!plan){new Notice('No mergeable text cards');return;}
  const view=canvas.view,path=view.file.path,merging=new Set(plan.sources.map(s=>s.id));
  const edges=(canvas.getData().edges??[]).map((e:any)=>({...e})),metadata=mergeMetadata(plan.sources.map(s=>host.metadata(path,s.id,view)));
  const card=plan.card,merged=canvas.createTextNode({pos:{x:card.x,y:card.y},size:{width:card.width,height:card.height},text:card.text,focus:false});
  // Only cards whose text went into the merge are removed; selected images, notes and groups stay.
  for(const src of plan.sources){const node=canvas.nodes.get(src.id);if(node)canvas.removeNode(node);}
  canvas.importData({nodes:[],edges:rewireEdges(edges,merging,merged.id)},false);
  if(metadata){host.palette.store.setMetadataRecord(host.spaceKey(path,view),merged.id,{tags:[],...metadata},Date.now());host.palette.store.changed();host.canvasRuntime.changed(view,'metadata',[merged.id]);}
  canvas.selectOnly(merged);canvas.requestSave();
  window.setTimeout(()=>{fitTextCardsToHeight([merged]);canvas.requestSave();},50);
  new Notice(`Merged ${plan.sources.length} cards and created a new card`);
}

// ---- Canvas Loom: Split card ----
function splitCard(node:any,mode:SplitMode,success:(count:number)=>string,empty:string){
  if(isEditing(node)){new Notice(EDITING_CONFLICT);return;}
  const data=node.getData(),parts=splitParts(data.text??'',mode);
  if(parts.length<=1){new Notice(empty);return;}
  const canvas=node.canvas;
  try{
    node.setText(parts[0]);
    parts.slice(1).forEach((text,i)=>canvas.createTextNode({pos:splitPosition(data,i+1),size:{width:data.width,height:data.height},text,focus:false}));
    canvas.requestSave();new Notice(success(parts.length));
  }catch(error){console.error('Failed to split card:',error);new Notice('Failed to split the card. See the console for details.');}
}

interface SplitOption {title:string;description:string;disabled?:boolean;choose?:()=>void}

class SplitCardModal extends Modal {
  constructor(app:App,private readonly node:any){super(app);}
  private options(text:string):SplitOption[]{
    const node=this.node,count=(mode:SplitMode)=>text?splitParts(text,mode).length:0;
    const delimiterParts=count({kind:'delimiter',delimiter:LOOM_DELIMITER}),blankParts=count({kind:'blank'});
    const options:SplitOption[]=[
      {title:'Split by delimiter',description:delimiterParts>1?`Use delimiter "${LOOM_DELIMITER}" to create ${delimiterParts} cards.`:`No usable delimiter "${LOOM_DELIMITER}" was found.`,disabled:delimiterParts<=1,
        choose:()=>splitCard(node,{kind:'delimiter',delimiter:LOOM_DELIMITER},n=>`Card split into ${n} cards`,'No content can be split.')},
      {title:'Split by blank lines',description:blankParts>1?`Split paragraphs separated by blank lines into ${blankParts} cards.`:'No blank lines are available for splitting.',disabled:blankParts<=1,
        choose:()=>splitCard(node,{kind:'blank'},n=>`Card split into ${n} cards by blank lines`,'This card cannot be split by blank lines.')},
    ];
    const headings=[1,2,3,4,5,6].map(level=>({level,cards:count({kind:'heading',level})})).filter(h=>h.cards>1);
    if(!headings.length)options.push({title:'Split by headings',description:'No Markdown heading levels are available for splitting.',disabled:true});
    for(const {level,cards} of headings)options.push({title:`Split by level ${level} headings`,description:`Create ${cards} cards. Deeper headings stay in their parent cards.`,
      choose:()=>splitCard(node,{kind:'heading',level},n=>`Card split into ${n} cards by heading level ${level}`,`This card cannot be split by heading level ${level}.`)});
    return options;
  }
  onOpen(){
    const {contentEl}=this,text:string=this.node.getData()?.text??'';
    contentEl.empty();contentEl.addClass('uct-split-modal');
    contentEl.createEl('h2',{text:'Split card'});
    contentEl.createDiv({cls:'uct-split-summary',text:`Choose how to split the current card. Content length: ${text.length} characters.`});
    const list=contentEl.createDiv({cls:'uct-split-option-list'});
    for(const option of this.options(text)){
      const button=list.createEl('button',{cls:'uct-split-option'});
      button.createDiv({cls:'uct-split-option-title',text:option.title});
      button.createDiv({cls:'uct-split-option-desc',text:option.description});
      if(option.disabled){button.addClass('is-disabled');button.disabled=true;}
      else button.addEventListener('click',()=>{this.close();option.choose?.();});
    }
    const footer=contentEl.createDiv({cls:'uct-split-footer'});
    footer.createEl('button',{text:'Cancel',cls:'uct-split-btn'}).addEventListener('click',()=>this.close());
  }
  onClose(){this.contentEl.empty();}
}

// ---- Advanced Canvas: Auto resize node ----
const isAutoResizeNodeType=(data:any)=>data?.type==='text'&&!data.cdtText?.hug||(data?.type==='file'&&String(data.file).endsWith('.md'));
/** Advanced Canvas has the same feature on the same field. While it is on there, UCT leaves the button and the resizing to it. */
function advancedAutoResize(app:any):boolean{try{return !!app?.plugins?.plugins?.['advanced-canvas']?.settings?.getSetting?.('autoResizeNodeFeatureEnabled');}catch{return false;}}
const canAutoResize=(node:any)=>{const data=node?.getData?.();return isAutoResizeNodeType(data)&&Boolean(data.dynamicHeight)&&!advancedAutoResize(node.app);};

function measuredHeight(el:Element|null|undefined,read:(el:HTMLElement)=>number){
  if(!(el instanceof HTMLElement))return 0;
  el.setCssStyles({height:'min-content'});const height=read(el);el.setCssStyles({height:''});return height;
}

/** Sets the height Advanced Canvas would; returns whether it changed. */
function setNodeHeight(node:any,measured:number){
  if(measured===0)return false;
  const data=node.getData(),height=autoResizeHeight(measured,node.canvas?.config?.minContainerDimension??0);
  if(height===data.height)return false;
  node.setData({...data,height});return true;
}

function resizeWhileTyping(node:any,dom:Element|null|undefined){
  if(!canAutoResize(node))return;
  setNodeHeight(node,measuredHeight(dom?.querySelector('.cm-scroller'),el=>el.scrollHeight));
}

// Save only when the height changed: picking and releasing a card also ends editing, and an unneeded
// save rewrites the whole canvas file (about 0.9s on a 1,200-card canvas).
function resizeAfterEditing(node:any){
  if(!canAutoResize(node))return;
  const rendered=node.nodeEl?.querySelector('.markdown-preview-view.markdown-rendered');
  if(setNodeHeight(node,measuredHeight(rendered,el=>el.clientHeight)))node.canvas?.requestSave();
}

const FILE_REFRESH_MS=300;
/** The quick editor writes into a card that is not being edited, so fit it once its new text is drawn. A note is read again a moment after it is saved, hence the second pass. */
function resizeAfterQuickEditor({id,canvas}:any){
  const fit=()=>{
    const node=canvas?.nodes?.get(id);if(!canAutoResize(node))return;
    node.child?.previewMode?.renderer?.onRendered?.(()=>{if(canvas.nodes.get(id)===node&&!node.isEditing)resizeAfterEditing(node);});
  };
  fit();window.setTimeout(fit,FILE_REFRESH_MS);
}

export function watchEditingState(host:Plugin,node:any){
  const proto=Object.getPrototypeOf(node);if(!proto||proto.__uctAutoResize)return;
  const original=proto.setIsEditing;if(typeof original!=='function')return;
  const patched=function(this:any,editing:boolean,...rest:any[]){
    const result=original.call(this,editing,...rest);
    if(canAutoResize(this))window.setTimeout(()=>{if(editing)resizeWhileTyping(this,this.child?.editMode?.cm?.dom);else if(!this.isEditing)resizeAfterEditing(this);},10);
    return result;
  };
  proto.setIsEditing=patched;proto.__uctAutoResize=true;
  host.register(()=>{if(proto.setIsEditing===patched)proto.setIsEditing=original;delete proto.__uctAutoResize;});
}

function toggleAutoResize(host:Host,canvas:any,nodes:any[],enabled:boolean){
  for(const node of nodes){
    watchEditingState(host,node);node.setData({...node.getData(),dynamicHeight:!enabled});
    if(node.isEditing)resizeWhileTyping(node,node.child?.editMode?.cm?.dom);else resizeAfterEditing(node);
  }
  canvas.requestSave();
  decorateToolbar(host,canvas);
}

const autoResizeNodes=(canvas:any)=>selectionOf(canvas).filter((n:any)=>isAutoResizeNodeType(n.getData()));

/** The shortcut does what the toolbar button does, whichever plugin the button belongs to. */
function switchAutoResize(host:Host,canvas:any){
  const nodes=autoResizeNodes(canvas);if(!nodes.length)return;
  const enabled=nodes.some((n:any)=>n.getData().dynamicHeight);
  if(advancedAutoResize(host.app))canvas.menu?.menuEl?.querySelector(`#${AUTO_RESIZE_BUTTON_ID}`)?.click();
  else toggleAutoResize(host,canvas,nodes,enabled);
  const on=nodes.some((n:any)=>n.getData().dynamicHeight);
  if(on!==enabled)new Notice(on?'auto resize 켬: 높이가 글에 맞춰집니다':'auto resize 끔');
}

// ---- Selection toolbar (the bar that appears above selected cards) ----
function autoResizeButton(host:Host,canvas:any){
  if(canvas.readonly)return null;
  const nodes=autoResizeNodes(canvas);if(!nodes.length)return null;
  const enabled=nodes.some((n:any)=>n.getData().dynamicHeight);
  const button=activeDocument.createElement('button');button.id=AUTO_RESIZE_BUTTON_ID;button.classList.add('clickable-icon');
  setIcon(button,enabled?'scan-text':'lock');setTooltip(button,enabled?'Disable auto-resize':'Enable auto-resize',{placement:'top'});
  button.addEventListener('click',()=>toggleAutoResize(host,canvas,nodes,enabled));
  return button;
}

function autoHeightButton(canvas:any){
  if(selectionOf(canvas).some(isEditing)||[...(canvas.nodes?.values()??[])].some(isEditing)||!loomAutoHeightNodes(canvas).length)return null;
  const button=activeDocument.createElement('button');button.className=`clickable-icon ${AUTO_HEIGHT_BUTTON_CLASS}`;button.type='button';button.setAttribute('aria-label','Auto height');button.title='Auto height';
  try{setIcon(button,'move-vertical');}catch{button.textContent='H';}
  button.addEventListener('click',(event:MouseEvent)=>{event.preventDefault();event.stopPropagation();applyAutoHeight(canvas,button);});
  return button;
}

function decorateToolbar(host:Host,canvas:any){
  host.textTool?.syncPanel(canvas);
  const menuEl:HTMLElement|undefined=canvas?.menu?.menuEl;if(!(menuEl instanceof HTMLElement))return;
  // Redraw the buttons where they already were, as Advanced Canvas replaces its button in place.
  // Appending would push them behind buttons other modules added after them (Mini Palette).
  const advanced=advancedAutoResize(host.app),oldResize=advanced?null:menuEl.querySelector(`#${AUTO_RESIZE_BUTTON_ID}`),oldHeight=menuEl.querySelector(`.${AUTO_HEIGHT_BUTTON_CLASS}`),oldFont=menuEl.querySelector('.uct-text-font');
  const anchor=(oldFont??oldHeight??oldResize)?.nextSibling??menuEl.querySelector(':scope > .cp-canvas-toolbar-separator');
  oldResize?.remove();oldHeight?.remove();oldFont?.remove();
  if(!selectionOf(canvas).length)return;
  const resize=advanced?null:autoResizeButton(host,canvas);if(resize)menuEl.insertBefore(resize,anchor);
  const height=autoHeightButton(canvas);if(height)menuEl.insertBefore(height,anchor);
  const font=host.textTool?.fontButton(canvas);if(font)menuEl.insertBefore(font,anchor);
}

// Obsidian rebuilds the selection toolbar in menu.render(); add the buttons right after it,
// as Advanced Canvas does, instead of watching the canvas DOM.
function patchToolbar(host:Host,canvas:any){
  const proto=canvas?.menu&&Object.getPrototypeOf(canvas.menu);if(!proto||proto.__uctCardTools)return;
  const original=proto.render;if(typeof original!=='function')return;
  const patched=function(this:any,...args:any[]){const result=original.apply(this,args);try{decorateToolbar(host,this.canvas);}catch(error){console.error('UCT card tools toolbar',error);}return result;};
  proto.render=patched;proto.__uctCardTools=true;
  host.register(()=>{if(proto.render===patched)proto.render=original;delete proto.__uctCardTools;});
}

function onCanvasOpened(host:Host){
  const canvas=host.canvasView()?.canvas;if(!canvas)return;
  patchToolbar(host,canvas);
  const first=[...canvas.nodes.values()].find(canAutoResize);if(first)watchEditingState(host,first);
}

export function registerCardTools(host:Host){
  const {workspace}=host.app;
  workspace.onLayoutReady(()=>onCanvasOpened(host));
  host.registerEvent(workspace.on('active-leaf-change',()=>onCanvasOpened(host)));

  host.addCommand({id:'quick-merge-selected-cards',name:'Quick merge current selection',checkCallback:checking=>{const c=activeCanvas(host);if(!c||!selectionOf(c).length||hasPortalCard(c))return false;if(!checking)quickMerge(host,c);return true;}});
  host.addCommand({id:'create-group-around-selection',name:'Group selected nodes',checkCallback:checking=>{const c=host.canvasView()?.canvas;if(!c||!c.selection?.size)return false;if(!checking)createGroupAroundSelection(c);return true;}});
  host.addCommand({id:'encapsulate-selection',name:'Encapsulate selection',checkCallback:checking=>{const c=activeCanvas(host);if(!c||!c.selection?.size||hasPortalCard(c))return false;if(!checking)runEncapsulate(host,c);return true;}});

  host.addCommand({id:'card-auto-resize',name:'선택한 카드 auto resize 켜기/끄기',hotkeys:[{modifiers:['Alt'],key:'r'}],checkCallback:checking=>{const c=activeCanvas(host);if(!c||!autoResizeNodes(c).length)return false;if(!checking)switchAutoResize(host,c);return true;}});
  host.modules.editor.editorManager.uctClosed=resizeAfterQuickEditor;
  host.modules.mindmap.uctAutoResize={isDefaultKey:()=>host.usesDefaultHotkey('card-auto-resize'),toggle:()=>{const c=activeCanvas(host);if(c)switchAutoResize(host,c);}};

  host.registerEvent(workspace.on('canvas:selection-menu' as any,(menu:Menu,canvas:any)=>{
    if(!canvas?.selection?.size||hasPortalCard(canvas))return;
    placeUctSections(menu);
    menu.addItem(item=>item.setTitle('Quick merge').setIcon('file-plus').setSection(CARD_TOOLS_SECTION).onClick(()=>quickMerge(host,canvas)));
    menu.addItem(item=>item.setTitle('Encapsulate').setIcon('file-plus').setSection(CARD_TOOLS_SECTION).onClick(()=>runEncapsulate(host,canvas)));
  }));
  host.registerEvent(workspace.on('canvas:node-menu' as any,(menu:Menu,node:any)=>{
    const text=node?.getData?.()?.text;if(typeof text!=='string'||!text.trim()||isPortalCard(node))return;
    placeUctSections(menu);
    menu.addItem(item=>item.setTitle('Split card...').setIcon('split').setSection(CARD_TOOLS_SECTION).onClick(()=>new SplitCardModal(host.app,node).open()));
  }));

  // Advanced Canvas grows an auto-resize card while its text is typed.
  const {EditorView}=require('@codemirror/view');
  host.registerEditorExtension(EditorView.updateListener.of((update:any)=>{
    if(!update.docChanged)return;
    let editor:any;try{editor=update.state.field(editorInfoField);}catch{return;}
    const node=editor?.node;if(node)resizeWhileTyping(node,update.view.dom);
  }));
}
