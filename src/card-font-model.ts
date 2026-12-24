// Saved-value rules of the card font module (no Obsidian imports, so tests can load it).
export const BASE=100,MIN=50,MAX=1000,STEP=5,DRAG_STEP_PX=12;
export const DEFAULT:FontState={scale:BASE};
export type Pair=[number,number];
export interface FontState{scale:number;from?:Pair;to?:Pair}
export interface CardSize{state:FontState;size:Pair;native?:Pair}

export const sameSize=(node:any,size?:Pair)=>!!size&&node.width===size[0]&&node.height===size[1];
export function resize(node:any,size?:Pair){if(size&&!sameSize(node,size))node.resize({width:size[0],height:size[1]});}
/** A typed or saved % as a whole number inside the range; null when it is not a number. */
export function clampScale(value:unknown):number|null{
  const number=typeof value==='string'?parseFloat(value):value;
  return typeof number==='number'&&Number.isFinite(number)?Math.min(MAX,Math.max(MIN,Math.round(number))):null;
}
/** The % after dragging the badge up by `distance` px: one `snap` for every step. */
export const dragScale=(start:number,distance:number,snap:number)=>clampScale(start+Math.trunc(distance/DRAG_STEP_PX)*snap)!;
const validPair=(pair:any):pair is Pair=>Array.isArray(pair)&&pair.length===2&&pair.every((d:any)=>Number.isSafeInteger(d)&&d>0);
function validState(stored:any):FontState|null{
  const scale=typeof stored==='number'?stored:stored?.scale;
  if(!Number.isInteger(scale)||scale<MIN||scale>MAX)return null;
  return validPair(stored?.from)&&validPair(stored?.to)?{scale,from:stored.from,to:stored.to}:{scale};
}
export function setSize(sizes:Map<string,FontState>,key:string,value:FontState){if(value.scale===BASE&&!value.to)sizes.delete(key);else sizes.set(key,value);}
export function stateWithSize(scale:number,from:Pair,to:Pair):FontState{return to.every((d,i)=>d===from[i])?{scale}:{scale,from,to};}
export function scaleCard({state,size,native}:CardSize,scale:number):CardSize{
  if(scale===state.scale)return {state,size};
  const target=size.map(d=>Math.max(1,Math.round(d*scale/state.scale))) as Pair;
  if(target.every((d,i)=>d===size[i]))return {state:{...state,scale},size};
  const usesSavedSize=state.to?.every((d,i)=>d===size[i]);
  const from=native??(usesSavedSize?state.from!:size);
  return {state:stateWithSize(scale,from,target),size:target};
}
export function supports(node:any){
  const data=node?.getData?.();
  // The card that leaves a portal is drawn by the portal and cannot be changed.
  if(data?.canvasPortalRef&&data.canvasPortalRef.role!=='entry')return false;
  return data?.type==='text'||(data?.type==='file'&&(node.file?.extension??data.file?.split('.').pop())?.toLowerCase()==='md');
}

/** Saved file: {version:3,sizes:[[[canvasPath,cardId],state],...]} */
export function decodeSizes(raw:any){
  const sizes=new Map<string,FontState>();
  if(!Array.isArray(raw?.sizes))return sizes;
  for(const entry of raw.sizes){
    if(!Array.isArray(entry))continue;
    const [identity,stored]=entry,state=validState(stored);
    if(!state||!Array.isArray(identity)||identity.length!==2||!identity.every((part:any)=>typeof part==='string'))continue;
    setSize(sizes,JSON.stringify(identity),state);
  }
  return sizes;
}
/**
 * Canvas Card Font 0.1.4 kept [path, portal space, id]. A card moved into a portal got a second entry,
 * so one card can have two. Keep the one for the space the card is in now (`spaceOf`).
 */
export function migrateOriginalSizes(raw:any,spaceOf:(path:string,id:string)=>string|null|undefined){
  const found=new Map<string,{space:string|null;state:FontState}[]>();
  for(const entry of Array.isArray(raw?.sizes)?raw.sizes:[]){
    if(!Array.isArray(entry))continue;
    const [identity,stored]=entry,state=validState(stored);
    if(!state||!Array.isArray(identity)||identity.length!==3||typeof identity[0]!=='string'||(identity[1]!==null&&typeof identity[1]!=='string')||typeof identity[2]!=='string')continue;
    const key=JSON.stringify([identity[0],identity[2]]);
    found.set(key,[...found.get(key)??[],{space:identity[1],state}]);
  }
  const sizes=new Map<string,FontState>();
  for(const [key,list] of found){
    const [path,id]=JSON.parse(key),here=spaceOf(path,id);
    const pick=list.find(item=>item.space===here)??list[list.length-1];
    setSize(sizes,key,pick.state);
  }
  return sizes;
}
/** New card ids from a portal copy get the sizes of the cards they were copied from. */
export function copySizes(sizes:Map<string,FontState>,targetPath:string,ids:Iterable<[string,string]>){
  const byId=new Map<string,FontState>();
  for(const [key,state] of sizes)byId.set(JSON.parse(key)[1],state);
  const copied:[string,FontState][]=[];
  for(const [from,to] of ids){const state=byId.get(from);if(state)copied.push([JSON.stringify([targetPath,to]),state]);}
  return copied;
}

