import test from 'node:test';
import assert from 'node:assert/strict';
import {anchorRect,draggedPercent,draggedSize,drawnWidth,isTextData,largestPercent,newStyle,percentFromHeight,percentOf,readStyle,scaledPercent,sizeOf} from '../src/text-model.ts';

test('the dragged height becomes the size of one line',()=>{
  assert.equal(percentFromHeight(16*1.35,16),100);assert.equal(percentFromHeight(43.2,16),200);
  assert.equal(percentFromHeight(1,16),50);assert.equal(percentFromHeight(5000,16),1000);
});
test('a click or a short drag gives the usual size, judged by what the screen shows',()=>{
  assert.equal(draggedPercent(8,1,16,150),150);assert.equal(draggedPercent(100,.05,16,150),150);
  assert.equal(draggedPercent(43.2,1,16,150),200);assert.equal(draggedPercent(4.32,10,16,150),50);
});
test('every % survives being saved as a text size',()=>{
  for(const base of [12,15,16,17.5,30])for(let percent=50;percent<=1000;percent++)assert.equal(percentOf(sizeOf(percent,base),base),percent);
});
test('a side changes one direction and a corner both, down to a smallest box',()=>{
  const start={x:0,y:0,width:200,height:100};
  assert.deepEqual(draggedSize(start,50,70,'right'),{width:250,height:100});assert.deepEqual(draggedSize(start,50,70,'left'),{width:150,height:100});
  assert.deepEqual(draggedSize(start,50,70,'top'),{width:200,height:30});assert.deepEqual(draggedSize(start,50,70,'bottomleft'),{width:150,height:170});
  assert.deepEqual(draggedSize(start,-900,-900,'bottomright'),{width:20,height:12});
});
test('the text takes the largest % that fits the box',()=>{
  for(const limit of [50,51,437,999,1000])assert.equal(largestPercent(percent=>percent<=limit),limit);
  assert.equal(largestPercent(()=>true),1000);assert.equal(largestPercent(()=>false),null);
});
test('a text that cannot be measured follows the tighter side of the box',()=>{
  const start={x:0,y:0,width:200,height:100};
  assert.equal(scaledPercent(100,start,{width:400,height:150}),150);assert.equal(scaledPercent(100,start,{width:400,height:5}),50);
});
test('the opposite corner stays put',()=>{
  const start={x:10,y:20,width:100,height:50},size={width:200,height:100};
  assert.deepEqual(anchorRect(start,size,'bottomright'),{x:10,y:20,...size});
  assert.deepEqual(anchorRect(start,size,'topleft'),{x:-90,y:-30,...size});
  assert.deepEqual(anchorRect(start,size,'topright'),{x:10,y:-30,...size});
});
test('text of the original plugin is recognised and keeps its size and font',()=>{
  const saved={size:28.65,fontFamily:'NanumMyeongjo',padding:8,autoFit:true};
  assert.equal(isTextData({type:'text',cdtText:saved}),true);assert.equal(isTextData({type:'text'}),false);assert.equal(isTextData({type:'file',cdtText:saved}),false);
  assert.deepEqual(readStyle(saved),saved);assert.equal(readStyle({}).size,24);assert.equal(readStyle({size:'x'}).size,24);
});
test('new text has the fields the original plugin reads, and is not refitted by it',()=>{
  assert.deepEqual(newStyle(24,'바탕'),{size:24,fontFamily:'바탕',padding:0,autoFit:false,hug:true});
});
test('a drawn box keeps its width; a click or a box narrower than a letter follows the text',()=>{
  assert.equal(drawnWidth(378.4,1,68),378);assert.equal(drawnWidth(892,.4233,160),892);
  assert.equal(drawnWidth(0,1,16),null);assert.equal(drawnWidth(100,.05,16),null);assert.equal(drawnWidth(40,1,68),null);
  assert.deepEqual(newStyle(24,'',true),{size:24,fontFamily:'',padding:0,autoFit:false,hug:true,wrap:true,words:true});
});
