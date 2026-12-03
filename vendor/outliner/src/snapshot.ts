import type {CanvasDocument} from './model';
const ownedSnapshots=new WeakSet<object>();
// The exact JSON text a frozen snapshot was parsed from. JSON.stringify(JSON.parse(text))===text
// for text that JSON.stringify produced, so callers may reuse it instead of re-serializing.
const snapshotTexts=new WeakMap<object,string>();
export const snapshotText=(value:unknown):string|undefined=>value&&typeof value==='object'?snapshotTexts.get(value as object):undefined;
// Call only for JSON parsed by Outliner, never for Canvas-owned runtime objects.
export function ownSnapshot(doc:CanvasDocument,text?:string):CanvasDocument {
 const freeze=(value:any):void=>{if(!value||typeof value!=='object')return;for(const child of Object.values(value))freeze(child);Object.freeze(value);};
 freeze(doc);ownedSnapshots.add(doc);if(text!==undefined)snapshotTexts.set(doc,text);return doc;
}
export const isOwnedSnapshot=(value:unknown):value is CanvasDocument=>!!value&&typeof value==='object'&&ownedSnapshots.has(value as object);

// Web-preview HTML and the hidden Portal graphs belong to the Canvas file, not to Outliner
// configuration. Nothing in Outliner reads them: each Portal space has its own state, and
// Canvas Search reads the live Portal graphs. Keeping them made the stored snapshot as large
// as the hidden content (23MB for the largest Canvas), rewritten after every edit.
// Retain every other extension field, and never mutate Canvas-owned objects.
export const hasHiddenContent=(doc:CanvasDocument):boolean=>Object.prototype.hasOwnProperty.call(doc,'canvasPortal')||doc.nodes.some(node=>Object.prototype.hasOwnProperty.call(node,'websiteContent'));
export function outlinerSnapshot(doc:CanvasDocument):CanvasDocument {
 if(Object.prototype.hasOwnProperty.call(doc,'canvasPortal')){const {canvasPortal,...rest}=doc as CanvasDocument&{canvasPortal?:unknown};doc=rest as CanvasDocument;}
 return {...doc,nodes:doc.nodes.map(node=>{
  if(!Object.prototype.hasOwnProperty.call(node,'websiteContent'))return node;
  const {websiteContent,...rest}=node;return rest;
 })};
}
