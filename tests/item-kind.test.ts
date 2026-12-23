import {mediaKind} from '../src/media-format.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {bundleText,itemKind,repairPortalPresentation} from '../src/item-kind.ts';
const base:any={id:'i',displayTitle:'title',folderId:null,origin:{},createdAt:1,modifiedAt:1};
test('legacy markdown storage type distinguishes PDF and actual Markdown',()=>{assert.equal(itemKind({...base,type:'markdown',origin:{filePath:'test.pdf'}}).label,'PDF');assert.equal(itemKind({...base,type:'markdown',origin:{filePath:'note.md'}}).label,'Markdown');assert.equal(itemKind({...base,type:'card'}).label,'카드');});
test('virtual portal containing a link portal is still a virtual portal',()=>{const transfer:any={nodes:[{canvasPortalRef:{role:'entry',id:'outer'}}],canvasPortalTransfer:{portals:{outer:{type:'select'},inner:{type:'link'}}}};assert.equal(itemKind({...base,uctPortal:{transfer,independent:true}}).label,'포탈');transfer.canvasPortalTransfer.portals.outer.type='link';assert.equal(itemKind({...base,uctPortal:{transfer,independent:true}}).label,'링크 포탈');});
test('display classification does not change stored data or call a bundle a mindmap',()=>{const item={...base,type:'group',origin:{filePath:'note.md'}};const before=JSON.stringify(item);assert.equal(itemKind(item).label,'묶음');assert.equal(JSON.stringify(item),before);});

test('mixed cut including portals stays a bundle and previews every selected card',()=>{const item:any={...base,type:'group',displayTitle:'링크',group:{nodes:[{id:'g',type:'group',label:'회의 묶음'},{id:'pdf',type:'file',file:'a.pdf'},{id:'p',canvasPortalRef:{role:'entry',id:'p'}}],edges:[]},uctPortal:{transfer:{nodes:[{id:'g',type:'group',label:'회의 묶음'},{id:'pdf',type:'file',file:'a.pdf'},{id:'p',canvasPortalRef:{role:'entry',id:'p'}}],canvasPortalTransfer:{portals:{p:{name:'링크',type:'select'}}}}},uctPreviewGroup:{nodes:[{id:'inner'}]}};const payload=JSON.stringify(item.uctPortal);repairPortalPresentation(item);assert.equal(itemKind(item).label,'묶음');assert.equal(item.displayTitle,'회의 묶음');assert.equal(item.uctPreviewGroup.nodes.length,3);assert.equal(JSON.stringify(item.uctPortal),payload);item.customDisplayTitle=true;item.displayTitle='내 이름';repairPortalPresentation(item);assert.equal(item.displayTitle,'내 이름');});

test('cut bundle uses scissors without changing graph or native group icon',()=>{const group={...base,type:'group',group:{nodes:[{id:'a'}],edges:[]}};assert.equal(itemKind(group).icon,'group');const cut={...group,cutFromCanvas:true};const before=JSON.stringify(cut);assert.equal(itemKind(cut).icon,'scissors');assert.equal(JSON.stringify(cut),before);});
test('text collected from a note is a card of its own, not the whole note',()=>{
 const base:any={id:'t',displayTitle:'t',folderId:null,createdAt:1,modifiedAt:1,origin:{filePath:'노트/a.md'}};
 assert.equal(itemKind({...base,type:'card',content:'모아 둔 문장'}).label,'카드');assert.equal(itemKind({...base,type:'markdown',content:'본문'}).label,'Markdown');
});
test('a search can reach text inside bundles and portals',()=>{
 const group={nodes:[{id:'a',type:'text',text:'렌터카 예약'},{id:'b',type:'file',file:'사진/바다.png'}]};
 assert.match(bundleText({...base,type:'group',group}),/렌터카[^]*바다\.png/);
 const transfer={nodes:[{id:'p',type:'text',text:'여행\n\n<small class="cp-persistent-id">P-01</small>',canvasPortalRef:{id:'x',role:'entry'}}],canvasPortalTransfer:{portals:{x:{graph:{nodes:[{id:'c',type:'text',text:'숨은 메모'}]}}}}};
 const text=bundleText({...base,type:'group',uctPortal:{transfer}});assert.match(text,/숨은 메모/);assert.doesNotMatch(text,/small/);
});
test('every format that plays is listed as what it is, and opens in the large view',()=>{
 for(const [ext,label,kind] of [['aac','오디오','audio'],['opus','오디오','audio'],['m4v','동영상','video'],['mkv','동영상','video']] as const){
  assert.equal(itemKind({...base,type:'markdown',origin:{filePath:'a.'+ext}}).label,label);assert.equal(mediaKind('a.'+ext),kind);
 }
});
