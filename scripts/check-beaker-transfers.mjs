// 이번 점검과 동일한 초기량에서 비커 도착량, 잔류량, 받침대 유실과 복귀를 함께 검사한다.
import assert from 'node:assert/strict';
import {homes} from '../src/simulation/liquid/controls.js';
import {allNames} from '../src/simulation/liquid/vessels.js';
import {experiment} from '../src/simulation/liquid/engine.js';
import {trial} from '../src/simulation/liquid/transfer.js';
import {planSelection} from '../src/simulation/liquid/gallery.js';

for(const [mode,fill] of [['legacy',1],['realtime',10]]){
  const rows=[];
  for(const id of Object.keys(allNames)){
    if(id==='hourglass'||id==='funnel')continue;
    const cups=homes([id,'beaker']);
    const plan=planSelection({mode,fill,device:'cpu'},cups);
    if(mode==='realtime'&&plan.kind==='offer')continue;
    assert.equal(plan.kind,'apply',id);
    const mm=plan.effective.mm;
    const s=experiment({d:mm/1000,capacity:plan.capacity,mode,model:'pbf',cups,fill});
    const {initialMl,receivedMl,remainingMl,trayMl,airMl,returned,residual,leaks,reason}=trial(s);
    const full=Math.abs(receivedMl-initialMl)<1e-7;
    const conserved=Math.abs(initialMl-receivedMl-remainingMl-trayMl-airMl)<1e-7&&!residual;
    const row={id,mode,mm,initialMl,receivedMl,remainingMl,trayMl,airMl,returned,conserved,leaks,reason,full};
    rows.push(row);
    console.log(JSON.stringify(row));
    const mustFill=['glass','boot','banana','heart'].includes(id);
    if(!conserved||!returned||leaks||reason||!receivedMl||(mustFill&&!full))process.exitCode=1;
  }
  assert.equal(rows.length,mode==='legacy'?26:16);
  const count=rows.length,full=rows.filter(r=>r.full).length,empty=rows.filter(r=>!r.receivedMl).length;
  console.log(mode,{count,full,partial:count-full-empty,empty});
}
