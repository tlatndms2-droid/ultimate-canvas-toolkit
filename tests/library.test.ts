import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyLibrary,mergeUnclassified,newFolderName,deleteFolder,removeSource,migratePalette,validateLibrary,renameSource,folderCounts} from '../src/library.ts';
const item=(id:string,folderId:string|null,file?:string)=>({id,displayTitle:id,folderId,origin:file?{filePath:file}:{},createdAt:1,modifiedAt:1});
test('deleting a folder sends its items to Inbox and lifts its subfolders one level',()=>{const d=emptyLibrary();d.folders.push({id:'a',name:'a',parentId:null},{id:'b',name:'b',parentId:'a'},{id:'c',name:'c',parentId:'b'});d.items.x=item('x','a');d.items.y=item('y','b');deleteFolder(d,'a');assert.equal(d.items.x.folderId,null);assert.equal(d.items.y.folderId,'b');assert.equal(d.folders.find(f=>f.id==='b')?.parentId,null);assert.equal(d.folders.find(f=>f.id==='c')?.parentId,'b');validateLibrary(d);});
test('ordinary source removal does not delete independent portal snapshots',()=>{const d=emptyLibrary();d.items.a=item('a',null,'img.png');d.items.b={...item('b',null,'img.png'),uctPortal:{independent:true,nodes:[]}};removeSource(d,'img.png');assert.equal(d.items.a,undefined);assert.ok(d.items.b);});
test('removing a Canvas source is not removal of collected text cards',()=>{const d=emptyLibrary();d.items.a={...item('a',null),origin:{canvasPath:'a.canvas'}};removeSource(d,'a.canvas');assert.ok(d.items.a);});
test('rename and partial group deletion preserve unrelated nodes',()=>{const d=emptyLibrary();d.items.a={...item('a',null),group:{nodes:[{id:'n',file:'old/x.png'},{id:'m',text:'keep'}],edges:[{fromNode:'n',toNode:'m'}]}};renameSource(d,'old','new');assert.equal(d.items.a.group.nodes[0].file,'new/x.png');removeSource(d,'new',true);assert.deepEqual(d.items.a.group.nodes,[{id:'m',text:'keep'}]);assert.deepEqual(d.items.a.group.edges,[]);});
test('migration preserves Collect and nested folder membership without modifying input',()=>{const d=emptyLibrary();const old={items:{a:item('a',null),b:item('b',null),c:item('c',null)},pendingItemIds:['a'],workspaces:{w:{name:'Work',kind:'general',looseItemIds:['b'],rootCollectionIds:['f']}},collections:{f:{name:'Nested',itemIds:['c'],childCollectionIds:[]}}};const before=JSON.stringify(old);migratePalette(d,old);assert.equal(JSON.stringify(old),before);assert.equal(d.items.a.folderId,null);assert.equal(d.folders.find(f=>f.id===d.items.c.folderId)?.name,'Nested');const total=Object.keys(d.items).length;migratePalette(d,old);assert.equal(Object.keys(d.items).length,total);});
test('corrupt and cyclic folder structures are rejected',()=>{const d=emptyLibrary();d.folders.push({id:'a',name:'a',parentId:'b'},{id:'b',name:'b',parentId:'a'});assert.throws(()=>validateLibrary(d),/순환/);});

test('virtual portal media follow source renames and removal',()=>{const d=emptyLibrary();d.items.p={...item('p',null),uctPortal:{independent:false,transfer:{nodes:[],edges:[],canvasPortalTransfer:{portals:{p:{graph:{nodes:[{id:'img',file:'a.png'},{id:'txt',text:'stay'}],edges:[{fromNode:'img',toNode:'txt'}]}}}}}}};renameSource(d,'a.png','b.png');const graph=d.items.p.uctPortal.transfer.canvasPortalTransfer.portals.p.graph;assert.equal(graph.nodes[0].file,'b.png');removeSource(d,'b.png');assert.deepEqual(graph.nodes,[{id:'txt',text:'stay'}]);assert.deepEqual(graph.edges,[]);});

test('legacy item-owned nested folders are not flattened',()=>{const d=emptyLibrary();migratePalette(d,{items:{child:{...item('child',null),childItemIds:['grandchild']},grandchild:item('grandchild',null),parent:{...item('parent',null),childItemIds:['child'],childCollectionIds:['c']}},pendingItemIds:['parent'],collections:{c:{name:'Owned collection',itemIds:[]}}});const childFolder=d.folders.find(f=>f.id===d.items.child.folderId)!;assert.equal(childFolder.name,'parent');const grandFolder=d.folders.find(f=>f.id===d.items.grandchild.folderId)!;assert.equal(grandFolder.name,'child');assert.equal(grandFolder.parentId,childFolder.id);assert.equal(d.folders.find(f=>f.name==='Owned collection')?.parentId,childFolder.id);validateLibrary(d);});

test('folder badges include every descendant once but never Collect',()=>{const d=emptyLibrary();d.folders.push({id:'a',name:'a',parentId:null},{id:'b',name:'b',parentId:'a'},{id:'c',name:'c',parentId:'b'});d.items.x=item('x','a');d.items.y=item('y','b');d.items.z=item('z','c');d.items.collect=item('collect',null);const counts=folderCounts(d);assert.equal(counts.get('a'),3);assert.equal(counts.get('b'),2);assert.equal(counts.get('c'),1);deleteFolder(d,'a');assert.equal(folderCounts(d).get('b'),2);});

test('mixed independent portal keeps copied assets but follows ordinary sibling files',()=>{const d=emptyLibrary();d.items.p={...item('p',null),group:{nodes:[{id:'s',file:'original.png'},{id:'p',text:'portal'}],edges:[]},uctPortal:{independent:true,transfer:{nodes:[{id:'s',file:'original.png'},{id:'p',text:'portal'}],edges:[],canvasPortalTransfer:{portals:{p:{graph:{nodes:[{id:'asset',file:'copied.png'}],edges:[]}}}}}}};renameSource(d,'original.png','renamed.png');assert.equal(d.items.p.group.nodes[0].file,'renamed.png');removeSource(d,'renamed.png');assert.equal(d.items.p.group.nodes.length,1);assert.equal(d.items.p.uctPortal.transfer.canvasPortalTransfer.portals.p.graph.nodes[0].file,'copied.png');});
test('folder subtree lists nested folders so a folder view can show its subfolders\' items',async()=>{
 const {folderSubtree}=await import('../src/library.ts');const data=emptyLibrary();
 data.folders.push({id:'a',name:'A',parentId:null},{id:'b',name:'B',parentId:'a'},{id:'c',name:'C',parentId:'b'},{id:'d',name:'D',parentId:null});
 assert.deepEqual([...folderSubtree(data,'a')].sort(),['a','b','c']);assert.deepEqual([...folderSubtree(data,'d')],['d']);
});
test('moving a folder nests it, moves it to the top, and refuses moves into itself or its children',async()=>{
 const {moveFolder}=await import('../src/library.ts');const data=emptyLibrary();
 data.folders.push({id:'a',name:'A',parentId:null},{id:'b',name:'B',parentId:'a'},{id:'d',name:'D',parentId:null});
 assert.equal(moveFolder(data,'d','b'),true);assert.equal(data.folders.find(f=>f.id==='d')!.parentId,'b');
 assert.equal(moveFolder(data,'a','d'),false);assert.equal(moveFolder(data,'a','a'),false);assert.equal(moveFolder(data,'a','missing'),false);
 assert.equal(moveFolder(data,'d',null),true);assert.equal(data.folders.find(f=>f.id==='d')!.parentId,null);
 validateLibrary(data);
});
test('a folder can be placed before or after another folder, joining that folder\'s level',async()=>{
 const {placeFolder}=await import('../src/library.ts');const data=emptyLibrary();
 data.folders.push({id:'a',name:'A',parentId:null},{id:'b',name:'B',parentId:'a'},{id:'c',name:'C',parentId:null},{id:'d',name:'D',parentId:null});
 assert.equal(placeFolder(data,'d','a','before'),true);
 assert.deepEqual(data.folders.filter(f=>f.parentId===null).map(f=>f.id),['d','a','c']);
 assert.equal(placeFolder(data,'c','b','after'),true,'beside a subfolder means inside its parent');
 assert.equal(data.folders.find(f=>f.id==='c')!.parentId,'a');assert.deepEqual(data.folders.filter(f=>f.parentId==='a').map(f=>f.id),['b','c']);
 assert.equal(placeFolder(data,'a','b','before'),false,'a folder cannot go beside its own subfolder');assert.equal(placeFolder(data,'a','a','after'),false);
});
test('items dragged by hand keep that order, and new items stay on top',async()=>{
 const {reorderItems,compareManualOrder}=await import('../src/library.ts');const data=emptyLibrary();
 for(const [id,createdAt] of [['x',1],['y',2],['z',3]] as const)data.items[id]={id,displayTitle:id,folderId:null,origin:{},createdAt,modifiedAt:createdAt};
 assert.equal(reorderItems(data,['x','y','z'],['z'],'x','before'),true);
 const sorted=()=>Object.values(data.items).sort(compareManualOrder).map(i=>i.id);
 assert.deepEqual(sorted(),['z','x','y']);
 assert.equal(reorderItems(data,['z','x','y'],['z','x'],'y','after'),true,'several items move together');assert.deepEqual(sorted(),['y','z','x']);
 assert.equal(reorderItems(data,['y','z','x'],['y'],'y','after'),false,'dropping on itself changes nothing');
 data.items.n={id:'n',displayTitle:'n',folderId:null,origin:{},createdAt:9,modifiedAt:9};assert.deepEqual(sorted(),['n','y','z','x']);
});
test('deleting a folder can be taken back, except for contents moved elsewhere since',()=>{
  const d=emptyLibrary();d.folders.push({id:'a',name:'a',parentId:null},{id:'b',name:'b',parentId:'a'},{id:'c',name:'c',parentId:null});
  d.items.x=item('x','a');d.items.y=item('y','a');const before=structuredClone(d);
  const {items,folders,undo}=deleteFolder(d,'a');assert.deepEqual([items,folders],[2,1]);assert.equal(d.items.x.folderId,null);undo();assert.deepEqual(d,before);
  const again=deleteFolder(d,'a');d.items.y.folderId='c';again.undo();assert.equal(d.items.x.folderId,'a');assert.equal(d.items.y.folderId,'c');
});
test('old 미분류 items move to Inbox and its folders to the top, without losing anything',()=>{
  const old:any={version:1,migrated:true,ui:{},folders:[{id:'unclassified',name:'미분류',parentId:null},{id:'a',name:'A',parentId:null},{id:'b',name:'B',parentId:'unclassified'},{id:'c',name:'C',parentId:'b'}],
    items:{i:item('i',null),u:item('u','unclassified'),v:item('v','unclassified'),a:item('a','a'),b:item('b','b'),c:item('c','c')}};
  const ids=Object.keys(old.items);mergeUnclassified(old);validateLibrary(old);assert.deepEqual(Object.keys(old.items),ids);
  assert.deepEqual(ids.map(id=>old.items[id].folderId),[null,null,null,'a','b','c']);
  assert.deepEqual(old.folders.map((f:any)=>[f.id,f.parentId]),[['a',null],['b',null],['c','b']]);
  const once=structuredClone(old);mergeUnclassified(old);assert.deepEqual(old,once,'running again changes nothing');
});
test('a 미분류 folder the user renamed stays an ordinary folder, and an item left behind by a missing one is rescued',()=>{
  const renamed:any={...emptyLibrary(),folders:[{id:'unclassified',name:'나중에 볼 것',parentId:null}],items:{u:item('u','unclassified')}},before=structuredClone(renamed);
  mergeUnclassified(renamed);assert.deepEqual(renamed,before);
  const orphan:any={...emptyLibrary(),items:{u:item('u','unclassified')}};mergeUnclassified(orphan);validateLibrary(orphan);assert.equal(orphan.items.u.folderId,null);
  for(const broken of [null,{},{folders:[],items:null}])assert.doesNotThrow(()=>mergeUnclassified(broken));
});
test('deleting a nested folder lifts its subfolders to the parent, and undo survives a deleted parent',()=>{
  const d=emptyLibrary();d.folders.push({id:'p',name:'p',parentId:null},{id:'a',name:'a',parentId:'p'},{id:'b',name:'b',parentId:'a'});d.items.x=item('x','a');d.items.y=item('y','b');
  const {undo}=deleteFolder(d,'a');assert.equal(d.folders.find(f=>f.id==='b')!.parentId,'p');assert.equal(d.items.y.folderId,'b');validateLibrary(d);
  deleteFolder(d,'p');undo();validateLibrary(d);assert.equal(d.folders.find(f=>f.id==='a')!.parentId,null);assert.equal(d.items.x.folderId,'a');
});
test('new folders get a free name within their own level only',()=>{
  const d=emptyLibrary();assert.equal(newFolderName(d,null),'새 폴더');
  d.folders.push({id:'1',name:'새 폴더',parentId:null},{id:'2',name:'새 폴더 2',parentId:null});assert.equal(newFolderName(d,null),'새 폴더 3');assert.equal(newFolderName(d,'1'),'새 폴더');
});
test('migrating the old palette puts folderless storage items in Inbox and still nests the ones another item owns',()=>{
  const d=emptyLibrary();migratePalette(d,{items:{s:{...item('s',null),childItemIds:['kid','new']},kid:item('kid',null),new:item('new',null),left:item('left',null)},pendingItemIds:['new'],uiState:{miniPalette:{storageItemIds:['s','kid']}}});
  assert.equal(d.items.s.folderId,null);assert.equal(d.items.left.folderId,null);assert.equal(d.items.new.folderId,null,'a freshly collected item stays in Inbox');
  const folder=d.folders.find(f=>f.id===d.items.kid.folderId)!;assert.equal(folder.name,'s');assert.equal(folder.parentId,null);
});
test('a chosen folder look is kept, and unusable values fall back to the default',async()=>{
  const {folderLook}=await import('../src/library.ts');
  assert.deepEqual(folderLook({id:'a',icon:'brain',color:'#1c7ed6'}),{icon:'brain',color:'#1c7ed6'});assert.deepEqual(folderLook({id:'a',color:'#8B5CF6'}),{color:'#8B5CF6'});
  for(const bad of [undefined,{},{icon:3,color:'red'},{icon:'<svg>',color:'#12'}])assert.deepEqual(folderLook(bad),{});
  const old=emptyLibrary();old.folders.push({id:'a',name:'A',parentId:null});validateLibrary(old);old.folders[0].icon='star';validateLibrary(old);
});
test('undoing a folder deletion brings its icon and color back',()=>{
  const d=emptyLibrary();d.folders.push({id:'a',name:'a',parentId:null,icon:'brain',color:'#1c7ed6'});const before=structuredClone(d);deleteFolder(d,'a').undo();assert.deepEqual(d,before);
});
