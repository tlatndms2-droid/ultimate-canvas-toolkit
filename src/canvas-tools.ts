// Pure helpers for the card tools brought over from Canvas Loom and Advanced Canvas.
// They only take and return plain canvas JSON so they can be tested without Obsidian.

export interface Box {x:number;y:number;width:number;height:number}
export interface NodeData extends Box {id:string;type:string;text?:string;file?:string;url?:string;label?:string;[key:string]:any}
export interface EdgeData {id:string;fromNode:string;toNode:string;[key:string]:any}

export function bounds(nodes:Box[]):Box {
  const x=Math.min(...nodes.map(n=>n.x)),y=Math.min(...nodes.map(n=>n.y));
  const right=Math.max(...nodes.map(n=>n.x+n.width)),bottom=Math.max(...nodes.map(n=>n.y+n.height));
  return {x,y,width:right-x,height:bottom-y};
}

/** Box of a new group around the selection, with room on every side. */
export function groupBox(nodes:Box[],padding:number):Box {
  const b=bounds(nodes);
  return {x:b.x-padding,y:b.y-padding,width:b.width+padding*2,height:b.height+padding*2};
}

/**
 * Split a canvas into the part moved to a new file and what stays.
 * Moved nodes are shifted so the new file starts at (0,0). Edges with both ends inside move with them;
 * edges that crossed the selection are dropped, because their other end no longer exists in either file.
 */
export function encapsulate(nodes:NodeData[],edges:EdgeData[],ids:Set<string>) {
  const moved=nodes.filter(n=>ids.has(n.id)),b=bounds(moved);
  const inner={
    nodes:moved.map(n=>({...n,x:n.x-b.x,y:n.y-b.y})),
    edges:edges.filter(e=>ids.has(e.fromNode)&&ids.has(e.toNode)),
  };
  const dropped=edges.filter(e=>ids.has(e.fromNode)!==ids.has(e.toNode)).map(e=>e.id);
  return {inner,box:b,dropped};
}

/**
 * Canvas Loom's merge order. Its default "yx" goes column by column: x first, then y, treating cards
 * within 10px as the same column. Kept as Loom does it so merged text comes out in the familiar order.
 */
export function mergeOrder<T extends Box>(nodes:T[]):T[] {
  return [...nodes].sort((a,b)=>Math.abs(a.x-b.x)>10?a.x-b.x:a.y-b.y);
}

/** Text cards to merge, in order, and the card that replaces them (first card's place and width). */
export function mergeCards(nodes:NodeData[]) {
  const sources=mergeOrder(nodes.filter(n=>n.type==='text'&&(n.text??'').trim()));
  if(sources.length<2)return null;
  const first=sources[0];
  return {
    sources,
    card:{x:first.x,y:first.y,width:first.width||400,height:sources.reduce((sum,n)=>sum+(n.height||400),0),text:sources.map(n=>n.text!.trim()).join('\n\n')},
  };
}

export type SplitMode={kind:'delimiter';delimiter:string}|{kind:'blank'}|{kind:'heading';level:number};

const trimLeadingBlank=(part:string)=>part.replace(/^(?:[ \t]*\r?\n)+/,'');

/** Loom's three ways of cutting a card. Empty pieces are dropped. */
export function splitParts(text:string,mode:SplitMode):string[] {
  if(mode.kind==='blank')return text.split(/\r?\n[ \t]*\r?\n(?:[ \t]*\r?\n)*/).map(trimLeadingBlank).filter(p=>p.trim()&&p.trim()!=='---');
  const lines=text.split(/\r?\n/),parts:string[][]=[[]];
  for(const line of lines){
    if(mode.kind==='delimiter'){if(line.trim()===mode.delimiter.trim()){parts.push([]);continue;}}
    else{const m=/^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);if(m&&m[1].length===mode.level&&parts[parts.length-1].some(l=>l.trim()))parts.push([]);}
    parts[parts.length-1].push(line);
  }
  return parts.map(p=>trimLeadingBlank(p.join('\n')).replace(/\n[ \t]*---[ \t]*\s*$/,'').trimEnd()).filter(p=>p.trim());
}

/** Where piece i (1-based after the original) goes: a grid to the right and below the original card. */
export function splitPosition(base:Box,i:number,perRow=5,gap=20){
  const col=i%perRow,row=Math.floor(i/perRow);
  return {x:base.x+(base.width+gap)*col,y:base.y+(base.height+gap)*row};
}
