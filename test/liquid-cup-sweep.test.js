// 끝점 판정이 놓치는 회전·입자 반경·깔때기 접촉과 복구 상태를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {homes} from '../src/simulation/liquid/controls.js';
import {approval,confirmReplay} from '../src/simulation/liquid/gpu/resume.js';
import {auditMoving,guideSweep,verifySweep} from '../src/simulation/liquid/cup-sweep.js';

import {validateSupply} from '../src/simulation/liquid/qualification.js';
const [cup]=homes(['glass','honeycomb']);
test('브라우저 연속 충돌 검사는 모든 스텝을 검사한 0.25초만 인증한다',()=>{
  const start={appliedAtMs:100,time:0,step:0,jobId:1,epoch:0};
  const row={...start,step:100,auditedSteps:100,approvedAtMs:500,time:.25,created:100,n:100,drained:0,
    initial:0,requestedMl:12.5,remainder:0,flags:0,compression:.01,leaks:0};
  const check=diff=>validateSupply({kind:'sweep',mode:'realtime',mm:5,capacity:3000,jobId:1,start,
    approvals:[{...row,...diff}]});
  assert.equal(check({}).pass,true);
  assert.equal(check({auditedSteps:99}).pass,false);
  assert.equal(check({leaks:null}).pass,false);
});
test('미판정·검사 누락·확정 관통을 성공으로 승인할 수 없다',()=>{
  const ok={checked:3,leaks:0,unresolved:0};
  assert.doesNotThrow(()=>verifySweep(ok,3));
  for(const diff of [{checked:2},{leaks:1},{unresolved:1}]){
    assert.throws(()=>verifySweep({...ok,...diff},3),RangeError);
  }
});
function audit(a,b,c=cup,next=c){
  const buf=new Float32Array(20);buf.set(a);buf.set(b,4);
  return auditMoving([{n:1}],buf.buffer,80,{capacity:1,cups:[c],d:.005,frames:[[next]]});
}
test('컵과 함께 움직이는 물, 중심이 닿기 전의 벽 충돌, 회전 원호 관통을 구분한다',()=>{
  const p=[cup.x,cup.y+.04,cup.z],q=[cup.x+cup.R-.001,cup.y+.04,cup.z];
  assert.equal(audit(p,[p[0]+.01,p[1],p[2]],cup,{...cup,x:cup.x+.01}).checked,1);
  assert.equal(audit(p,q).leaks,1);
  const outside=[cup.x+.055,cup.y,cup.z];
  assert.equal(audit(outside,outside,cup,{...cup,a:Math.PI}).leaks,1);
  assert.equal(audit([NaN,0,0],p).unresolved,1);
});
test('깔때기 안쪽 통과와 경사 벽·입술 관통을 구분한다',()=>{
  const g={x:0,y:0,z:0,neck:.007,top:.09,stem:.01,height:.08};
  assert.equal(guideSweep(g,[0,.1,0],[0,-.01,0],.002),'clear');
  assert.equal(guideSweep(g,[.025,.1,0],[.025,-.01,0],.002),'penetration');
  assert.equal(guideSweep(g,[.091,.081,0],[.091,.079,0],.002),'penetration');
});
test('재고가 같아도 컵 위치·회전, 활성 동작, 급수, 계보 버전이 다르면 복구를 거절한다',()=>{
  const s={time:.5,n:0,id:[],cups:[cup],targets:[cup],pour:true,layoutRevision:2,action:{from:0,start:.1,points:[cup]},
    inv:{counts:[0,0,0,0],events:[],leaks:0}};
  const saved=approval(s);
  assert.doesNotThrow(()=>confirmReplay(saved,s));
  for(const diff of [{cups:[{...cup,rx:.1}]},{cups:[{...cup,x:0}]},{action:null},{layoutRevision:3},{pour:false}]){
    assert.throws(()=>confirmReplay(saved,{...s,...diff}));
  }
  for(const diff of [{targets:[{...cup,a:.3}]},{action:{...s.action,points:[]}},
    {action:{...s.action,points:[{...cup,y:.3}]}},{action:{...s.action,hold:.5}},
    {action:{...s.action,pendingGuide:{x:0}}},{streamId:3}]){
    assert.throws(()=>confirmReplay(saved,{...s,...diff}));
  }
  s.cups[0]={...cup,y:1};
  assert.throws(()=>confirmReplay(saved,s));
});
test('이동 보정 한도에서 반려된 자세만 취소하고 마지막 승인 위치에서 시간 간격을 줄인다',async()=>{
  const {retryMotion,approval}=await import('../src/simulation/liquid/gpu/resume.js');
  const s={step:17,time:1,n:1,id:new Uint32Array([1]),inv:{counts:[0,0,1,0],transfer:1},
    cups:[{x:.1}],targets:[{x:.2}],action:{points:[{x:.2}]},obstacle:false,blockedUntil:.5};
  const saved=approval(s);
  s.cups[0].x+=.01;s.targets=[];s.action=null;s.obstacle=true;s.blockedUntil=1.4;
  const failed={refine:true};
  assert.equal(retryMotion(s,saved,failed,.000301,0),.00015);
  assert.equal(s.cups[0].x,.1);
  assert.equal(s.targets.length,1);
  assert.equal(s.action.points[0].x,.2);
  assert.equal(s.obstacle,false);
  assert.equal(s.blockedUntil,.5);
  s.action.points.pop();
  assert.equal(retryMotion(s,saved,failed,.00015,1),.000075);
  assert.equal(s.action.points.length,1);
  assert.equal(s.inv.transfer,1);
  assert.equal(retryMotion(s,saved,failed,.000001,2),0);
  assert.equal(retryMotion(s,saved,failed,.0002,6),0);
  assert.equal(retryMotion(s,saved,Error('장치 손실'),.0002,0),null);
  assert.equal(retryMotion({...s,pour:true},saved,failed,.0002,0),null);
  assert.equal(retryMotion({...s,step:18},saved,failed,.0002,0),null);
});
