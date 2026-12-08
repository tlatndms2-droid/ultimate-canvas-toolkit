/** Continuous invisible resize strips; the whole border is draggable. */
export interface Bounds {x:number;y:number;width:number;height:number}

/** Keeps a saved panel inside the window: shrinks it if it is larger, then pulls it back in from any edge. */
export function fitBounds(bounds:Bounds,viewWidth:number,viewHeight:number,minWidth:number,minHeight:number):Bounds {
  const width=Math.min(viewWidth,Math.max(Math.min(minWidth,viewWidth),bounds.width));
  const height=Math.min(viewHeight,Math.max(Math.min(minHeight,viewHeight),bounds.height));
  const x=Math.max(0,Math.min(viewWidth-width,bounds.x)), y=Math.max(0,Math.min(viewHeight-height,bounds.y));
  return {x,y,width,height};
}

/** onEnd runs once when a drag that actually resized the panel is released, so callers can save without saving on every move. */
export function resizable(panel:HTMLElement,minWidth=360,minHeight=320,onResize=()=>{},onEnd=()=>{}) {
  const doc=panel.ownerDocument, win=doc.defaultView!;
  const abort=new AbortController();
  for(const edge of ['n','s','e','w','ne','nw','se','sw']) {
    const grip=panel.createDiv({cls:'uct-resize-edge uct-resize-'+edge});
    grip.onpointerdown=e=>{
      if(e.button!==0)return;
      e.preventDefault();e.stopPropagation();grip.setPointerCapture(e.pointerId);
      const r=panel.getBoundingClientRect(), x=e.clientX,y=e.clientY;let moved=false;
      const move=(ev:PointerEvent)=>{moved=true;
        let l=r.left,t=r.top,rr=r.right,b=r.bottom;
        if(edge.includes('w'))l=Math.max(0,Math.min(rr-Math.min(minWidth,win.innerWidth),r.left+ev.clientX-x));
        if(edge.includes('e'))rr=Math.min(win.innerWidth,Math.max(l+Math.min(minWidth,win.innerWidth),r.right+ev.clientX-x));
        if(edge.includes('n'))t=Math.max(0,Math.min(b-Math.min(minHeight,win.innerHeight),r.top+ev.clientY-y));
        if(edge.includes('s'))b=Math.min(win.innerHeight,Math.max(t+Math.min(minHeight,win.innerHeight),r.bottom+ev.clientY-y));
        Object.assign(panel.style,{left:l+'px',top:t+'px',width:(rr-l)+'px',height:(b-t)+'px'});onResize();
      };
      const end=()=>{grip.removeEventListener('pointermove',move);grip.removeEventListener('pointerup',end);grip.removeEventListener('pointercancel',end);if(moved)onEnd();};
      grip.addEventListener('pointermove',move,{signal:abort.signal});grip.addEventListener('pointerup',end,{signal:abort.signal});grip.addEventListener('pointercancel',end,{signal:abort.signal});
    };
  }
  return ()=>{abort.abort();panel.querySelectorAll('.uct-resize-edge').forEach(el=>el.remove());};
}
