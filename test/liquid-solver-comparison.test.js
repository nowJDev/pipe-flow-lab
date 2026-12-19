// 액체 유동 30단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {retryStep} from '../src/simulation/liquid/checkpoint.js';
import {compareSolvers} from '../src/simulation/liquid/compare.js';
import {experiment} from '../src/simulation/liquid/engine.js';
import {vessel} from '../src/simulation/liquid/vessels.js';
const spec={mm:5,d:.005,capacity:2000,cups:[vessel('glass')],fill:1,model:'dfsph'};
test('세 차례 실패하면 시각과 급수 ID를 되돌린다',async()=>{
 const s=experiment(spec),before=[s.n,s.serial,s.time,s.created];
 s.cap={max:1};s.blockedUntil=0;
 let tries=0;
 await assert.rejects(retryStep(s,(s,f)=>{s.serial++;s.created++;s.n++;return f;},async s=>{
   tries++;s.time++;s.blockedUntil=.4;s.cap={max:2};s.df={failed:true};
 }),/미수렴/);
 assert.equal(tries,3);assert.equal(s.cap.max,1);assert.equal(s.blockedUntil,0);
 assert.deepEqual([s.n,s.serial,s.time,s.created],before);
});
test('내부 표본이 없는 같은 물리 시각의 비교',async()=>{
 const rows=await compareSolvers({...spec,fill:.125},[.003,.005]);
 assert.deepEqual(rows.map(r=>r.time),[.003,.005,.003,.005]);
 assert.equal(rows.at(-1).df.volume.ok,null);
});
