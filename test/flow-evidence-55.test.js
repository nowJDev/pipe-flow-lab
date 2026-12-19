// Chrome 실측 자료에서 격자 차이, 원통 판정과 성능 채택 여부를 재계산한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dfg} from '../src/simulation/flow/benchmarks.js';
import {regradeDfg} from '../src/simulation/flow/validation.js';
import {pairedTiming,wallPolicy} from '../scripts/flow-timing.js';

const fixture=name=>JSON.parse(readFileSync(new URL('../docs/flow-detail/'+name+'.json',import.meta.url)));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,JSON.stringify([a,b]));

test('저장된 벽면 면적과 하중으로 64·128·256셀의 판정을 재현한다',()=>{
  const {studies,ui}=fixture('surfaces-36-55');
  assert.deepEqual(studies.map(s=>s.modelId+s.angle).sort(),['car270','car45','plane270','plane45']);
  for(const {rows} of studies){
    assert.deepEqual(rows.map(r=>r.d),[64,128,256]);
    for(const [i,r] of rows.entries()){
      assert.equal(r.steps,2128);
      assert.equal(r.stable,true);
      const count=x=>Object.values(x).reduce((a,b)=>a+b,0);
      assert.equal(count(r.fallbackReasons),count(r.fallbackById));
      if(!i)continue;
      const parts=Object.values(r.byPart);
      const integral=key=>parts.reduce((a,b)=>a+b.commonAreaD2*(b[key]??0),0);
      const area=parts.reduce((a,b)=>a+b.commonAreaD2,0);
      near(area/parts.reduce((a,b)=>a+b.areaD2,0),r.coverage);
      near(integral('mae')/area,r.mae);
      near(integral('bias')/area,r.bias);
      const sufficient=r.coverage>=.95&&parts.every(p=>p.coverage>=.9);
      assert.equal(r.wallStatus,!sufficient?'incomparable':r.mae<=.01?'pass':'fail');
      near(r.deltaCd,r.Cd-rows[i-1].Cd);
      near(r.deltaCl,r.Cl-rows[i-1].Cl);
      assert.equal(r.loadStatus,Math.abs(r.deltaCd)<=Math.max(.001,.01*Math.abs(r.Cd))&&
        Math.abs(r.deltaCl)<=.0005?'pass':'fail');
    }
  }
  assert.equal(ui.gpu.searchMismatch,0);
  assert.ok(ui.gpu.used&&ui.gpu.checked>0&&ui.gpu.maxCpError<=1e-4&&ui.gpu.partial.matches);
});

test('세 격자와 세 번의 반복이 모두 일치할 때만 격자 차이 감소를 보고한다',()=>{
  const {series}=fixture('surfaces-36-55');
  assert.equal(series.length,4);
  for(const {attempts,study} of series){
    assert.equal(attempts.length,9);
    for(const [i,r] of attempts.entries()){
      assert.equal(r.status,'converged');
      assert.equal(r.d,[64,128,256][i%3]);
      assert.equal(r.run,Math.floor(i/3));
      assert.equal(r.steps,2128);
      assert.ok(!r.failed&&!r.interrupted);
    }
    assert.ok(study.comparisons.every(p=>p.length===2&&p[1].status==='fail'&&p[1].loadStatus==='pass'));
    if(study.trend==='incomparable'){
      assert.ok(study.comparisons.some(p=>p[0].status==='incomparable'));
      continue;
    }
    assert.ok(study.common.coverage>=.95);
    assert.equal(study.before.length,3);
    assert.equal(study.after.length,3);
    assert.equal(study.trend,Math.max(...study.after)<Math.min(...study.before)?'decreasing':
      Math.min(...study.after)>Math.max(...study.before)?'increasing':'overlap');
  }
});

test('원통 시간창의 실제 반복을 재판정하고 40셀의 최종 실패를 보존한다',()=>{
  const rows=fixture('windows-36-55');
  const slow=rows.filter(r=>r.d===40&&r.applied.uLat===.01);
  assert.equal(slow.length,3);
  assert.equal(rows.length,24);
  for(const profile of ['precision','target']){
    for(const d of profile==='precision'?[20,40,80,160]:[40,80,160]){
      const runs=rows.filter(r=>r.d===d&&r.applied.profile===profile&&r.applied.uLat===.02);
      assert.deepEqual(runs.map(r=>r.trial),[1,2,3]);
      assert.ok(runs.every(r=>r.status===(d===(profile==='precision'?20:40)?'fail':'pass')));
    }
  }
  for(const row of rows){
    assert.equal(row.window.samples.length,10);
    const result=regradeDfg(row,dfg,row.applied.profile);
    assert.equal(result.status,row.status);
    if(slow.includes(row)){
      assert.equal(result.status,'fail');
      assert.equal(result.metrics.find(m=>m.id==='Cl').status,'fail');
    }
  }
});

test('실행 기록으로 성능 판정과 자동 채택 조건을 재확인한다',()=>{
  const {cases}=fixture('timing-36-55');
  assert.ok(cases.length>0);
  for(const item of cases){
    const result=pairedTiming(item.pairs,{wall:true});
    assert.deepEqual(result,item.summary);
    assert.equal(item.policy.qualified,item.pairs.length===6&&item.pairs.slice(1).every(p=>wallPolicy(result,p.proof).qualified));
  }
});

test('국소 전달과 후류 시험이 각 조합에 대해 유한한 결과를 남긴다',()=>{
  const {runs}=fixture('transfer-42-44');
  assert.equal(runs.length,9);
  for(const r of runs){
    assert.equal(r.result.length,3);
    for(const s of r.result)for(const v of s.balance)assert.ok(v.absolute.every(Number.isFinite));
  }
  const {wall,wake,nested}=fixture('nested-36-55');
  assert.deepEqual([wall.length,wake.length,nested.length],[4,8,2]);
  for(const r of wall){
    assert.equal(r.wallD,256);
    assert.ok(r.min>0&&r.max>=r.min&&r.hostBytes<=768*2**20&&r.bytes<=768*2**20);
  }
});
