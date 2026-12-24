import {Setting} from 'obsidian';
import type {CanvasOptionStore} from './canvas-options';
import {SNAP_MAX,SNAP_MIN,clampSnap} from './canvas-options-model';

export function renderCanvasOptions(host:HTMLElement,options:CanvasOptionStore){
  new Setting(host).setName('글자 크기 드래그 스냅').setDesc(`카드의 % 배지를 끌 때 한 단계마다 바뀌는 크기입니다(${SNAP_MIN}~${SNAP_MAX}%).`).addText(text=>{
    const input=text.setValue(String(options.values.snap)).inputEl;input.type='number';input.min=String(SNAP_MIN);input.max=String(SNAP_MAX);
    input.setAttribute('aria-label','글자 크기 드래그 스냅');
    input.addEventListener('change',()=>{const snap=clampSnap(input.value);input.value=String(snap);void options.set({snap});});
  });
  new Setting(host).setName('텍스트 도구').setDesc('캔버스 아래 T 버튼(단축키 T)을 누르고 드래그하면 배경과 테두리가 없는 글이 됩니다. 꺼도 이미 만든 글은 그대로 보입니다.').addToggle(toggle=>toggle.setValue(options.values.textTool).onChange(textTool=>void options.set({textTool})));
}
