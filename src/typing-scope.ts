import {Scope,type App} from 'obsidian';

/**
 * Obsidian runs the Canvas keys (arrows move the card) before any page handler sees the key,
 * so they are set aside while a field on the Canvas is being typed in. App hotkeys stay.
 */
export function holdCanvasKeys(app:App):()=>void{
  const typing=new Scope(app.scope);
  app.keymap.pushScope(typing);
  return ()=>app.keymap.popScope(typing);
}
