import {folderSubtree,type LibraryData,type LibraryFolder,type StoredItem} from './library.ts';
export type GroupMode='folder'|'type'|'tile'|'none';
export const GROUP_MODES:[GroupMode,string][]=[['folder','폴더별로 묶기'],['type','종류별로 묶기'],['tile','폴더 타일로 보기'],['none','묶지 않기']];
/** A group without a title holds items that are shown as one plain list. */
export interface ItemGroup {key:string;title:string;items:StoredItem[];folder?:LibraryFolder;kind?:string;}
export interface ItemLayout {tiles:LibraryFolder[];groups:ItemGroup[];}
export interface GroupOptions {view:string;mode:GroupMode;searching:boolean;everywhere:boolean;kinds:string[];kindOf:(item:StoredItem)=>string;}
const plain=(items:StoredItem[]):ItemGroup=>({key:'',title:'',items});
/** Splits a sorted list for display. The order inside every group stays the order of the list. */
export function layoutItems(data:LibraryData,items:StoredItem[],{view,mode,searching,everywhere,kinds,kindOf}:GroupOptions):ItemLayout{
  if(mode==='type')return {tiles:[],groups:kinds.map(kind=>({key:'type:'+kind,title:kind,kind,items:items.filter(item=>kindOf(item)===kind)})).filter(group=>group.items.length)};
  const children=mode==='none'||everywhere?[]:data.folders.filter(folder=>folder.parentId===view);
  // Tiles show folders, not items, so a search would hide what it found behind them.
  if(!children.length||mode==='tile'&&searching)return {tiles:[],groups:[plain(items)]};
  const own=items.filter(item=>item.folderId===view);
  if(mode==='tile')return {tiles:children,groups:[plain(own)]};
  const groups:ItemGroup[]=children.map(folder=>{const tree=folderSubtree(data,folder.id);return {key:folder.id,title:folder.name,folder,items:items.filter(item=>item.folderId!==null&&tree.has(item.folderId))};}).filter(group=>group.items.length||!searching);
  if(own.length)groups.push({key:'own',title:'하위 폴더에 넣지 않은 자료',items:own});
  return {tiles:[],groups};
}
