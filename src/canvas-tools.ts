// Pure helpers for the card tools brought over from Canvas Loom and Advanced Canvas.
// They only take and return plain canvas JSON so they can be tested without Obsidian.

export interface Box {x:number;y:number;width:number;height:number}
export interface NodeData extends Box {id:string;type:string;text?:string;file?:string;url?:string;label?:string;[key:string]:any}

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
 * Canvas Loom's merge order. Its default "yx" goes column by column: x first, then y, treating cards
 * within 10px as the same column. Kept as Loom does it so merged text comes out in the familiar order.
 */
export function mergeOrder<T extends Box>(nodes:T[]):T[] {
  return [...nodes].sort((a,b)=>Math.abs(a.x-b.x)>10?a.x-b.x:a.y-b.y);
}

/** Text cards to merge, in order, and the card that replaces them (first card's place and width). */
export function mergeCards(nodes:NodeData[]) {
  const sources=mergeOrder(nodes.filter(n=>n.type==='text'&&(n.text??'').trim()));
  if(!sources.length)return null;
  const first=sources[0];
  return {
    sources,
    card:{x:first.x,y:first.y,width:first.width||400,height:sources.reduce((sum,n)=>sum+(n.height||400),0),text:sources.map(n=>n.text!.trim()).join('\n\n')},
  };
}

/** Lines that ran to a merged card now run to the card that replaced it; lines between merged cards have nothing left to join. */
export function rewireEdges(edges:any[],merged:Set<string>,target:string):any[] {
  return edges.filter(e=>merged.has(e.fromNode)!==merged.has(e.toNode)).map(e=>merged.has(e.fromNode)?{...e,fromNode:target}:{...e,toNode:target});
}

/** Labels and captions of the merged cards on one card: repeats are dropped and the first colour is kept. Null when there were none. */
export function mergeMetadata(records:any[]):{label:string;labelColor:string;caption:string}|null {
  const texts=(key:'label'|'caption')=>[...new Set(records.map(r=>String(r?.[key]??'').trim()).filter(Boolean))];
  const labels=texts('label'),captions=texts('caption');if(!labels.length&&!captions.length)return null;
  return {label:labels.join(' · '),labelColor:records.find(r=>r?.label&&r.labelColor)?.labelColor??'',caption:captions.join('\n')};
}

export type SplitMode={kind:'delimiter';delimiter:string}|{kind:'blank'}|{kind:'heading';level:number};

const trimLeadingBlank=(part:string)=>part.replace(/^(?:[ \t]*\r?\n)+/,'');

/** Which lines belong to a fenced code block, fences included. Signs in there are code, not places to cut. */
function codeLines(lines:string[]):boolean[] {
  let fence='';
  return lines.map(line=>{
    const marker=/^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if(!fence){if(marker&&!(marker[1][0]==='`'&&marker[2].includes('`'))){fence=marker[1];return true;}return false;}
    if(marker&&marker[1][0]===fence[0]&&marker[1].length>=fence.length&&!marker[2].trim())fence='';
    return true;
  });
}

/** Loom's three ways of cutting a card. Empty pieces are dropped. */
export function splitParts(text:string,mode:SplitMode):string[] {
  const lines=text.split(/\r?\n/),code=codeLines(lines),parts:string[][]=[[]];
  for(const [i,line] of lines.entries()){
    if(code[i]){parts[parts.length-1].push(line);continue;}
    if(mode.kind==='blank'){if(!line.trim()){parts.push([]);continue;}}
    else if(mode.kind==='delimiter'){if(line.trim()===mode.delimiter.trim()){parts.push([]);continue;}}
    else{const m=/^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);if(m&&m[1].length===mode.level&&parts[parts.length-1].some(l=>l.trim()))parts.push([]);}
    parts[parts.length-1].push(line);
  }
  if(mode.kind==='blank')return parts.map(p=>p.join('\n')).filter(p=>p.trim()&&p.trim()!=='---');
  return parts.map(p=>trimLeadingBlank(p.join('\n')).replace(/\n[ \t]*---[ \t]*\s*$/,'').trimEnd()).filter(p=>p.trim());
}

/** Where piece i (1-based after the original) goes: a grid to the right and below the original card. */
export function splitPosition(base:Box,i:number,perRow=5,gap=20){
  const col=i%perRow,row=Math.floor(i/perRow);
  return {x:base.x+(base.width+gap)*col,y:base.y+(base.height+gap)*row};
}

/** Advanced Canvas auto resize: measured content height + 4, at least the canvas minimum, rounded up to the 20px grid. */
export function autoResizeHeight(measured:number,minHeight:number,grid=20):number {
  return Math.ceil(Math.max(measured+4,minHeight)/grid)*grid;
}
