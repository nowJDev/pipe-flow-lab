// 유선의 해상도, 재사용 버퍼와 위치별 통과 시간을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {domain} from '../src/simulation/flow/domain.js';
import {U} from '../src/simulation/flow/lbm.js';
import {streamlines} from '../src/simulation/flow/sample.js';

test('동일한 속도장에서 시작점 수를 바꿔도 구간 속력과 유입 범위는 유지된다',()=>{
  const grid=domain(null,270,4),velocity=new Float32Array(grid.solid.length*3);
  for(let i=0;i<velocity.length;i+=3)velocity[i]=2*U;
  let pool={};
  for(const n of [6,8,10,6]){
    const data=streamlines({grid,velocity},pool,n);
    const {lineOffsets:o,lineSpeedRatio:r,linePositions:p}=data;
    assert.equal(o.length,n*n+1);
    assert.ok(r && r.length>=o.at(-1));
    assert.ok(Math.abs(p[1]+.85)<1e-5);
    assert.ok(Math.abs(p[3*o.at(-2)+1]-.85)<1e-5);
    for(let i=0;i<n*n;i++){
      assert.ok(o[i+1]>o[i]+1);
      assert.ok(Math.abs(r[o[i]]-2)<1e-5);
      assert.equal(r[o[i+1]-1],0);
    }
    pool=data;
  }
  velocity.fill(0);
  const stopped=streamlines({grid,velocity},pool,6);
  assert.equal(stopped.lineOffsets.at(-1),36);
  assert.equal(stopped.lineSpeedRatio[0],0);
});

test('등거리 구간의 상대 속력이 두 배면 통과 시간은 절반이다',async()=>{
  const {timelines,positionAt}=await import('../src/simulation/flow/arrow-time.js');
  const data={lineOffsets:[0,4,4],linePositions:[0,0,0,2,0,0,2,0,0,4,0,0],lineSpeedRatio:[1,1,2,0]};
  const [track,empty]=timelines(data,true);
  assert.equal(empty,null);
  assert.equal(track.at(-1),3.25);
  assert.ok(Math.abs(positionAt(track,2.6)-2.4)<1e-12);
  assert.equal(positionAt(track,0),0);
  assert.equal(timelines(data,false)[0].at(-1),6.5);
});

test('점 수 상한에서 잘린 경로의 마지막 점은 다음 구간을 갖지 않는다',()=>{
  const grid={D:4,inside:()=>true,index:()=>0,solid:[0],world:(...p)=>p,fluid:()=>true};
  const {lineOffsets,lineSpeedRatio}=streamlines({grid,velocity:[U,0,0]});
  assert.equal(lineOffsets[1],640);
  assert.equal(lineSpeedRatio[639],0);
});

test('비교가 끝나면 수동 화살표 설정과 잠금 전 사용 가능 여부가 복원된다',async()=>{
  const {freezeControls}=await import('../src/display-quality.js');
  const density={value:'600',disabled:false},count={value:'6',disabled:true},relative={checked:false,disabled:false};
  const restore=freezeControls([density,count,relative]);
  assert.ok(density.disabled&&count.disabled&&relative.disabled);
  density.value='auto';count.value='3';relative.checked=true;
  restore();
  assert.deepEqual([density.value,count.value,relative.checked],['600','6',false]);
  assert.deepEqual([density.disabled,count.disabled,relative.disabled],[false,true,false]);
});
