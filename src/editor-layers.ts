/** Obsidian draws menus 15 levels above modals (--layer-menu 65, --layer-modal 50), so editors must stay below that gap. */
export const MAX_EDITOR_LAYER=14;

/** Layers for the open editors, front to back. Numbered from the open editors only, because a running counter climbs over the menus. */
export function editorLayers(count:number):number[] {
  const front=Math.min(count-1,MAX_EDITOR_LAYER);
  return Array.from({length:count},(_,depth)=>Math.max(0,front-depth));
}
