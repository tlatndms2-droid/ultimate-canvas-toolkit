// Rules for the Canvas options UCT keeps in canvas-options.json (no Obsidian imports, so tests can load it).
import {BASE,STEP,clampScale} from './card-font-model.ts';

export interface CanvasOptions{
  /** % added per drag step of the size badge. */
  snap:number;
  /** Size new text cards start with, while `newCardScaleOn` is on. */
  newCardScaleOn:boolean;newCardScale:number;
  /** New text cards start with auto resize on. */
  newCardAutoResize:boolean;
  textTool:boolean;
  /** Font of the last text; empty for the app's own. */
  textFont:string;
}
export const DEFAULT_OPTIONS:CanvasOptions={snap:STEP,newCardScaleOn:false,newCardScale:BASE,newCardAutoResize:false,textTool:true,textFont:''};
export const SNAP_MIN=1,SNAP_MAX=100;
export function clampSnap(value:unknown):number{
  const number=Math.round(Number(value));
  return Number.isFinite(number)&&number!==0?Math.min(SNAP_MAX,Math.max(SNAP_MIN,number)):STEP;
}
/** Values missing from or broken in the file fall back to the defaults. */
export function readOptions(saved:any):CanvasOptions{
  const flag=(key:'newCardScaleOn'|'newCardAutoResize'|'textTool')=>typeof saved?.[key]==='boolean'?saved[key]:DEFAULT_OPTIONS[key];
  return {
    snap:saved?.snap===undefined?DEFAULT_OPTIONS.snap:clampSnap(saved.snap),
    newCardScaleOn:flag('newCardScaleOn'),newCardScale:clampScale(saved?.newCardScale)??BASE,
    newCardAutoResize:flag('newCardAutoResize'),textTool:flag('textTool'),textFont:typeof saved?.textFont==='string'?saved.textFont:'',
  };
}
/** The % a new text card starts with. */
export const newCardScale=(options:CanvasOptions)=>options.newCardScaleOn?options.newCardScale:BASE;
