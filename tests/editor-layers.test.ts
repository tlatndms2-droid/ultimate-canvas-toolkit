import {test} from 'node:test';import assert from 'node:assert/strict';
import {editorLayers,MAX_EDITOR_LAYER} from '../src/editor-layers.ts';

test('a single editor stays on the lowest layer however often it is activated',()=>{
  assert.deepEqual(editorLayers(1),[0]);
});

test('several editors keep their front to back order',()=>{
  assert.deepEqual(editorLayers(3),[2,1,0]);
});

test('many open editors never reach the context menu layer',()=>{
  const layers=editorLayers(30);
  assert.equal(layers.length,30);
  assert.equal(layers[0],MAX_EDITOR_LAYER);
  assert.ok(layers[0]>layers[1]);
  assert.ok(layers.every(layer=>layer>=0&&50+layer<65));
});
