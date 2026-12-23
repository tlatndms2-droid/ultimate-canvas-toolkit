import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';import {transformSync} from 'esbuild';
function load(path:string){const module={exports:{} as any};vm.runInNewContext(transformSync(readFileSync(path,'utf8'),{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,console,Date,structuredClone,window:globalThis,document:{},HTMLElement:class{},require:(id:string)=>id==='obsidian'?{Plugin:class{},PluginSettingTab:class{},Notice:class{},normalizePath:(p:string)=>p}:{}});return module.exports;}
const {CanvasPaletteStore,PaletteStore}=load('vendor/palette/src/core/store.ts');const Store=CanvasPaletteStore??PaletteStore,Uct=load('src/main.ts').default;
test('a cleared label stays cleared even though the card still carries its old copy',()=>{
 const store=Object.create(Store.prototype);store.data={canvasNodeMetadata:{}};
 const card={id:'n',uctMetadata:{tags:[],label:'옛 라벨',labelColor:'#7c3aed',caption:'',modifiedAt:1}};
 const view={file:{path:'a.canvas'},canvas:{nodes:new Map([['n',{getData:()=>card}]])}},root=Object.create(Uct.prototype);
 Object.assign(root,{modules:{palette:{store}},canvasRuntime:{current:()=>view,key:()=>'a.canvas',session:()=>({v:view,root:{},current:null})}});
 assert.equal(root.metadata('a.canvas','n',view).label,'옛 라벨');
 store.setMetadataRecord('a.canvas','n',{...root.metadata('a.canvas','n',view),label:''},Date.now());
 assert.equal(root.metadata('a.canvas','n',view).label,'');
});
test('a card that never had metadata gets no empty record',()=>{
 const store=Object.create(Store.prototype);store.data={canvasNodeMetadata:{}};
 store.setMetadataRecord('a.canvas','n',{tags:[],label:'',labelColor:'',caption:''},Date.now());assert.equal(Object.keys(store.data.canvasNodeMetadata).length,0);
});
