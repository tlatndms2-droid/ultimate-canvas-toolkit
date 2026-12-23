import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {emptyLibrary,missingSource,removeSource,renameSource} from '../src/library.ts';
const item=(id:string,extra:any={})=>({id,displayTitle:id,folderId:null,origin:{},createdAt:1,modifiedAt:1,...extra});
test('an item whose file vanished while Obsidian was closed is reported, kept, and can be linked again',()=>{
 const d=emptyLibrary();d.items.a=item('a',{type:'image',label:'라벨',caption:'설명',origin:{filePath:'그림/old.png'}});
 const exists=(p:string)=>p==='그림/new.png';
 assert.equal(missingSource(d.items.a,exists),'그림/old.png');
 renameSource(d,'그림/old.png','그림/new.png');
 assert.equal(missingSource(d.items.a,exists),null);assert.equal(d.items.a.label,'라벨');assert.equal(d.items.a.caption,'설명');
});
test('startup never removes Mini items for missing files',()=>{assert.doesNotMatch(readFileSync('src/main.ts','utf8'),/reconcileSources/);});
