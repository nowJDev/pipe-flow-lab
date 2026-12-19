// 액체 유동 22단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as policy from '../src/simulation/liquid/backend.js';
test('급수 처리량을 우선하되 잘못된 재고와 CPU 강제 지정은 예외다',()=>{
 const p={cpu:10,cost:2,ratio:.5,delta:0,p95:4,births:12,valid:true};
 assert.equal(policy.preferGpu?.(p,'auto'),true);
 for(const v of [{delta:2},{valid:false},{births:0},{cost:NaN}])assert.equal(policy.preferGpu({...p,...v},'auto'),false);
 assert.equal(policy.preferGpu({...p,delta:2},'webgpu'),false);
 assert.equal(policy.preferGpu(p,'cpu'),false);
});
