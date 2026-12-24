import {Setting} from 'obsidian';
import type {CanvasOptionStore} from './canvas-options';
import {SNAP_MAX,SNAP_MIN,clampSnap} from './canvas-options-model';

export function renderCanvasOptions(host:HTMLElement,options:CanvasOptionStore){
  new Setting(host).setName('글자 크기 드래그 스냅').setDesc(`카드의 % 배지를 끌 때 한 단계마다 바뀌는 크기입니다(${SNAP_MIN}~${SNAP_MAX}%).`).addText(text=>{
    const input=text.setValue(String(options.values.snap)).inputEl;input.type='number';input.min=String(SNAP_MIN);input.max=String(SNAP_MAX);
    input.setAttribute('aria-label','글자 크기 드래그 스냅');
    input.addEventListener('change',()=>{const snap=clampSnap(input.value);input.value=String(snap);void options.set({snap});});
  });
}
