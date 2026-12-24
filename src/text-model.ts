// Rules of the Canvas text tool (no Obsidian imports, so tests can load it).
import {BASE,MAX,MIN,clampScale} from './card-font-model.ts';

/**
 * Text made by Canvas Text Tool keeps its look in `cdtText`. UCT writes the same fields, so either plugin can show
 * the other's text. `hug` is UCT's own: the box follows the text instead of the text following the box.
 * With `wrap` the box is the user's own: long text goes on to the next line and the height only grows when it must.
 * `words` keeps words whole at the end of a line. Older texts get it when their box is dragged, so none reflows by itself.
 */
export interface TextStyle{size:number;fontFamily:string;padding:number;autoFit:boolean;hug?:boolean;wrap?:boolean;words?:boolean}
export interface Rect{x:number;y:number;width:number;height:number}
export const LINE_HEIGHT=1.35,CLICK_PX=8,MIN_WIDTH=20,MIN_HEIGHT=12;
const ORIGINAL_STYLE:TextStyle={size:24,fontFamily:'',padding:8,autoFit:false};

export const isTextData=(data:any)=>data?.type==='text'&&!!data.cdtText&&typeof data.cdtText==='object';
export function readStyle(saved:any):TextStyle{
  const style={...ORIGINAL_STYLE,...saved};
  return {...style,size:Number.isFinite(style.size)&&style.size>0?style.size:ORIGINAL_STYLE.size};
}
export const newStyle=(size:number,fontFamily:string,wrap=false):TextStyle=>({size,fontFamily,padding:0,autoFit:false,hug:true,...(wrap?{wrap,words:true}:{})});

/** Text uses the same % as cards: 100% is the app's text size (`base`). */
export const percentOf=(size:number,base:number)=>Math.round(size/base*BASE);
export const sizeOf=(percent:number,base:number)=>Math.round(base*percent)/BASE;
/** One line of the text fills the dragged height. */
export const percentFromHeight=(height:number,base:number)=>clampScale(height/LINE_HEIGHT/base*BASE)!;
/** A short drag or a plain click means "the usual size". */
export const draggedPercent=(height:number,zoom:number,base:number,usual:number)=>height*zoom>CLICK_PX?percentFromHeight(height,base):usual;

/** The width to keep from a drag; null when it was a click or is too narrow for one letter, so the box follows the text. */
export const drawnWidth=(width:number,zoom:number,size:number)=>width*zoom>CLICK_PX&&width>=size?Math.round(width):null;

/** The box while a side or a corner is dragged; each direction is free. */
export function draggedSize(start:Rect,dx:number,dy:number,direction:string){
  const x=direction.includes('left')?-dx:direction.includes('right')?dx:0,y=direction.includes('top')?-dy:direction.includes('bottom')?dy:0;
  return {width:Math.max(MIN_WIDTH,Math.round(start.width+x)),height:Math.max(MIN_HEIGHT,Math.round(start.height+y))};
}
/** The largest % that fits; null when even the smallest does not. */
export function largestPercent(fits:(percent:number)=>boolean){
  if(!fits(MIN))return null;
  let low=MIN,high=MAX;while(low<high){const middle=Math.ceil((low+high)/2);if(fits(middle))low=middle;else high=middle-1;}
  return low;
}
/** For a text that is not drawn, so it cannot be measured. */
export const scaledPercent=(start:number,from:Rect,to:{width:number;height:number})=>clampScale(start*Math.min(to.width/from.width,to.height/from.height))!;
/** The side or corner across from the dragged one stays where it is. */
export function anchorRect(start:Rect,size:{width:number;height:number},corner:string):Rect{
  return {
    x:corner.includes('left')?start.x+start.width-size.width:start.x,
    y:corner.includes('top')?start.y+start.height-size.height:start.y,
    ...size,
  };
}
