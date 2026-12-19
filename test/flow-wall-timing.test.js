// 벽면 성능 후보를 정점 시험·예산 초과·부분 실행과 구분한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {pairedTiming,wallPolicy,wallMatch} from '../scripts/flow-timing.js';
const sample={id:1,partId:'car0',side:1,areaD2:.1,d:64,cp:.2,valid:true};
const surface={sampleVersion:'1',mode:'wall',samples:[sample],gpu:{used:true,maxCpError:1e-7,audit:'full',checked:1}};
const row={steps:2128,ms:100,bytes:150,status:'converged',surfaceMode:'wall',key:'device1'};
const create=()=>Array.from({length:6},(_,index)=>({index,equal:true,wallEqual:true,
  first:index%2?'candidate':'base',base:{...row},candidate:{...row,ms:90,bytes:100}}));
test('검증용 표본의 ID·유효 마스크·수치와 GPU 대조를 모두 요구한다',()=>{
  assert.ok(wallMatch(surface,surface));
  for(const other of [{mode:'vertex'},{samples:[]},{gpu:{used:false}},{gpu:{...surface.gpu,audit:'sample'}},{gpu:{...surface.gpu,checked:0}},{samples:[{...sample,valid:false}]},
    {samples:[{...sample,id:2}]},{samples:[{...sample,cp:.201}]},{samples:[{...sample,d:32}]}])
    assert.equal(wallMatch(surface,{...surface,...other}),false);
});
test('교차한 순서의 예열과 5쌍만 인정하며 수치 실패나 메모리 초과를 채택하지 않는다',()=>{
  const options={wall:true},pairs=create();
  const proof={key:'device1',wallStatus:'pass',loadStatus:'pass'};
  assert.equal(wallPolicy(pairedTiming(pairs,options),proof).qualified,true);
  for(const x of [{wallStatus:'fail'},{loadStatus:'incomparable'},{key:'device2'}])
    assert.equal(wallPolicy(pairedTiming(pairs,options),{...proof,...x}).qualified,false);
  for(const change of [{surfaceMode:'vertex'},{key:'another'},{interrupted:true},{bytes:768*2**20+1}]){
    const p=create();
    Object.assign(p[1].candidate,change);
    assert.equal(pairedTiming(p,options).eligible,false);
  }
  for(const change of [{wallEqual:false},{first:'base'},{index:6}]){
    const p=create();
    Object.assign(p[1],change);
    assert.equal(pairedTiming(p,options).eligible,false);
  }
  pairs[0].candidate.failed=true;
  assert.equal(pairedTiming(pairs,options).eligible,false);
});
