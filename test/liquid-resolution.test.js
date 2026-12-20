// 유리컵과 벌집 컵의 이중 간격 PBF에서 체적과 이송 기록의 보존을 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {homes,inletFor} from '../src/simulation/liquid/controls.js';
import * as mixed from '../src/simulation/liquid/mixed.js';
import {world} from '../src/simulation/liquid/vessels.js';

function create(fill=0,reverse=false,capacity=20000){
  const cups=homes(reverse?['honeycomb','glass']:['glass','honeycomb']);
  return mixed.mixedExperiment({cups,capacity,model:'pbf',fill,rate:50,...inletFor(cups[0])});
}
test('같은 20 mL를 앞쪽 용기와 관계없이 정수 체적으로 기록한다',()=>{
  for(const reverse of [false,true]){
    const s=create(20,reverse);
    assert.equal(s.n,reverse?1280:160);
    const sample=mixed.mixedSnapshot(s,new ArrayBuffer(s.n*64));
    assert.equal(sample.layout,3);
    assert.equal(sample.strideBytes,64);
    assert.equal(sample.totals.a,20);
    assert.equal(sample.initial*sample.unit,20);
    assert.equal(new Uint32Array(sample.buffer)[13],reverse?1:8);
    assert.ok(Math.abs(new Float32Array(sample.buffer)[12]-(reverse?.0025:.005))<1e-8);
  }
  assert.throws(()=>create(20,false,1279),/한도/);
});
function drop(){
  const s=create(.125);
  const c=s.coarse;
  c.x[0]=0;c.y[0]=.21;c.z[0]=0;
  c.u[0]=.1;c.v[0]=-.2;c.w[0]=.3;
  c.inv.place[0]=0;c.inv.origin[0]=1;c.inv.counts=[1,0,0,0];
  for(const track of c.inv.tracks)track.clear();
  return s;
}
test('자식 8개와 역병합은 급수나 단면 사건이 아니며 기원과 운동량을 잃지 않는다',()=>{
  const s=drop(),id=s.coarse.id[0];
  assert.ok(mixed.splitFamily(s,0));
  assert.equal(s.n,8);
  assert.equal(new Set(s.fine.id.slice(0,8)).size,8);
  assert.ok(s.fine.parent.slice(0,8).every(x=>x===id));
  assert.equal(mixed.mixedTotals(s).air,.125);
  assert.equal(mixed.mixedTotals(s).transfer,0);
  assert.equal(s.created,0);
  s.fine.u[0]+=1;
  assert.equal(mixed.mergeFamily(s,id),false);
  s.fine.u[0]-=1;
  s.fine.inv.origin[5]=2;
  assert.equal(mixed.mergeFamily(s,id),false);
  s.fine.inv.origin[5]=1;
  assert.ok(mixed.mergeFamily(s,id));
  assert.equal(s.n,1);
  assert.equal(s.coarse.id[0],id);
  assert.equal(s.coarse.inv.origin[0],1);
  assert.ok(Math.abs(s.coarse.u[0]-.1)<1e-6);
  assert.equal(mixed.mixedTotals(s).residual,0);
});
test('벽이나 슬롯 부족으로 거절되는 경우 부분 분할은 없다',()=>{
  const s=drop(),c=s.coarse;
  s.capacity=7;
  assert.equal(mixed.splitFamily(s,0),false);
  s.capacity=100;
  [c.x[0],c.y[0],c.z[0]]=world(s.cups[1],0,0,0);
  assert.equal(mixed.splitFamily(s,0),false);
  assert.equal(c.n,1);
  assert.equal(s.fine.n,0);
});
test('벌집 컵 위에서 자동 분할한 물방울은 출구를 한 번 통과한다',()=>{
  const s=drop(),c=s.coarse;
  [c.x[0],c.y[0],c.z[0]]=world(s.cups[1],0,.09,0);
  c.u[0]=c.w[0]=0;
  while(s.time<.13)mixed.mixedAdvance(s);
  assert.equal(s.mixedStats.splits,1);
  const t=mixed.mixedTotals(s);
  assert.equal(t.b,.125);
  assert.equal(t.transfer,.125);
  assert.equal(t.flows['B.rim'].negative,.125);
  assert.equal(t.residual,0);
  assert.equal(t.leaks,0);
});
test('노즐 위치에 따라 실제 생성 간격을 정하고 pL 잔량을 유지한다',()=>{
  const s=create();
  mixed.mixedControl(s,{seq:1,inlet:{pour:true}});
  for(let i=0;i<12;i++)mixed.mixedAdvance(s);
  assert.ok(s.coarse.n>0&&!s.fine.n);
  mixed.mixedControl(s,{seq:2,inlet:{...inletFor(s.cups[1]),pour:true}});
  for(let i=0;i<12;i++)mixed.mixedAdvance(s);
  assert.ok(s.fine.n>0);
  assert.ok(Math.abs(s.requestedMl-s.created*s.unit-s.remainder)<1e-9);
  assert.equal(mixed.mixedTotals(s).residual,0);
});
test('분할 후보는 실제 자식 좌표·속도·ID를 대조하고 불일치를 거부한다',async()=>{
  const {compareChildren}=await import('../src/simulation/liquid/mixed-gpu.js');
  const s=drop();
  s.auditGpu=true;
  assert.ok(mixed.splitFamily(s,0));
  const p=s.pendingSplits[0];
  assert.equal(p.children.length,8);
  const out=new Float32Array(8*12),ids=new Uint32Array(out.buffer);
  for(let j=0;j<8;j++){
    const k=12*j;
    out.set(p.point.map((v,l)=>v+(j&(1<<l)?.00125:-.00125)),k);
    out.set(p.velocity,k+4);ids[k+3]=p.first+j;ids[k+7]=p.id;
    ids.set([p.slot+j,j+1,p.revision,1],k+8);
  }
  compareChildren(s.pendingSplits,out.buffer);
  ids[23]=2;
  assert.throws(()=>compareChildren(s.pendingSplits,out.buffer),/불일치/);
});
test('세밀 대조군과의 판정은 단면별 순유량 차이를 독립적으로 검사한다',async()=>{
  const {difference}=await import('../scripts/check-cup-mixed.mjs');
  const base={a:0,b:20,flows:{'A.rim':{netMl:20}},leaks:0,residual:0};
  const bad={...base,flows:{'A.rim':{netMl:20},'B.gate-cell2':{netMl:.25}}};
  assert.equal(difference(base,bad).maxMl,.25);
  assert.equal(difference(bad,base).maxMl,.25);
  assert.equal(difference(base,base).maxMl,0);
});
test('분할 직후 복구한 상태는 단면 통과 및 노즐 누계를 중복 처리하지 않는다',()=>{
  const s=drop(),c=s.coarse;
  [c.x[0],c.y[0],c.z[0]]=world(s.cups[1],0,.09,0);
  c.u[0]=c.w[0]=0;
  while(!s.mixedStats.splits)mixed.mixedAdvance(s);
  const log=mixed.mixedCheckpoint(s),r=mixed.restoreMixed(log);
  assert.equal(r.mixedStats.revision,s.mixedStats.revision);
  assert.deepEqual(r.fine.parent,s.fine.parent);
  for(const state of [s,r]){
    while(state.time<.12)mixed.mixedAdvance(state);
    assert.equal(mixed.mixedTotals(state).transfer,.125);
    mixed.mixedControl(state,{seq:1,inlet:{pour:true}});
    mixed.mixedAdvance(state);
  }
  assert.deepEqual(mixed.mixedTotals(r),mixed.mixedTotals(s));
  assert.equal(r.created,s.created);
  assert.equal(r.serial,s.serial);
  assert.equal(r.remainder,s.remainder);
  log.root.created++;
  assert.throws(()=>mixed.restoreMixed(log),/수지/);
});
test('이웃이 격벽 양쪽에 놓이면 다른 간격의 압력도 전달하지 않는다',async()=>{
  const {interactions}=await import('../src/simulation/liquid/mixed-pbf.js');
  const s=create(.25),a=s.coarse,b=s.fine;
  const c=s.cups[1];
  a.x[0]=0;a.y[0]=.2;a.z[0]=0;a.inv.place[0]=0;
  assert.ok(mixed.splitFamily(s,0));
  [a.x[0],a.y[0],a.z[0]]=world(c,.011,.04,0);
  [b.x[0],b.y[0],b.z[0]]=world(c,.018,.04,0);
  assert.equal(interactions(a,b).at(-1)[2].count,0);
  a.y[0]=b.y[0]=c.y+.016;
  assert.equal(interactions(a,b).at(-1)[2].count,1);
});
test('통과한 단면이 서로 다른 형제는 역병합하지 않는다',()=>{
  const s=drop(),id=s.coarse.id[0];
  s.coarse.inv.paths=new Map([[id,[['A.rim',1,.3]]]]);
  s.coarse.inv.tracks[1].set(id,{pending:new Map()});
  assert.ok(mixed.splitFamily(s,0));
  const records=s.fine.inv.tracks[1];
  records.get(s.fine.id[0]).pending.set('B.rim',{direction:1});
  assert.equal(records.get(s.fine.id[1]).pending?.size??0,0);
  records.get(s.fine.id[0]).pending.clear();
  const paths=s.fine.inv.paths;
  assert.deepEqual(paths?.get(s.fine.id[0]),[['A.rim',1,.3]]);
  paths.get(s.fine.id[0]).push(['B.rim',-1,.8],['B.rim',1,.9]);
  assert.equal(paths.get(s.fine.id[1]).length,1);
  assert.equal(mixed.mergeFamily(s,id),false);
});
