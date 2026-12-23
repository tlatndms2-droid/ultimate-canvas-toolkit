import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';import {transformSync} from 'esbuild';
// Only the ancestors a selector may name matter here, so a target is the set of selectors it sits in.
const target=(...inside:string[])=>({tagName:'IMG',getAttribute:()=>'app://a.png',querySelector:()=>null,closest(selector:string):any{return selector.split(',').some(s=>inside.includes(s.trim()))?this:null;}});
function fixture(){
 const module={exports:{} as any},handlers=new Map<string,Function>(),opened:any[]=[];
 vm.runInNewContext(transformSync(readFileSync('src/media.ts','utf8'),{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,console,window:{},require:(id:string)=>id==='obsidian'?{TFile:class{},Scope:class{},Notice:class{},setIcon(){}}:{}});
 const media=new module.exports.MediaPreview({registerDomEvent:(_w:any,type:string,fn:Function)=>handlers.set(type,fn),canvasView:()=>null,app:{vault:{getAbstractFileByPath:()=>null},metadataCache:{},workspace:{}}});
 media.open=(...args:any[])=>opened.push(args);media.install();
 const fire=(type:string,t:any)=>{const e={target:t,detail:type==='mousedown'?2:1,prevented:false,preventDefault(){this.prevented=true;},stopImmediatePropagation(){}};handlers.get(type)!(e);return e.prevented;};
 return {fire,opened};
}
test('a picture inside a link can be clicked, other pictures still wait for a double-click',()=>{
 const f=fixture();assert.equal(f.fire('click',target('img','a','.markdown-preview-view')),false);assert.equal(f.fire('click',target('img','.markdown-preview-view')),true);
});
test('double-clicking a label on a picture card leaves the event to the label editor',()=>{
 const f=fixture();assert.equal(f.fire('mousedown',target('img','.canvas-node','.cp-canvas-metadata')),false);assert.equal(f.fire('dblclick',target('img','.canvas-node','.cp-canvas-metadata')),false);assert.equal(f.opened.length,0);
 assert.equal(f.fire('dblclick',target('img','.canvas-node')),true);assert.equal(f.opened.length,1);
});
