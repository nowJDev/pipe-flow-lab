// flow-series 검증에서 원시 측정과 판정 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as v from '../src/simulation/flow/validation.js';
const testRow=(d,x=2+3/d**2)=>({d,converged:true,applied:{lattice:'d2q9',uLat:.04,profile:'precision',stopT:160},
  timeD:160,metrics:['Cd','Cl','Δp'].map(id=>({id,value:x})),repeatSpread:{Cd:0,Cl:0,'Δp':0}});
test('공통 격자 계열에서 일관된 수렴과 점근비를 따로 판단한다',()=>{
 const rows=[10,20,40,80,160].map(d=>testRow(d));
 const r=v.series(rows);
 assert.equal(r.Cd.length,3);assert.equal(r.Cd[0].consistency,'incomparable');
 assert.equal(r.Cd[1].consistency,'pass');
 assert.ok(Math.abs(r.Cd[2].p-2)<1e-9);
 assert.ok(Math.abs(r.Cd[2].extrapolated-2)<=4*Number.EPSILON);
 for(const change of [{timeD:150},{applied:{lattice:'d3q19'}},{d:15},{converged:false},{repeatSpread:{Cd:.3}}]){
   const sub=[{...rows[0],...change},...rows.slice(1,3)];
   assert.equal(v.series(sub).Cd[0].fine,null);
 }
 const lost=rows.map(({repeatSpread,...row})=>row);
 assert.equal(v.series(lost).Cl.at(-1).consistency,'incomparable');
});
test('압력차 변화 방향이 달라지면 수렴을 보류하고 후속 행은 유지한다',()=>{
 const x=v.series([testRow(10,.118197),testRow(20,.121079),testRow(40,.118905),testRow(80,.118)]);
 assert.equal(x['Δp'][0].fine,null);
 assert.equal(x['Δp'][1].consistency,'incomparable');
 assert.ok(x['Δp'][1].p>0);
});
test('공통 종료 시각을 요청하지 않은 계열은 진단용 지수만 보여준다',()=>{
 const rows=[10,20,40,80].map(d=>testRow(d));
 for(const row of rows)delete row.applied.stopT;
 const g=v.series(rows).Cd[1];
 assert.equal(g.consistency,'incomparable');
});

test('동일 장치의 독립 반복 세 개만 연속 GCI로 연결한다',()=>{
  for(const values of [[1,1,1],[1,2,1],[1,2,3],[1,3,4],[1e308,-1e308,-1.5e308]]){
    assert.equal(v.gridConvergence(...values).fine,null);
  }
  const rows=[20,40,80,160].map(d=>{
    const row={...testRow(d),deviceId:'GPU-A'};
    return {...row,trials:[1,2,3].map(trial=>({...row,trial}))};
  });
  assert.equal(v.series(rows).Cd[1].consistency,'pass');
  rows[1].trials[0].deviceId='GPU-B';
  assert.equal(v.series(rows).Cd[1].fine,null);
  rows[1].trials[0].deviceId='GPU-A';
  rows[1].trials[2].trial=1;
  assert.equal(v.series(rows).Cd[1].fine,null);
  rows[1].trials.pop();
  assert.equal(v.series(rows).Cd[1].fine,null);
});
