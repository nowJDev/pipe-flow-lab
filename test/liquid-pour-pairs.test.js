// 좁은 입구의 보조 깔때기, 밀폐 용기와 모서리 충돌에 대한 실제 급수 회귀를 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {homes,inletFor} from '../src/simulation/liquid/controls.js';
import {control,cpuAdvance,experiment} from '../src/simulation/liquid/engine.js';
import {measure,totals} from '../src/simulation/liquid/inventory.js';
import {guideContact} from '../src/simulation/liquid/guide.js';

function supply(a,b,d){
  const cups=homes([a,b]);
  const s=experiment({cups,d,model:'pbf',mode:'legacy',capacity:160,fill:0});
  control(s,{seq:1,inlet:{...inletFor(cups[0]),pour:true,rate:50}});
  for(const end of [.02,.6]){
    while(s.time<end-1e-9){cpuAdvance(s,end-s.time);measure(s);}
    if(s.pour)control(s,{seq:2,inlet:{pour:false}});
  }
  control(s,{seq:3,action:'transfer',id:0,requireContent:true});
  return s;
}

test('밀폐형을 받는 쪽으로 지정해도 이송과 강제 유입을 차단한다',()=>{
  const s=supply('glass','hourglass',.0025);
  assert.ok(s.block&&!s.action);
  assert.equal(totals(s).b,0);
  assert.equal(s.inv.counts[1],64);
});

test('받침 깔때기 밖을 지나던 입자는 안으로 끌어들이지 않는다',()=>{
  const s=supply('glass','spiral',.004);
  const g=s.action.guide;
  s.oldY[0]=s.y[0]=g.y+.01;
  s.oldX[0]=s.x[0]=g.x+.009;
  s.oldZ[0]=s.z[0]=g.z;
  assert.equal(guideContact(s,0,g,.002),undefined);
  control(s,{seq:4,action:'stop',id:0});
  assert.equal(s.action,null);
});

test('깔때기를 통과한 물방울은 복귀하는 컵 바닥을 뚫고 들어가지 않는다',()=>{
  for(const a of ['beaker','heart']){
    const s=supply(a,'funnel',.004);
    while(s.action&&s.time<9.6-1e-9){cpuAdvance(s,9.6-s.time);measure(s);}
    const t=totals(s);
    assert.ok(!s.action&&!s.obstacle);
    assert.ok(Math.abs(t.flows['B.drain'].positive-.96)<1e-7);
    assert.equal(t.a,0);
    assert.equal(t.tray,.96);
  }
});

for(const [a,b,d] of [['square','mug',.005],['spiral','beaker',.004],['tall','spiral',.004]]){
  test(a+' → '+b+' 실제 급수 후 이송, 전량 수납과 원위치 복귀',()=>{
    const s=supply(a,b,d);
    const home={...s.cups[0]};
    assert.equal(s.inv.counts[1],d===.005?8:15);
    while(s.action&&s.time<9.6-1e-9){cpuAdvance(s,9.6-s.time);measure(s);}
    assert.ok(!s.action&&!s.obstacle);
    assert.equal(totals(s).residual,0);
    assert.equal(totals(s).leaks,0);
    assert.equal(s.inv.counts[2],s.created);
    for(const key of ['x','y','z','a'])assert.ok(Math.abs(home[key]-s.cups[0][key])<1e-7);
  });
}
