// 액체 유동 29단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {available,layout,dispatch} from '../src/simulation/liquid/wasm/pool.js';
test('공유 불가와 메모리 한도, 응답 지연',()=>{
  assert.equal(available({}),false);
  assert.throws(()=>layout(-1));
  assert.throws(()=>layout(2**24));
  const shared=new Int32Array(new SharedArrayBuffer(64));
  shared[1]=1;
  assert.throws(()=>dispatch(shared,2,1,4,1),/시간/);
});

test('격리와 WebGPU가 서로의 지원 조건이 되지 않는다',async()=>{
  const {support}=await import('../src/simulation/liquid/wasm/pool.js');
  const env={crossOriginIsolated:true,Worker:class {},SharedArrayBuffer,WebAssembly,Atomics};
  assert.equal(support(env).ok,true);
  assert.equal(support({...env,crossOriginIsolated:false,navigator:{gpu:{}}}).ok,false);
  assert.match(support({...env,SharedArrayBuffer:null}).reason,/공유 메모리/);
  assert.match(support({...env,Worker:null}).reason,/Worker/);
  assert.match(support({...env,Atomics:null}).reason,/Atomics/);
});

test('ID 순서가 달라도 같은 위치를 대조하고 빈 표본, 재고 및 유출 오류는 거부한다',async()=>{
  const {compareTrial}=await import('../src/simulation/liquid/wasm/pool.js');
  const a={d:.005,n:2,step:6,initial:1,created:1,drained:0,id:[1,2],x:[0,1],y:[0,0],z:[0,0],
    inv:{counts:[1,1,0,0],leaks:0,transfer:0,returned:0,events:[]}};
  const b={...a,id:[2,1],x:[1,0]};
  assert.equal(compareTrial(a,b).rms,0);
  assert.equal(compareTrial(a,{...b,x:[1,.00005]}).valid,true);
  for(const change of [{n:0},{d:.004},{step:5},{id:[2,2]},{created:2},{drained:1},{x:[1,.0001]},{x:[1,NaN]},
    {inv:{...a.inv,counts:[2,0,0,0]}},{inv:{...a.inv,events:[[.1,-1]]}}]){
    assert.equal(compareTrial(a,{...b,...change}).valid,false);
  }
  assert.equal(compareTrial({...a,n:0},{...b,n:0}).valid,false);
});

test('이전 세대 응답과 잘못된 작업 크기는 승인하지 않는다',async()=>{
  const {verifyReply}=await import('../src/simulation/liquid/wasm/pool.js');
  const ctrl=new Int32Array(new SharedArrayBuffer(64));
  ctrl.set([2,2,5,1,2,2]);
  verifyReply(ctrl,2,2);
  assert.throws(()=>verifyReply(ctrl,2,1),/이전 작업/);
  ctrl[5]=1;
  assert.throws(()=>verifyReply(ctrl,2,2),/이전 작업/);
  assert.throws(()=>dispatch(ctrl,0,2,5,1),RangeError);
});

test('병렬 보정 중단 시 미승인 보정을 버리고 동일 스텝 JS로 한 번만 진행한다',async()=>{
  const {experiment,prepare,cpuStep}=await import('../src/simulation/liquid/engine.js');
  const {homes}=await import('../src/simulation/liquid/controls.js');
  const build=()=>experiment({d:.005,capacity:3000,model:'pbf',cups:homes(['glass','beaker']),fill:25});
  const a=build(),b=build();
  let disposed=0;
  b.pool={correct(){throw Error('하위 응답 실패');},dispose(){disposed++;}};
  for(const s of [a,b])cpuStep(s,prepare(s));
  assert.equal(disposed,1);assert.equal(b.pool,null);
  assert.equal(b.step,1);
  for(const k of ['x','y','z','id'])assert.deepEqual(b[k],a[k]);
  assert.match(b.reason,/JS 복귀/);
});

test('시간 제어 모드는 병렬 요청을 CPU JS로 전환하고 간격과 입자 한도를 보존한다',async()=>{
  const {runner}=await import('../src/simulation/liquid/runner.js');
  const {homes}=await import('../src/simulation/liquid/controls.js');
  for(const [mode,d,capacity] of [['precision',.004,5000],['realtime',.005,3000]]){
    const {state}=await runner({device:'wasm',mode,model:'pbf',cups:homes(['glass','beaker']),fill:0});
    assert.equal(state.backend,'CPU');assert.match(state.reason,/CPU JS/);
    assert.equal(state.d,d);assert.equal(state.capacity,capacity);
  }
});

test('하위 Worker가 준비 중 실패하면 모든 스레드를 폐기하고 늦은 성공을 무시한다',async()=>{
  const {createPool}=await import('../src/simulation/liquid/wasm/pool.js');
  const {readFile}=await import('node:fs/promises');
  const bytes=await readFile(new URL('../src/simulation/liquid/wasm/pbf.wasm',import.meta.url));
  const original={Worker:globalThis.Worker,fetch:globalThis.fetch};
  let disposed=0,late;
  try{
    globalThis.fetch=async()=>new Response(bytes);
    globalThis.Worker=class {
      postMessage({id}){
        if(id===0)late=()=>this.onmessage({data:true});
        else this.onerror({message:'초기화 실패',preventDefault(){}});
      }
      terminate(){disposed++;}
    };
    await assert.rejects(createPool(100,2),/초기화 실패/);
    late();
    assert.equal(disposed,2);
    globalThis.fetch=async()=>new Response(null,{status:404});
    await assert.rejects(createPool(100,2),/HTTP 404/);
  }finally{
    for(const [key,value] of Object.entries(original)){
      if(value===undefined)delete globalThis[key];else globalThis[key]=value;
    }
  }
});
