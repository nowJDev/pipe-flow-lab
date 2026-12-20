// 승인된 구역 재고와 반대 방향 출구로 따르기와 복귀를 제어하는지 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {homes} from '../src/simulation/liquid/controls.js';
import {experiment,control} from '../src/simulation/liquid/engine.js';
import {advance,motionWindow,routeOptions,landing} from '../src/simulation/liquid/motion.js';
import {purposeFor,trial,flightGroups,assessPurpose,applyCorrection} from '../src/simulation/liquid/transfer.js';

function setup(){
  const cups=homes(['honeycomb','glass']);
  const s=experiment({cups,d:.0025,capacity:128,model:'pbf',mode:'legacy',fill:0,specialBatch:true});
  s.n=100;s.inv.counts=[0,0,100,0];
  s.inv.flux['A.rim']={negative:12,positive:0};
  control(s,{seq:1,action:'transfer',id:1});
  return s;
}

test('벌집 중앙 역류와 과밀 시 정지하고 두 관측 뒤에만 기울기를 회복한다',()=>{
  const s=setup(),a=s.action;
  s.inv.zones={'A.main':39,'A.cell2':50};
  s.inv.flux['A.rim'].negative+=1;
  s.inv.flux['A.gate-cell1']={negative:3,positive:1};
  s.time=.05;
  assert.equal(motionWindow(s,5000),null);
  advance(s,.001);
  assert.equal(a.feedback.intake,20);
  assert.equal(a.feedback.out,-40);
  assert.equal(a.feedback.paused,true);
  s.inv.zones['A.main']=20;
  s.time=.1;advance(s,.001);
  assert.equal(a.feedback.paused,true);
  s.time=.15;advance(s,.001);
  assert.equal(a.feedback.paused,false);
  s.inv.zones=null;
  s.time=.2;advance(s,.001);
  assert.equal(a.feedback.paused,true);
});
test('중앙 한 칸 용량보다 많이 담은 컵은 과도한 가이드 적체를 미리 제한한다',()=>{
  const s=setup();
  s.action=null;s.inv.counts=[0,0,5440];s.n=5440;
  control(s,{seq:2,action:'transfer',id:1});
  const a=s.action;
  assert.ok(a.speed<1);
  s.inv.counts=[2400,0,3040];
  s.inv.guideCounts={inside:2200,due:200,miss:0};
  s.time=.05;advance(s,.001);
  assert.equal(a.feedback.paused,true);
  s.time=.10;s.inv.guideCounts.inside=100;advance(s,.001);
  s.time=.15;advance(s,.001);
  assert.equal(a.feedback.paused,false);
});

test('출발과 가이드가 모두 비어 있으면 기본 대기를 생략하고 복귀한다',()=>{
  const s=setup(),a=s.action;
  a.points=[{...s.cups[1]}];
  s.inv.counts=[0,100,0,0];
  advance(s,.001);
  assert.equal(a.home,null);
});

test('역방향 후보와 목적 포트의 기준은 B이며 도착은 A 재고 증가량이다',()=>{
  const cups=homes(['glass','glass']);
  const s=experiment({cups,d:.005,capacity:20,model:'pbf',mode:'legacy',fill:1});
  for(let i=0;i<s.n;i++){s.x[i]+=cups[1].x-cups[0].x;s.inv.place[i]=2;}
  s.inv.counts=[0,0,s.n,0];
  const plans=routeOptions(s,cups[0],1);
  assert.ok(plans.length&&plans.every(p=>p.action.from===1));
  control(s,{seq:1,action:'transfer',id:1});
  const row=trial(s,s.action);
  assert.equal(row.receivedMl,s.n*s.unit);
  assert.equal(row.passed,true);
  assert.equal(row.netMl,s.n*s.unit);
  assert.equal(purposeFor(homes(['funnel','glass']),1,1).portId,'A.drain');
});

test('다중 입구는 같은 시각에 닿은 실제 칸을 택하고 입자 반경만큼 벽에서 물러난다',()=>{
  const s=setup(),cup=s.cups[0];
  const hit=dx=>landing(cup,[cup.x+dx,.2,0],[0,0,0],9.81,.00125);
  assert.equal(hit(.03).port,'rim-cell1');
  assert.equal(hit(.03).inside,true);
  assert.equal(hit(.0135).inside,false);
});

test('대량 역방향 분사는 출구별로 부피를 가중하고 이동 중인 표적의 교정을 보류한다',()=>{
  const s=setup();
  s.n=500;
  const events=[[.09,3],[.08,1],[.07,1],[0,5]].map(([dx,signedMl])=>({
    key:'B.rim',position:[s.cups[0].x+dx,.2,0],velocity:[0,0,0],external:true,signedMl
  }));
  const [g]=flightGroups(s,events,1);
  assert.equal(g.ratio,.5);
  assert.ok(Math.abs(g.median[0]-.09)<1e-9);
  s.targets[0].x+=.01;
  assert.deepEqual(flightGroups(s,events,1),[]);
});

test('방향별 보관 판정과 다른 작업에서 뒤늦게 도착한 보정의 폐기',()=>{
  const spec=purposeFor(homes(['glass','beaker']),1,1);
  assert.equal(assessPurpose(spec,[],{a:1,b:0}).usefulMl,1);
  const s=setup();
  s.jobId=3;s.epoch=2;
  const key={step:s.step,planId:1,throughSeq:1,jobId:1,epoch:2};
  const proposal={...key,safe:true,improved:true,remaining:4,returnTime:2,offsets:[[.03,.02]],clearance:.001};
  assert.equal(applyCorrection(s,key,proposal),false);
});
test('가이드 상단 체류액 전체를 중앙 칸에 즉시 유입시키지 않는다',()=>{
  const s=setup(),a=s.action;
  s.inv.zones={'A.main':23};
  s.inv.counts=[2000,2000,200];
  s.inv.guideCounts={inside:2000,due:300,miss:0};
  s.time=.05;advance(s,.001);
  assert.equal(a.feedback.paused,false);
  assert.ok(a.feedback.predicted<30);
  s.inv.guideCounts.due=1600;
  s.time=.1;advance(s,.001);
  assert.equal(a.feedback.paused,true);
});
