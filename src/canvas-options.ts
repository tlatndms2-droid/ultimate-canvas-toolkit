import type {Plugin} from 'obsidian';
import {DEFAULT_OPTIONS,readOptions,type CanvasOptions} from './canvas-options-model';

interface Host extends Plugin{rootDir:string;readJSON(relative:string):Promise<any>;writeJSON(relative:string,value:any):Promise<void>}

/** Canvas options with their own small file, so changing one never rewrites a larger one. */
export class CanvasOptionStore{
  values:CanvasOptions={...DEFAULT_OPTIONS};
  private listeners=new Set<()=>void>();
  constructor(private host:Host){}
  private get file(){return this.host.rootDir+'/canvas-options.json';}
  async load(){
    const saved=await this.host.readJSON(this.file);
    // First start: go on with the font last used in Canvas Text Tool. Its own file is left as it is.
    const original=saved?null:await this.host.readJSON(this.host.app.vault.configDir+'/plugins/canvas-text-tool/data.json').catch(()=>null);
    this.values=readOptions(saved??{textFont:original?.textStyle?.fontFamily});
  }
  async set(change:Partial<CanvasOptions>){
    this.values=readOptions({...this.values,...change});
    for(const listener of this.listeners)listener();
    await this.host.writeJSON(this.file,this.values);
  }
  onChange(listener:()=>void){this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};}
}
