import test from 'node:test';import assert from 'node:assert/strict';import {makeBackup,parseBackup} from '../vendor/mindmap/src/settings-backup.ts';
const old={mode:'create',width:null,height:null,gap:100,resizeStep:20,swapTolerance:40,panDuration:250,panStep:60,zoomStepPercent:7,followCaret:true,editMinZoom:100,arrangeDepth:1,arrangeRange:3,autoFocusOnEdit:true};
test('the X delete key stays on for existing settings and its off state survives a settings backup',()=>{
 assert.equal((parseBackup(JSON.stringify({format:'canvas-mindmap-settings',version:1,settings:{...old}})) as any).deleteKey,true);
 assert.equal((parseBackup(makeBackup({...old,deleteKey:false})) as any).deleteKey,false);
});
