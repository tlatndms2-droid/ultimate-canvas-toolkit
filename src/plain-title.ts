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

/** Titles stored by older versions kept the Markdown signs. The stored text stays as it is; names the user typed and group labels are shown unchanged. */
export function itemTitle(item:Record<string,any>):string {
  const title=item.displayTitle as string;
  if(item.customDisplayTitle||item.type!=='card'&&item.type!=='group'||item.group?.nodes?.some((n:any)=>n.type==='group'&&n.label===title))return title;
  return plainTitle(title)||title;
}
