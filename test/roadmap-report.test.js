// 브라우저에서 저장한 실제 회차와 한국어·영어 설명의 수치 및 판정을 비교한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {supplyReport,transferReport} from '../scripts/check-roadmap.mjs';
import {dfg} from '../src/simulation/flow/benchmarks.js';
import {regradeDfg} from '../src/simulation/flow/validation.js';
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const data=name=>JSON.parse(read('docs/roadmap/'+name+'.json'));
test('P19와 P40 본시험에서 실제 시간과 모의 시간을 분리하고 동일 Worker의 네 요청을 기록한다',()=>{
  const rows=data('supply-19'),doc=read('docs/roadmap/results-13-40.md');
  assert.equal(rows.length,4);
  assert.equal(new Set(rows.map(x=>x.worker)).size,1);
  for(const mm of [4,5])for(const device of ['resident','auto']){
    const group=rows.find(x=>x.mm===mm&&x.device===device);
    const result=supplyReport(group);
    assert.equal(result.passed,group.summary.passed);
    assert.equal(result.status==='pass',!!(group.summary.pass&&group.rows.at(-1).pass));
    if(group.summary.realMl)assert.ok(Math.abs(result.medianMl-group.summary.realMl.median)<1e-7);
    const label=mm+' mm · '+(device==='resident'?'상주 고정':'자동');
    const line=doc.split('\n').find(s=>s.startsWith('| '+label+' |'));
    assert.ok(line?.includes(result.passed+'/5')&&line.includes(Number(result.medianMl.toFixed(3))+' mL'),label);
    if(device==='auto')for(const intro of ['README.md','README.en.md']){
      assert.ok(read(intro).includes(Number(result.medianMl.toFixed(3))+' mL'));
      assert.ok(read(intro).includes('docs/roadmap/results-13-40.md'));
    }
  }
  const prior=data('interrupt-19');
  assert.equal(supplyReport(prior).status,'incomparable');
  assert.ok(prior.rows.some(r=>!r.safe&&r.errors.includes('GPU 압축 보정 재시도 소진')));
});

test('P30 4조건의 실제 784쌍과 원자료 분류 및 효율이 일치한다',()=>{
  for(const mm of [4,5])for(const fill of [1,10]){
    const raw=data('transfer-'+mm+'-'+fill),report=transferReport(raw);
    assert.deepEqual(report.counts,raw.counts);
    assert.equal(report.n,raw.eligible);
    assert.equal(report.status==='pass',raw.targetMet);
    assert.equal(report.median,raw.efficiency.median);
    assert.equal(report.measured,report.n);
  }
});

test('P13·18 복구와 P29 화면 마스크, P31 단기 진단의 원자료를 확인한다',()=>{
  const replay=data('replay-13');
  assert.equal(replay.firstMismatch,null);
  assert.equal(replay.step,replay.approvedStep);
  assert.ok(Math.abs(replay.created*.125+replay.remainder+replay.unsent-replay.requestedMl)<1e-7);
  const recovery=data('recovery-18');
  assert.equal(recovery.tests.length,3);
  for(const r of recovery.tests)assert.equal(r.first[0],r.boundaries.at(-1).step);
  const image=data('water-screen');
  for(const group of image.groups){
    const frames=image.rows.filter(r=>r.rounds===group.rounds&&r.side===group.side);
    assert.equal(frames.length,31);
    assert.equal(group.disconnected,frames.filter(r=>r.components>1).length);
    assert.equal(group.empty,frames.reduce((a,r)=>a+r.empty,0));
  }
  assert.equal(data('wall-browser').policy40[1].comparison.status,'incomparable');
  const wall=data('wall-screen');
  assert.equal(wall.status,wall.mae<=.01?'pass':'fail');
  assert.ok(wall.gpu.used&&wall.gpu.searchMismatch===0);
});

test('P35 신규 원통 시험은 기존 등급과 분리하고 실제 WebGPU 시간창으로 재판정한다',()=>{
  const runs=data('dfg-browser');
  assert.deepEqual(runs.map(x=>x.profile),['precision','target']);
  for(const [i,run] of runs.entries()){
    assert.equal(run.fullGrade,false);
    assert.equal(run.axis,'base');
    const [row]=run.result.rows;
    assert.equal(row.d,[20,40][i]);
    assert.equal(row.trials.length,3);
    for(const [j,trial] of row.trials.entries()){
      assert.equal(trial.trial,j+1);
      assert.equal(trial.applied.backend,'webgpu');
      assert.equal(trial.applied.profile,run.profile);
      const grade=regradeDfg(trial,dfg,run.profile);
      assert.equal(grade.status,trial.status);
      assert.deepEqual(grade.metrics.map(m=>m.error),trial.metrics.map(m=>m.error));
    }
  }
});
