// 벽 소유권과 정식 144행의 적용 조건 및 성능 비교 출처를 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as tiles from '../src/simulation/flow/tile-study.js';
import {pairedTiming} from '../scripts/flow-timing.js';
import * as policy from '../scripts/flow-policy-record.js';

test('P70 512셀 후류로는 512셀 벽 소유권을 증명하지 못한다',()=>{
  const rows=[{sampleId:'body1',partId:'body',localD:128,ownerLevel:3,areaD2:2,planEpoch:3}];
  assert.throws(()=>tiles.auditWallOwners(rows,{body:512},3),/소유/);
  assert.throws(()=>tiles.auditWallOwners([...rows,...rows],{body:128},3),/소유/);
  assert.throws(()=>tiles.auditWallOwners(rows,{body:128,fin:256},3),/소유/);
  assert.deepEqual(tiles.auditWallOwners(rows,{body:128},3),{128:2});
});
test('P71 이름이 같은 성능 시험의 Worker 또는 실행 조건 변경을 검출한다',()=>{
  const row={steps:2128,deviceId:'A',ms:100,worker:'a.js',bytes:100,status:'converged',surfaceMode:'wall',key:'k',conditionKey:'full'};
  const pairs=Array.from({length:6},(_,index)=>({index,equal:true,wallEqual:true,first:index%2?'candidate':'base',
    base:row,candidate:{...row,ms:70}}));
  const result=()=>pairedTiming(pairs,{wall:true});
  assert.ok(result().faster);
  pairs[2].candidate.worker='b.js';
  assert.equal(result().faster,false);
  pairs[2].candidate.worker='a.js';
  pairs[4].candidate.conditionKey='partial';
  assert.equal(result().faster,false);
});
test('P72 네 조합의 144행이 모두 같은 Worker와 장치에 있어야 정식 판정을 한다',()=>{
  const groups=['car/45','car/270','plane/45','plane/270'].map(group=>
    ({group,count:36,worker:'worker.js',deviceId:'gpu',status:'pass'}));
  assert.equal(policy.fullPolicyReport(groups).status,'pass');
  for(const diff of [{group:'car/45'},{worker:'other.js'},{count:35},{deviceId:'other'}])
    assert.equal(policy.fullPolicyReport(groups.with(2,{...groups[2],...diff})).status,'incomparable');
  assert.equal(policy.fullPolicyReport(groups.with(1,{...groups[1],status:'fail'})).status,'fail');
});
