/** The portal view of the Outliner: every portal of the Canvas file as one tree (no Obsidian imports, so tests can load it). */
export interface PortalItem{id:string;name:string;code:string;parent:string|null;link:boolean}
export interface PortalTree{file:string;current:string|null;portals:PortalItem[]}
export interface PortalRow extends PortalItem{depth:number;hasChildren:boolean;open:boolean}

const byCode=(a:PortalItem,b:PortalItem)=>a.code.localeCompare(b.code,undefined,{numeric:true})||a.id.localeCompare(b.id);
/** A portal whose parent is missing, or that is part of a loop, hangs from the Canvas so it can still be reached. */
function children(portals:PortalItem[]){
  const byId=new Map(portals.map(p=>[p.id,p])),tree=new Map<string|null,PortalItem[]>();
  const reachesRoot=(portal:PortalItem)=>{const seen=new Set<string>();let at:PortalItem|undefined=portal;while(at){if(seen.has(at.id))return false;seen.add(at.id);if(!at.parent)return true;at=byId.get(at.parent);}return false;};
  for(const portal of [...portals].sort(byCode)){const parent=portal.parent&&byId.has(portal.parent)&&reachesRoot(portal)?portal.parent:null;tree.set(parent,[...tree.get(parent)??[],portal]);}
  return tree;
}
/** Rows under the Canvas row. The first level is always listed; `closed` hides what is below a portal. */
export function portalRows(portals:PortalItem[],closed:ReadonlySet<string>):PortalRow[]{
  const tree=children(portals),rows:PortalRow[]=[];
  const add=(parent:string|null,depth:number)=>{for(const portal of tree.get(parent)??[]){
    const hasChildren=!!tree.get(portal.id)?.length,open=hasChildren&&!closed.has(portal.id);
    rows.push({...portal,depth,hasChildren,open});if(open)add(portal.id,depth+1);
  }};
  add(null,1);return rows;
}
/** What "전체 접기" closes. The Canvas row is not one of them, so the first level stays in view. */
export const foldable=(portals:PortalItem[])=>portalRows(portals,new Set()).filter(row=>row.hasChildren).map(row=>row.id);
export function findPortals(portals:PortalItem[],query:string):PortalItem[]{
  const words=query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return [...portals].sort(byCode).filter(p=>{const text=(p.name+' '+p.code).toLocaleLowerCase();return words.every(word=>text.includes(word));});
}
