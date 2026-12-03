import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
const require=createRequire(path.resolve('tests/portal-clone.test.ts'));
const {clone}=require('../vendor/portal/src/model.cjs');

test('Portal clone matches a JSON round trip', () => {
 const cases:any[]=[
  {a:1,b:'x',c:[1,2,{d:null}],e:undefined,f(){},g:NaN,h:-Infinity,i:[undefined,()=>0,NaN],j:new Date(0),k:{toJSON(key:string){return 'K'+key}}},
  [1,'a',null,true,{x:[[]]}],
  {nodes:[{id:'1',text:'hi',styleAttributes:{}}],edges:[],canvasPortal:{version:1,portals:{p:{graph:{nodes:[],edges:[]}}}}},
  'text',3,null,
  {s:new String('s'),n:new Number(2),b:new Boolean(false)},
 ];
 for(const value of cases)assert.deepEqual(clone(value),JSON.parse(JSON.stringify(value)));
 const shared={a:1};assert.deepEqual(clone({x:shared,y:shared}),{x:{a:1},y:{a:1}});
 const loop:any={};loop.self=loop;assert.throws(()=>clone(loop),TypeError);
 const src={a:{b:[1]}},out=clone(src);out.a.b.push(2);assert.deepEqual(src,{a:{b:[1]}});
});
