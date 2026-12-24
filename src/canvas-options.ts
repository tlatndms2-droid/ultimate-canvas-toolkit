import type {Plugin} from 'obsidian';
import {DEFAULT_OPTIONS,readOptions,type CanvasOptions} from './canvas-options-model';

interface Host extends Plugin{rootDir:string;readJSON(relative:string):Promise<any>;writeJSON(relative:string,value:any):Promise<void>}

/** Canvas options with their own small file, so changing one never rewrites a larger one. */
export class CanvasOptionStore{
  values:CanvasOptions={...DEFAULT_OPTIONS};
  private listeners=new Set<()=>void>();
  constructor(private host:Host){}
  private get file(){return this.host.rootDir+'/canvas-options.json';}
  async load(){this.values=readOptions(await this.host.readJSON(this.file));}
  async set(change:Partial<CanvasOptions>){
    this.values=readOptions({...this.values,...change});
    for(const listener of this.listeners)listener();
    await this.host.writeJSON(this.file,this.values);
  }
  onChange(listener:()=>void){this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};}
}
