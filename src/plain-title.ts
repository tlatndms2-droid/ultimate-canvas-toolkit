/** The first written line of a card as a list title, without the Markdown signs that only make sense when rendered. */
export function plainTitle(text:string):string {
  const line=text.split(/\r?\n/).find(x=>x.trim()&&!/^\s*(?:-{3,}|\*{3,}|_{3,}|`{3,}.*|~{3,}.*)\s*$/.test(x))??'';
  return line.trim()
    .replace(/^(?:>\s*)+(?:\[![^\]]*\][+-]?\s*)?/,'').replace(/^#{1,6}\s+/,'').replace(/^[-*+]\s+(?:\[[ xX]\]\s+)?/,'')
    .replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,(_,target,alias)=>alias??target)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g,'$1')
    .replace(/(\*\*|__|~~|==)(?=\S)(.+?)(?<=\S)\1/g,'$2').replace(/(?<![\w*])([*_])(?=\S)([^*_]+?)(?<=\S)\1(?![\w*])/g,'$2').replace(/`([^`]+)`/g,'$1')
    .trim();
}
