// 액체 유동 28단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {classify,packHistory,unpackHistory,previousStream} from '../src/simulation/liquid/classification.js';
test('충돌 후보는 20ms 뒤 수면에 합류하고 끊어진 물줄기는 즉시 분리한다',()=>{
 const history={};
 assert.equal(classify(1,true,history,.01),1);
 assert.equal(classify(9,true,history,.01),1);
 assert.equal(classify(9,true,history,.01),2);
 assert.equal(classify(5,false,{value:1},.001),2);
 assert.equal(classify(1,false,{value:1},.001),3);
});
test('이력이 다른 후보로 바뀌면 지속 시간도 처음부터 계산한다',()=>{
  const h={value:3};
  classify(8,false,h,.019);
  const next=unpackHistory(packHistory(h,true,true));
  assert.equal(next.value,3);assert.equal(next.pending,2);
  assert.equal(next.time,.019);
  assert.equal(classify(2,true,next,.001),3);
  assert.equal(classify(2,true,next,.019),1);
  assert.equal(classify(7,false,{value:3},.04),3);
});
test('급수 줄기와 연속 ID가 모두 같을 때만 앞 물방울을 참조한다',()=>{
  const s={id:[3,6,4],stream:[2,2,2]};
  assert.equal(previousStream(s,1),false);
  assert.equal(previousStream(s,2,new Map([[3,0],[6,1],[4,2]])),0);
  s.stream[0]=1;
  assert.equal(previousStream(s,2,new Map([[3,0]])),false);
});
