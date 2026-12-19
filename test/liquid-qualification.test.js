// 액체 유동 33단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseDisplay,qualify,coverage} from '../src/simulation/liquid/qualification.js';
test('수량과 진행률을 분리하고 5 mm 한도와 빈 수지를 구분',()=>{
 const x=qualify({mm:4,time:5.7,created:4453,initial:0,n:4453,drained:0});
 assert.ok(x.pace&&!x.quantity&&!x.pass);
 assert.equal(qualify({mm:5,initial:800,created:0,n:800,drained:0}).room,150);
 assert.equal(qualify({mm:4,initial:0,created:0,n:0,drained:0}).error,null);
 assert.equal(coverage().pairs,784);
});
test('자동 단계는 연속 창만 인정하고 수동은 유지한다',()=>{
 const bad={p95:45,pace:1},good={p95:15,pace:1},limits={level:1};
 assert.equal(chooseDisplay([bad,good,bad],limits,'auto'),1);
 assert.equal(chooseDisplay([bad,bad],limits,'auto'),0);
 assert.equal(chooseDisplay(Array(5).fill(good),limits,'auto'),2);
 assert.equal(chooseDisplay([bad,bad],limits,'2'),2);
});
