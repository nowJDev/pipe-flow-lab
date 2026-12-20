// 혼합 배치의 복구점에서 잘못된 계보와 이중 승인을 차단한다.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {homes} from '../src/simulation/liquid/controls.js';
import {mixedExperiment,mixedCheckpoint,restoreMixed,splitFamily,mergeFamily} from '../src/simulation/liquid/mixed.js';
function drop(){
  const s=mixedExperiment({cups:homes(['glass','honeycomb']),model:'pbf',capacity:32,fill:.125});
  const a=s.coarse;
  a.x[0]=a.z[0]=0;a.y[0]=.21;a.inv.place[0]=0;a.inv.counts=[1,0,0,0];
  assert.ok(splitFamily(s,0));
  return s;
}
test('병합 대기 동안 복구점으로 확정하지 않는다',()=>{
  const s=drop();
  s.auditGpu=true;
  assert.ok(mergeFamily(s,1));
  assert.throws(()=>mixedCheckpoint(s),/대기/);
});
test('복구중 중복 자식 번호와 살아있는 부모 ID의 겹침을 거부한다',()=>{
  const s=drop(),p=mixedCheckpoint(s);
  p.saved[1].arrays.child[0]=2;
  assert.throws(()=>restoreMixed(p),/계보/);
  const q=mixedCheckpoint(s);
  q.saved[1].arrays.parent[0]=s.fine.id[4];
  assert.throws(()=>restoreMixed(q),/계보/);
  assert.ok(restoreMixed(mixedCheckpoint(s)));
});
test('형제 번호가 유효 범위를 벗어나면 여덟 개여도 병합을 거부한다',()=>{
  const s=drop();
  s.fine.child[0]=9;
  assert.equal(mergeFamily(s,1),false);
  assert.equal(s.mixedStats.merges,0);
});
test('혼합 압력 대기 중 장치 손실은 승인 물량과 시각을 한 번만 진행한다',async()=>{
  const {mixedAdvance,mixedAdvanceGpu,mixedTotals}=await import('../src/simulation/liquid/mixed.js');
  const a=drop(),b=restoreMixed(mixedCheckpoint(a));
  const expected=mixedAdvance(a);
  const lost={lost:false,async pressure(){this.lost=true;throw Error('장치 손실');}};
  assert.equal(await mixedAdvanceGpu(b,Infinity,lost),expected);
  assert.equal(b.epoch,1);
  assert.equal(b.step,1);
  assert.deepEqual(mixedTotals(b),mixedTotals(a));
  assert.equal(b.time,a.time);
  assert.deepEqual(b.fine.y,a.fine.y);
  const corrupt={lost:false,async pressure(){throw Error('밀도 불일치');}};
  await assert.rejects(mixedAdvanceGpu(b,Infinity,corrupt),/밀도 불일치/);
  assert.equal(b.step,1);
});
test('처음부터 세밀한 역방향은 속도와 오차를 검사하며 분할은 요구하지 않는다',async()=>{
  const cli=await import('../scripts/check-cup-mixed.mjs');
  const rows=Array.from({length:5},(_,index)=>({
    names:['honeycomb','glass'],index,fill:20,accurate:true,
    mixed:{stats:{splits:0},ms:100},uniform:{ms:101},reference:{ms:100}
  }));
  assert.ok(cli.gradeDirection);
  assert.equal(cli.gradeDirection(rows).passed,true);
  assert.equal(cli.gradeDirection(rows.slice(1)).passed,false);
  rows[2].accurate=false;
  assert.equal(cli.gradeDirection(rows).passed,false);
  rows[2].accurate=true;
  for(const row of rows)row.names=['glass','honeycomb'];
  assert.equal(cli.gradeDirection(rows).passed,false);
  for(const row of rows)row.mixed.stats.splits=1;
  assert.equal(cli.gradeDirection(rows).passed,false);
  for(const row of rows)row.mixed.ms=99;
  assert.equal(cli.gradeDirection(rows).passed,true);
});
