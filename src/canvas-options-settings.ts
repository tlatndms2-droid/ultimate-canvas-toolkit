import {Setting,type App} from 'obsidian';
import type {CanvasOptionStore} from './canvas-options';
import {SNAP_MAX,SNAP_MIN,clampSnap} from './canvas-options-model';

export function renderCanvasOptions(host:HTMLElement,options:CanvasOptionStore,app:App,pluginId:string){
  new Setting(host).setName('글자 크기 드래그 스냅').setDesc(`카드의 % 배지를 끌 때 한 단계마다 바뀌는 크기입니다(${SNAP_MIN}~${SNAP_MAX}%).`).addText(text=>{
    const input=text.setValue(String(options.values.snap)).inputEl;input.type='number';input.min=String(SNAP_MIN);input.max=String(SNAP_MAX);
    input.setAttribute('aria-label','글자 크기 드래그 스냅');
    input.addEventListener('change',()=>{const snap=clampSnap(input.value);input.value=String(snap);void options.set({snap});});
  });
  new Setting(host).setName('auto resize 기본값').setDesc('새 카드를 만들 때 높이 자동 맞춤을 켭니다. 이미 있는 카드는 바뀌지 않습니다.').addToggle(toggle=>toggle.setValue(options.values.newCardAutoResize).onChange(newCardAutoResize=>void options.set({newCardAutoResize})));
  new Setting(host).setName('auto resize 단축키').setDesc(`선택한 카드의 auto resize를 켜고 끕니다. 지금 키: ${hotkeyText(app,pluginId+':card-auto-resize')}`).addButton(button=>button.setButtonText('단축키 바꾸기').onClick(()=>{const setting=(app as any).setting;setting.openTabById('hotkeys')?.setQuery?.('auto resize 켜기/끄기');}));
  new Setting(host).setName('텍스트 도구').setDesc('캔버스 아래 T 버튼(단축키 T)을 누르고 드래그하면 배경과 테두리가 없는 글이 됩니다. 꺼도 이미 만든 글은 그대로 보입니다.').addToggle(toggle=>toggle.setValue(options.values.textTool).onChange(textTool=>void options.set({textTool})));
}

function hotkeyText(app:App,command:string){
  const manager=(app as any).hotkeyManager,keys:{modifiers:string[];key:string}[]=manager?.getHotkeys?.(command)??manager?.getDefaultHotkeys?.(command)??[];
  return keys.map(({modifiers,key})=>[...modifiers.map(m=>m==='Mod'?'Ctrl':m),key.toUpperCase()].join('+')).join(', ')||'없음';
}
