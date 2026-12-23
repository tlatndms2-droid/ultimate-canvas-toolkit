export type StoredItem = Record<string, any> & {id:string;displayTitle:string;folderId:string|null;origin:Record<string,any>;createdAt:number;modifiedAt:number};
/** icon and color exist only when the user chose them. */
export interface LibraryFolder {id:string;name:string;parentId:string|null;icon?:string;color?:string;}
/** The chosen look of a folder read from a file; anything unusable falls back to the default. */
export function folderLook(folder:any):Pick<LibraryFolder,'icon'|'color'>{
  return {...(typeof folder?.icon==='string'&&/^[a-z0-9-]+$/.test(folder.icon)&&{icon:folder.icon}),...(typeof folder?.color==='string'&&/^#[0-9a-f]{6}$/i.test(folder.color)&&{color:folder.color})};
}
export interface LibraryData {version:1;migrated:boolean;items:Record<string,StoredItem>;folders:LibraryFolder[];ui:{storageWidth?:number;mainWidth?:number;mainX?:number;collapsedFolders?:string[];formatsCollapsed?:boolean;open:boolean;left:boolean;mode:'grid'|'list';sort:string;group?:'folder'|'type'|'tile'|'none';width:number;height:number;x:number|null;y:number|null};}
export const uid=()=>crypto.randomUUID().replaceAll('-','');
export const emptyLibrary=():LibraryData=>({version:1,migrated:false,items:{},folders:[],ui:{open:false,left:true,mode:'grid',sort:'modified-desc',width:1060,height:660,x:null,y:null}});
export function folderCounts(data:LibraryData):Map<string,number>{
  const parents=new Map(data.folders.map(f=>[f.id,f.parentId]));
  const counts=new Map(data.folders.map(f=>[f.id,0]));
  for(const item of Object.values(data.items)){
    let id=item.folderId;const visited=new Set<string>();
    while(id&&parents.has(id)&&!visited.has(id)){visited.add(id);counts.set(id,(counts.get(id)??0)+1);id=parents.get(id)??null;}
  }return counts;
}
/** The folder itself and every folder under it; the folder count already includes these, so the list must too. */
export function folderSubtree(data:LibraryData,id:string):Set<string>{
  const tree=new Set([id]);let grew=true;
  while(grew){grew=false;for(const f of data.folders)if(f.parentId&&tree.has(f.parentId)&&!tree.has(f.id)){tree.add(f.id);grew=true;}}
  return tree;
}
/** Moves a folder under another folder (or to the top with null). Refuses moves that would put a folder inside itself. */
/** Puts a folder right before or after another folder, at that folder's level. Refuses moves into the folder's own subtree. */
export function placeFolder(data:LibraryData,id:string,targetId:string,side:'before'|'after'):boolean{
  const folder=data.folders.find(f=>f.id===id),target=data.folders.find(f=>f.id===targetId);
  if(!folder||!target||id===targetId||folderSubtree(data,id).has(targetId))return false;
  folder.parentId=target.parentId;data.folders.splice(data.folders.indexOf(folder),1);
  data.folders.splice(data.folders.indexOf(target)+(side==='after'?1:0),0,folder);return true;
}
/** Hand-made order: items never placed by hand stay on top, newest first, so fresh collections remain easy to find. */
export function compareManualOrder(a:StoredItem,b:StoredItem){
  const x=typeof a.order==='number'?a.order:null,y=typeof b.order==='number'?b.order:null;
  if(x===null||y===null)return x===null&&y===null?b.createdAt-a.createdAt:x===null?-1:1;
  return x-y;
}
/** Moves the dragged items next to the target within the list the user is looking at, then numbers that list in its new order. */
export function reorderItems(data:LibraryData,shownIds:string[],movedIds:string[],targetId:string,side:'before'|'after'):boolean{
  const moved=new Set(movedIds.filter(id=>shownIds.includes(id)));if(!moved.size||moved.has(targetId))return false;
  const rest=shownIds.filter(id=>!moved.has(id)),at=rest.indexOf(targetId);if(at<0)return false;
  rest.splice(at+(side==='after'?1:0),0,...shownIds.filter(id=>moved.has(id)));
  rest.forEach((id,index)=>{const item=data.items[id];if(item)item.order=index;});return true;
}
export function moveFolder(data:LibraryData,id:string,parentId:string|null):boolean{
  const folder=data.folders.find(f=>f.id===id);if(!folder||folder.parentId===parentId)return false;
  if(parentId!==null&&(!data.folders.some(f=>f.id===parentId)||folderSubtree(data,id).has(parentId)))return false;
  folder.parentId=parentId;return true;
}
export function validateLibrary(value:any):asserts value is LibraryData {
  if(value?.version!==1||!value.items||typeof value.items!=='object'||Array.isArray(value.items)||!Array.isArray(value.folders))throw Error('지원하지 않는 Mini 보관함 형식입니다.');
  const folderIds=new Set(value.folders.map((f:any)=>f.id));
  if(folderIds.size!==value.folders.length)throw Error('중복된 폴더 ID입니다.');
  for(const f of value.folders){if(typeof f.id!=='string'||typeof f.name!=='string'||(f.parentId!==null&&!folderIds.has(f.parentId)))throw Error('폴더 경로가 올바르지 않습니다.');const seen=new Set([f.id]);let p=f.parentId;while(p){if(seen.has(p))throw Error('폴더 순환 참조입니다.');seen.add(p);p=value.folders.find((x:any)=>x.id===p)?.parentId;}}
  for(const [id,item] of Object.entries(value.items) as [string,StoredItem][]){if(id!==item.id||typeof item.displayTitle!=='string'||(item.folderId!==null&&!folderIds.has(item.folderId)))throw Error('보관 항목이 올바르지 않습니다.');}
}
/** Libraries saved by 0.4.1 and older kept folderless items in two places. The built-in 미분류 becomes Inbox (folderId null) and its
 * folders move to the top. One the user renamed is the user's own folder and stays. Safe to run on every load. */
export function mergeUnclassified(data:any){
  if(!data||!Array.isArray(data.folders)||!data.items||typeof data.items!=='object')return;
  const old=data.folders.find((f:any)=>f?.id==='unclassified');if(old&&old.name!=='미분류')return;
  for(const item of Object.values(data.items) as any[])if(item?.folderId==='unclassified')item.folderId=null;
  if(!old)return;
  for(const folder of data.folders)if(folder?.parentId==='unclassified')folder.parentId=null;
  data.folders=data.folders.filter((f:any)=>f!==old);
}
/** A name no sibling uses yet: "새 폴더", then "새 폴더 2". */
export function newFolderName(data:LibraryData,parentId:string|null):string{
  const taken=new Set(data.folders.filter(f=>f.parentId===parentId).map(f=>f.name));
  let name='새 폴더';for(let n=2;taken.has(name);n++)name='새 폴더 '+n;return name;
}
/** Sends the items to Inbox and lifts the subfolders one level. `undo` leaves contents moved elsewhere since then where they were put. */
export function deleteFolder(data:LibraryData,id:string):{items:number;folders:number;undo:()=>void}{
  const index=data.folders.findIndex(f=>f.id===id),folder=data.folders[index];if(!folder)return {items:0,folders:0,undo:()=>{}};
  const parent=folder.parentId;
  const children=data.folders.filter(f=>f.parentId===id),items=Object.values(data.items).filter(item=>item.folderId===id);
  for(const child of children)child.parentId=parent;for(const item of items)item.folderId=null;
  data.folders=data.folders.filter(f=>f.id!==id);
  return {items:items.length,folders:children.length,undo:()=>{
    if(data.folders.some(f=>f.id===id))return;
    if(folder.parentId!==null&&!data.folders.some(f=>f.id===folder.parentId))folder.parentId=null;
    data.folders.splice(index,0,folder);
    for(const child of children)if(child.parentId===parent)child.parentId=id;
    for(const item of items)if(item.folderId===null)item.folderId=id;
  }};
}
/** Text collected from a note is a copy: the note is only where it came from, not the file it stands for. */
export function hasOwnText(item:StoredItem):boolean{return item.type==='card'&&typeof item.content==='string'&&!!item.content.trim();}
/** The path of an original that is not in the Vault right now. It may have been renamed or synced late while Obsidian was closed, so the item is kept and only marked. */
export function missingSource(item:StoredItem,exists:(path:string)=>boolean):string|null{if(item.uctPortal||hasOwnText(item))return null;const path=item.origin?.filePath??item.sourceReferencePath;return path&&!exists(path)?path:null;}
export function removeSource(data:LibraryData,path:string,folder=false):string[]{
  const matches=(p:unknown)=>typeof p==='string'&&(p===path||folder&&p.startsWith(path+'/'));const removed:string[]=[];
  for(const item of Object.values(data.items)){
    if(hasOwnText(item)&&matches(item.origin?.filePath)){delete item.origin.filePath;delete item.origin.textRange;continue;}
    if(!item.uctPortal?.independent&&(matches(item.origin?.filePath)||matches(item.sourceReferencePath))){delete data.items[item.id];removed.push(item.id);continue;}
    for(const graph of itemGraphs(item)){const bad=new Set((graph.nodes??[]).filter((n:any)=>matches(n.file)).map((n:any)=>n.id));if(bad.size){graph.nodes=graph.nodes.filter((n:any)=>!bad.has(n.id));graph.edges=(graph.edges??[]).filter((e:any)=>!bad.has(e.fromNode)&&!bad.has(e.toNode));}}
    if(item.group&&!item.group.nodes.length&&!item.uctPortal){delete data.items[item.id];removed.push(item.id);}
  }return removed;
}
function itemGraphs(item:StoredItem):any[]{return [item.group,item.uctPreviewGroup,item.uctPortal?.transfer,...Object.values(item.uctPortal?.transfer?.canvasPortalTransfer?.portals??{}).map((p:any)=>p.graph)].filter(Boolean);}
export function renameSource(data:LibraryData,oldPath:string,newPath:string){const map=(p:any)=>typeof p==='string'&&(p===oldPath||p.startsWith(oldPath+'/'))?newPath+p.slice(oldPath.length):p;for(const item of Object.values(data.items)){if(!item.uctPortal?.independent){item.origin.filePath=map(item.origin.filePath);if(item.sourceReferencePath)item.sourceReferencePath=map(item.sourceReferencePath);}if(item.uctPortal?.assets)item.uctPortal.assets=item.uctPortal.assets.map(map);for(const g of itemGraphs(item))for(const n of g.nodes??[])if(n.file)n.file=map(n.file);}}
export function migratePalette(data:LibraryData,old:any){
  if(data.migrated)return;const originals=old?.items??{};const pending=new Set(old?.pendingItemIds??[]);const mappedFolders=new Map<string,string>();const assigned=new Set<string>();
  const addItem=(id:string,parent:string|null)=>{if(!originals[id])return;if(assigned.has(id)){const clone=structuredClone(originals[id]);clone.id=uid();clone.folderId=parent;clone.tags=[];clone.canvasPlacements=[];data.items[clone.id]=clone;return;}const item=structuredClone(originals[id]);item.id=id;item.folderId=parent;item.tags=[];item.canvasPlacements=[];item.origin??={};data.items[id]=item;assigned.add(id);};
  const visited=new Set<string>();const addCollection=(id:string,parent:string)=>{if(visited.has(id))return;visited.add(id);const c=old.collections?.[id];if(!c)return;const folderId=uid();mappedFolders.set(id,folderId);data.folders.push({id:folderId,name:c.name,parentId:parent});for(const itemId of c.itemIds??[])addItem(itemId,folderId);for(const child of c.childCollectionIds??[])addCollection(child,folderId);};
  for(const id of pending)addItem(id as string,null);
  for(const w of Object.values(old?.workspaces??{}) as any[]){if(w.kind==='archive'&&!(w.looseItemIds?.length||w.rootCollectionIds?.length))continue;const wid=uid();data.folders.push({id:wid,name:w.name,parentId:null});for(const c of w.rootCollectionIds??[])addCollection(c,wid);for(const id of w.looseItemIds??[])addItem(id,wid);}
  // Old storage items without a folder go to Inbox, but unlike collected ones they may still be claimed by the item that owns them.
  const loose=new Set<string>();for(const id of old?.uiState?.miniPalette?.storageItemIds??[])if(!assigned.has(id)){addItem(id,null);loose.add(id);}
  // Preserve item-owned subtrees as named folders instead of flattening them.
  const expanded=new Set<string>();
  const descendants=(id:string)=>{if(expanded.has(id))return;expanded.add(id);const item=originals[id],target=data.items[id];if(!item||!target)return;const children=(item.childItemIds??[]).filter((child:string)=>!!originals[child]),collections=item.childCollectionIds??[];if(!children.length&&!collections.length)return;const folder=uid();data.folders.push({id:folder,name:item.displayTitle||'자료',parentId:target.folderId});for(const c of collections)addCollection(c,folder);for(const child of children){if(!assigned.has(child))addItem(child,folder);else if(loose.has(child)&&data.items[child]?.folderId===null)data.items[child].folderId=folder;descendants(child);}};
  for(const id of [...assigned])descendants(id);
  for(const id of Object.keys(originals))if(!assigned.has(id)){addItem(id,null);loose.add(id);descendants(id);}
  data.migrated=true;validateLibrary(data);
}
