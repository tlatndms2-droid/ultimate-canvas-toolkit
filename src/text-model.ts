// Rules of the Canvas text tool (no Obsidian imports, so tests can load it).
import {BASE,clampScale} from './card-font-model.ts';

/**
 * Text made by Canvas Text Tool keeps its look in `cdtText`. UCT writes the same fields, so either plugin can show
 * the other's text. `hug` is UCT's own: the box follows the text instead of the text following the box.
 * With `wrap` only its height does: the width is the one the user drew, and long text goes on to the next line.
 */
export interface TextStyle{size:number;fontFamily:string;padding:number;autoFit:boolean;hug?:boolean;wrap?:boolean}
export interface Rect{x:number;y:number;width:number;height:number}
export const LINE_HEIGHT=1.35,CLICK_PX=8;
const ORIGINAL_STYLE:TextStyle={size:24,fontFamily:'',padding:8,autoFit:false};

export const isTextData=(data:any)=>data?.type==='text'&&!!data.cdtText&&typeof data.cdtText==='object';
export function readStyle(saved:any):TextStyle{
  const style={...ORIGINAL_STYLE,...saved};
  return {...style,size:Number.isFinite(style.size)&&style.size>0?style.size:ORIGINAL_STYLE.size};
}
export const newStyle=(size:number,fontFamily:string,wrap=false):TextStyle=>({size,fontFamily,padding:0,autoFit:false,hug:true,...(wrap?{wrap}:{})});

/** Text uses the same % as cards: 100% is the app's text size (`base`). */
export const percentOf=(size:number,base:number)=>Math.round(size/base*BASE);
export const sizeOf=(percent:number,base:number)=>Math.round(base*percent)/BASE;
/** One line of the text fills the dragged height. */
export const percentFromHeight=(height:number,base:number)=>clampScale(height/LINE_HEIGHT/base*BASE)!;
/** A short drag or a plain click means "the usual size". */
export const draggedPercent=(height:number,zoom:number,base:number,usual:number)=>height*zoom>CLICK_PX?percentFromHeight(height,base):usual;

/** The width to keep from a drag; null when it was a click or is too narrow for one letter, so the box follows the text. */
export const drawnWidth=(width:number,zoom:number,size:number)=>width*zoom>CLICK_PX&&width>=size?Math.round(width):null;

/** Dragging a corner changes the same %, in step with the width. */
export function cornerPercent(start:number,width:number,dx:number,corner:string){
  const grow=corner.includes('left')?-dx:dx;
  return clampScale(start*Math.max(.1,(width+grow)/width))!;
}
/** The corner across from the dragged one stays where it is. */
export function anchorRect(start:Rect,size:{width:number;height:number},corner:string):Rect{
  return {
    x:corner.includes('left')?start.x+start.width-size.width:start.x,
    y:corner.includes('top')?start.y+start.height-size.height:start.y,
    ...size,
  };
}
