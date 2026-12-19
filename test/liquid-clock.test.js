// 액체 유동 21단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {clock} from '../src/simulation/liquid/clock.js';
test('숨김 시간과 유실 예산을 분리한다',()=>{
 const c=clock(); c.accrue(0,true,1);
 for(let i=1;i<=100;i++){c.accrue(i*10,true,1);c.accept(c.pendingS);}
 c.accrue(1000,false,1);c.accrue(6000,true,.5);
 for(let i=1;i<=200;i++){c.accrue(6000+i*10,true,.5);c.accept(c.pendingS);}
 assert.ok(Math.abs(c.activeS-3)<1e-8&&Math.abs(c.acceptedS-2)<1e-8);
 c.accrue(8000,true,1);c.accrue(8120,true,1);
 assert.ok(Math.abs(c.skippedS-.07)<1e-8);
 c.accept(.025);assert.ok(Math.abs(c.targetS-c.acceptedS-c.skippedS-.025)<1e-8);
});
test('실행 중 탭이 숨겨지면 승인 대기 시간은 목표에서 제외한다',()=>{
 const c=clock();c.accrue(0,true,1);c.accrue(15,false,1,true);
 c.accept(.004);c.accrue(5000,false,1);
 assert.equal(c.activeS,.015);assert.equal(c.skippedS,.011);assert.equal(c.pendingS,0);
});
