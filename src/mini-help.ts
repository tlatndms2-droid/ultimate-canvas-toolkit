const GUIDE:[string,[string,string][]][]=[
  ['캔버스와 주고받기',[
    ['드래그','캔버스로 옮깁니다. Mini에서는 빠집니다.'],
    ['Shift + 드래그','캔버스에 복사합니다. Mini에도 남습니다.'],
    ['Esc','끌던 것을 취소합니다.'],
    ['모으기 · 잘라내기','캔버스에서 카드를 고르면 나오는 도구 막대에서 누릅니다.'],
  ]],
  ['자료',[
    ['클릭','상세 정보를 봅니다. Ctrl이나 Shift를 누르고 클릭하면 여러 개를 고릅니다.'],
    ['그림 더블클릭','크게 봅니다.'],
    ['이름 더블클릭','그 자리에서 이름을 바꿉니다.'],
    ['다른 자료 옆으로 드래그','순서를 바꿉니다.'],
    ['우클릭','라벨과 캡션을 달거나 삭제합니다.'],
    ['T 표시','캡션이 있다는 뜻입니다. 마우스를 올리면 내용이 보입니다.'],
  ]],
  ['폴더',[
    ['＋ 또는 빈 곳 우클릭','새 폴더를 만듭니다.'],
    ['클릭','폴더를 봅니다. 보고 있는 폴더를 다시 누르면 하위 폴더가 여닫힙니다.'],
    ['이름 더블클릭','이름을 바꿉니다.'],
    ['우클릭','하위 폴더 만들기, 아이콘 · 색상 바꾸기, 삭제를 합니다.'],
    ['자료를 폴더로 드래그','폴더에 넣습니다. 접힌 폴더 위에서 잠깐 멈추면 펼쳐집니다.'],
  ]],
  ['보기',[
    ['묶어 보기','하위 폴더의 자료를 폴더별, 종류별, 폴더 타일로 나눠 봅니다.'],
    ['핀','오른쪽 화면을 고정합니다. 다른 폴더를 여닫으며 자료를 넣을 때 씁니다.'],
    ['백업','보관함 맨 아래에 있습니다. UCT를 제거하기 전에 꼭 저장해 두세요.'],
  ]],
];
export function drawMiniHelp(parent:HTMLElement){
  const help=parent.createDiv({cls:'uct-help',attr:{role:'region','aria-label':'Mini Palette 사용법',tabindex:'0'}});
  help.createEl('h2',{text:'사용법'});
  for(const [title,rows]of GUIDE){
    help.createEl('h3',{text:title});const list=help.createEl('dl');
    for(const [action,result]of rows){list.createEl('dt',{text:action});list.createEl('dd',{text:result});}
  }
}
