// 액체 유동 28단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {classify} from '../src/simulation/liquid/classification.js';
test('충돌 후보는 20ms 뒤 수면에 합류하고 끊어진 물줄기는 즉시 분리한다',()=>{
 const history={};
 assert.equal(classify(1,true,history,.01),1);
 assert.equal(classify(9,true,history,.01),1);
 assert.equal(classify(9,true,history,.01),2);
 assert.equal(classify(5,false,{value:1},.001),2);
 assert.equal(classify(1,false,{value:1},.001),3);
});
