import {test} from 'node:test';import assert from 'node:assert/strict';
import {fitBounds} from '../src/resize.ts';

test('saved editor bounds inside the window are used as they are',()=>{
  assert.deepEqual(fitBounds({x:100,y:50,width:800,height:600},1920,1032,360,320),{x:100,y:50,width:800,height:600});
});

test('bounds past the right or bottom edge are pulled back in without resizing',()=>{
  assert.deepEqual(fitBounds({x:2120,y:900,width:800,height:600},1920,1032,360,320),{x:1120,y:432,width:800,height:600});
});

test('bounds with a negative position are pulled to the top-left edge',()=>{
  assert.deepEqual(fitBounds({x:-300,y:-100,width:800,height:600},1920,1032,360,320),{x:0,y:0,width:800,height:600});
});

test('bounds larger than the window shrink to the window',()=>{
  assert.deepEqual(fitBounds({x:50,y:50,width:2220,height:1332},1920,1032,360,320),{x:0,y:0,width:1920,height:1032});
});
