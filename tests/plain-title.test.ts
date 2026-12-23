import test from 'node:test';import assert from 'node:assert/strict';import {itemTitle,plainTitle} from '../src/plain-title.ts';
test('list titles drop Markdown signs and keep the words',()=>{
 for(const [text,title] of [['## 제주 3일 여행\n본문','제주 3일 여행'],['**1일차** 동쪽','1일차 동쪽'],['\n- [ ] 짐 *챙기기*','짐 챙기기'],['[[노트/숙소|숙소 정리]] 보기','숙소 정리 보기'],['[지도](https://example.com)','지도'],['> [!note] 참고','참고'],['---\n`code` 값','code 값']])assert.equal(plainTitle(text),title);
});
test('ordinary text with similar signs is left alone',()=>{for(const text of ['snake_case_name','3 * 4 * 5','#태그 메모','a_b와 c_d','2024. 일정'])assert.equal(plainTitle(text),text);assert.equal(plainTitle(''),'');});
test('titles stored with Markdown signs are shown plain, but typed names, group labels and file names are not changed',()=>{
 assert.equal(itemTitle({type:'card',displayTitle:'# 첫째'}),'첫째');
 assert.equal(itemTitle({type:'group',displayTitle:'**묶음** 첫 카드',group:{nodes:[{type:'text',text:'**묶음** 첫 카드'}]}}),'묶음 첫 카드');
 assert.equal(itemTitle({type:'card',displayTitle:'# 내가 지은 이름',customDisplayTitle:true}),'# 내가 지은 이름');
 assert.equal(itemTitle({type:'group',displayTitle:'# 1',group:{nodes:[{type:'group',label:'# 1'}]}}),'# 1');
 assert.equal(itemTitle({type:'image',displayTitle:'*표지*'}),'*표지*');assert.equal(itemTitle({type:'card',displayTitle:'---'}),'---');
});
