import type {Plugin} from 'obsidian';

/** Runs `bind` for the main window, for windows already popped out and for each one opened later. */
export function onEveryWindow(plugin:Plugin,bind:(win:Window)=>void){
  const workspace=plugin.app.workspace as any;
  bind(window);for(const split of workspace.floatingSplit?.children??[])if(split.win)bind(split.win);
  plugin.registerEvent(workspace.on('window-open',(_:unknown,win:Window)=>bind(win)));
}
