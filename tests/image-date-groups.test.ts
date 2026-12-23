import test from 'node:test';import assert from 'node:assert/strict';import {compareByDate} from '../vendor/mindmap/src/image-date-groups.ts';
test('oldest first also turns the date groups around',()=>{
 const now=new Date(2026,11,16,12),at=(day:number,hour=0)=>new Date(2026,11,day,hour).getTime(),file=(path:string,time:number)=>({path,stat:{ctime:time,mtime:time}});
 const files=[file('어제',at(15)),file('오늘 늦게',at(16,9)),file('오래전',at(1)),file('오늘 일찍',at(16,1))],order=(sign:1|-1)=>[...files].sort((a,b)=>compareByDate(a,b,'ctime',sign,now)).map(f=>f.path);
 assert.deepEqual(order(1),['오래전','어제','오늘 일찍','오늘 늦게']);assert.deepEqual(order(-1),['오늘 늦게','오늘 일찍','어제','오래전']);
});
