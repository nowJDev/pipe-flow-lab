// 수평 받침대의 젖음·건조 경계와 물 입자 전환에서 수지를 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {tray,advanceTray,deposit,wake,drainTray,sampleTray,applyDrag} from '../src/simulation/liquid/tray.js';

test('바닥 마찰은 재고를 유지하고 운동 에너지 감소분만 기록한다',()=>{
  const grid=tray(2,2,.002,2);
  grid.cells.set([.001,.0003,-.0004]);
  const next=applyDrag(grid,.01,1.5);
  const energy=s=>.5*1000*s.dx*s.dx*(s.cells[1]**2+s.cells[2]**2)/s.cells[0];
  assert.equal(sampleTray(next).ml,sampleTray(grid).ml);
  assert.ok(next.dragJoules>0&&energy(next)<energy(grid));
  assert.ok(Math.abs(energy(grid)-energy(next)-next.dragJoules)<1e-16);
  assert.throws(()=>applyDrag(grid,.01,-1),/마찰/);
});

test('정지 수면과 마른 받침대는 닫힌 벽에서 변하지 않는다',()=>{
  const grid=tray(10,10,.0025,2);
  assert.equal(advanceTray(grid,1).steps,0);
  for(let k=0;k<grid.cells.length;k+=3)grid.cells[k]=.002;
  const after=advanceTray(grid,.5);
  assert.deepEqual(after.cells,grid.cells);
  assert.ok(after.steps>1&&after.peakCfl<=.4+1e-12);
  assert.ok(Math.abs(sampleTray(after).ml-5)<1e-10);
  const empty=drainTray(after);
  assert.ok(Math.abs(empty.drainedMl-5)<1e-10);
  assert.equal(sampleTray(empty).ml,0);
});

test('얕은 댐 붕괴가 마른 네 방향으로 대칭 확산하며 부피를 보존한다',()=>{
  for(const scale of [2,4]){
    const grid=tray(17,17,.002,scale),mid=144;
    grid.cells[mid*3]=.01;
    const after=advanceTray(grid,.2);
    assert.ok(Math.abs(sampleTray(after).ml-sampleTray(grid).ml)<1e-10);
    for(let i=0;i<after.cells.length;i+=3)assert.ok(after.cells[i]>=0);
    const h=i=>after.cells[(mid+i)*3];
    for(const i of [-1,17,-17])assert.ok(h(i)>0&&Math.abs(h(i)-h(1))<1e-12);
    assert.equal(h(0)<grid.cells[mid*3],true);
  }
});

test('얇은 물만 격자에 들어가고 충격 후 복귀 시 용량·벽 검사와 소유권이 유지된다',()=>{
  const grid=tray(8,8,.002,4);
  const point={id:1,x:.032,z:.032,u:.2,v:.001,w:-.1,contact:true,continuous:true,
    clear:true,calmSeconds:.25,depth:.001,span:.02};
  const points=Array.from({length:9},(_,i)=>({...point,id:i+1}));
  for(const condition of [{contact:false},{continuous:false},{clear:false},{v:.1},{calmSeconds:.19},{span:.005}]){
    assert.equal(deposit(grid,[{...point,...condition}]).absorbed.length,0);
  }
  const state=deposit(grid,points);
  assert.equal(state.absorbed.length,9);
  assert.throws(()=>deposit(state,[point]),/중복/);
  assert.throws(()=>deposit(grid,[point,point]),/중복/);
  const volume=sampleTray(state).ml;
  assert.ok(Math.abs(volume-.072)<1e-12);
  assert.equal(sampleTray(grid).ml,0);
  const trigger={cell:27,slots:8,clear:()=>true};
  assert.throws(()=>wake(state,{...trigger,slots:7}),/슬롯/);
  assert.throws(()=>wake(state,{...trigger,clear:()=>false}),/공간/);
  const after=wake(state,trigger);
  assert.equal(after.emitted.length,8);
  assert.ok(after.emitted.every(p=>Math.abs(p.u-.2)<1e-10&&Math.abs(p.w+.1)<1e-10));
  assert.ok(Math.abs(sampleTray(after).ml+.008*after.emitted.length-volume)<1e-12);
  assert.ok(Math.abs(sampleTray(state).ml-volume)<1e-12);
  assert.equal(wake(after,trigger).emitted.length,0);
});
