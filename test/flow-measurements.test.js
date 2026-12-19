// flow-measurements 검증에서 원시 측정과 판정 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dfg} from '../src/simulation/flow/benchmarks.js';
import {regradeDfg,series} from '../src/simulation/flow/validation.js';

const fixture=name=>JSON.parse(readFileSync(new URL('../docs/flow-detail/'+name+'-21-35.json',import.meta.url)));
test('Chrome 원통 자료의 원시 구간에서 시간 판정과 수지를 재현한다',()=>{
 const rows=fixture('windows');
 for(const row of rows){
   const result=regradeDfg(row,dfg,row.applied.profile);
   assert.equal(result.status,row.status,row.run+' '+row.d);
   const m=row.massBalance;
   if(!m)continue;
   assert.equal(m.steps,row.steps);
   assert.ok(Math.abs(m.deltaMass-m.boundary-m.wall-m.source-m.residual)<1e-8);
 }
 const finished=rows.filter(r=>r.run==='interrupted').map(r=>regradeDfg(r,dfg,'precision'));
 assert.deepEqual(finished.map(r=>r.d),[20,40,80]);
 const g=series(finished)['Δp'][0];
 const [f,m,c]=g.values;
 const factor=(c-m)/(m-f);
 assert.ok(Math.abs(g.fine-1.25*Math.abs((f-m)/f)/(factor-1))<1e-10);
 assert.ok(Math.abs(g.extrapolated-(f+(f-m)/(factor-1)))<1e-10);
 assert.equal(g.consistency,'incomparable');
});
test('저장한 부품 면적으로 전체 벽면 오차와 유효 표본 수를 다시 계산한다',()=>{
 const studies=fixture('surfaces');
 assert.ok(studies.some(s=>s.modelId==='plane')&&studies.some(s=>s.modelId==='car'));
 for(const {surfaceStudy:s} of studies){
   const parts=Object.values(s.byPart);
   const sum=parts.reduce((v,x)=>v+(x.mae??0)*x.commonAreaD2,0)/s.commonAreaD2;
   assert.ok(Math.abs(sum-s.mae)<1e-10);
   assert.equal(parts.reduce((v,x)=>v+x.commonCount,0),s.commonCount);
   if(s.mode==='offset')assert.notEqual(s.status,'pass');
   if(s.gpu?.used)assert.ok(s.gpu.maxCpError<=1e-4);
 }
});
