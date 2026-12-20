// 목적별 이송량과 승인 뒤의 경로 교체를 점검한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {homes} from '../src/simulation/liquid/controls.js';
import {experiment} from '../src/simulation/liquid/engine.js';
import {project,sweepAudit} from '../src/simulation/liquid/boundaries.js';
import * as planner from '../src/simulation/liquid/transfer.js';
import * as motion from '../src/simulation/liquid/motion.js';
import {transferMatrix} from '../scripts/check-liquid-gallery.mjs';
test('유리컵에서 비커로 따를 때 실제 보유량에 맞춰 출발 위치를 바꾸고 방향을 반전한다',()=>{
  const lead=(ml,from=0)=>{
    const cups=homes(from?['beaker','glass']:['glass','beaker']);
    const counts=[0,0,0,0];counts[from+1]=ml*8;
    const s={cups,time:0,inv:{counts},unit:.125,d:.005};
    motion.path(s,from,true);
    const pose=s.action.points.at(-1);
    return Math.round((Math.abs(pose.x-cups[1-from].x)-cups[from].H)*1e6)/1000;
  };
  assert.equal(lead(60),27);assert.equal(lead(105),34.5);
  assert.equal(lead(150),42);assert.equal(lead(200,1),42);
});
test('원통의 바닥과 옆면에 동시에 닿을 때 두 법선의 간격을 모두 지킨다',()=>{
  const s=experiment({cups:homes(['glass','glass']),d:.005,capacity:30,mode:'realtime',model:'pbf',fill:1});
  const c=s.cups[0];
  s.x[0]=c.x+c.R-.00244;s.y[0]=c.y+.00244;s.z[0]=c.z;
  project(s);
  assert.ok(s.y[0]-c.y>=.0025-1e-7);
  assert.ok(s.x[0]-c.x<=c.R-.0025+1e-7);
});
test('유리컵 입술을 벗어나는 1 mL를 연속 검사하고 안전한 간격으로 재계산한다',()=>{
  const s=experiment({cups:homes(['glass','glass']),d:.005,capacity:30,mode:'realtime',model:'pbf',fill:1});
  const audit=sweepAudit(),result=planner.trial(s,null,9,audit);
  assert.equal(result.passed,true,result.reason);
  assert.ok(audit.stats.target>20000);
  assert.equal(audit.stats.penetrations,0);
  assert.equal(audit.stats.unresolved,0);
  assert.equal(result.purpose.status,'pass');
});
test('깔때기 통과는 B 입구 유입 후 지정된 하단 출구의 순유출만 인정한다',()=>{
  const spec={purpose:'through',targetMl:1,portId:'B.drain',initialMl:1,entry:'B.rim'};
  const totals={returned:true,continuous:true,leaks:0,residual:0,b:0};
  const entered={id:1,key:'B.rim',signedMl:-1,time:.1};
  const drain={id:1,key:'B.drain',signedMl:1,time:.2};
  const check=(...events)=>planner.assessPurpose(spec,events,totals);
  assert.equal(check(entered,drain).status,'pass');
  assert.equal(check(entered,{...drain,key:'B.rim'}).usefulMl,0);
  assert.equal(check(entered,drain,{...drain,time:.3,signedMl:-1}).usefulMl,0);
  assert.equal(check(drain).usefulMl,0);
  assert.equal(check().status,'unknown');
  assert.equal(planner.assessPurpose({...spec,initialMl:0},[],totals).status,'unknown');
});
test('보관량을 전량으로 오인하지 않고 복귀 실패와 미해결을 구분한다',()=>{
  const spec={purpose:'store',targetMl:10,initialMl:10};
  const totals={b:10,continuous:true,returned:true,residual:0,leaks:0};
  const check=x=>planner.assessPurpose(spec,[],{...totals,...x});
  assert.equal(check({b:2}).efficiency,.2);assert.equal(check({b:2}).status,'fail');
  assert.equal(check({returned:false}).status,'fail');
  assert.equal(check({continuous:null}).status,'unknown');
  assert.equal(check({}).status,'pass');
});
test('부츠의 앞코와 입구를 잇는 후보를 만들고 취소된 자세는 버린다',()=>{
  const s=experiment({cups:homes(['boot','glass']),d:.005,capacity:30,fill:1});
  const routes=motion.routeOptions(s,s.cups[1]);
  assert.ok(routes.some(r=>r.portId==='rim'&&r.poses.length>=4));
  const key={jobId:1,epoch:0,planId:7,step:10,throughSeq:7};
  const update={...key,offsets:[[.04,.01],[.05,.01],[.04,.02]],clearance:.01,
    remaining:4,returnTime:2,improved:true,safe:true};
  assert.equal(motion.adjustRoute(key,{...update,epoch:1}),null);
  assert.equal(motion.adjustRoute(key,{...update,safe:false}),null);
  assert.deepEqual(motion.adjustRoute(key,update),[-.04,-.01]);
});
test('재검사 도중 중지 입력이 오면 복제 경로를 버리고 원래 위치를 유지한다',async()=>{
  const s=experiment({cups:homes(['glass','glass']),d:.005,capacity:30,fill:1,model:'pbf',mode:'realtime'});
  motion.path(s,0,true);
  Object.assign(s.action,{planId:1,review:true});
  s.inv.portEvents=[1,2,3].map(id=>({external:true,signedMl:.125,key:'A.rim',id,
    position:[s.cups[1].x+.05,.2,0],velocity:[0,0,0]}));
  const before=s.x.slice(),points=structuredClone(s.action.points);
  let checks=0;
  const proposal=await planner.reviewLive(s,{planId:1,step:0,throughSeq:0},()=>++checks>1);
  assert.equal(proposal,null);assert.ok(checks>=2);
  assert.deepEqual(s.x,before);assert.deepEqual(s.action.points,points);
});
test('8개 표준 조건은 실행 전에도 고유한 784쌍의 분모를 유지한다',()=>{
  const keys=new Set();
  for(const mm of [5,4])for(const fill of [1,10,100,150]){
    const r=transferMatrix({mm,fill});
    for(const row of r.rows)keys.add(row.caseKey);
    assert.equal(r.purposeMet,null);
  }
  assert.equal(keys.size,8*784);
});
test('승인 지점부터 고친 자동 경로는 안전성이나 복귀 시간이 부족하면 교체하지 않는다',()=>{
  const s=experiment({cups:homes(['glass','glass']),d:.005,capacity:20,fill:1});
  motion.path(s,0,true);
  const key={jobId:1,epoch:0,planId:7,step:0,throughSeq:1};
  const proposal={...key,offsets:[[.05,.01]],clearance:.01,remaining:4,returnTime:3,safe:true,improved:true};
  s.action.planId=7;s.lastSeq=1;
  const before=structuredClone(s.action);
  assert.equal(planner.applyCorrection(s,{...key,planId:8},{...proposal,planId:8}),false);
  assert.equal(planner.applyCorrection(s,{...key,throughSeq:2},{...proposal,throughSeq:2}),false);
  assert.equal(planner.applyCorrection(s,key,{...proposal,remaining:1}),false);
  assert.deepEqual(s.action,before);
  assert.equal(planner.applyCorrection(s,key,proposal),true);
  assert.equal(planner.applyCorrection(s,key,proposal),false);
});
