// 같은 승인 표본의 급수 연결성, 체적 추정 및 물막 효과의 수명을 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as optics from '../src/simulation/liquid/optics.js';

test('같은 급수·구역·인접 시각의 낙하만 단면 유량으로 수축한다',()=>{
  const s={n:3,d:.005,pour:true,streamId:2,nozzle:0,height:.17,rate:50,cups:[],layout:2,buffer:new ArrayBuffer(3*48)};
  const u=new Uint32Array(s.buffer),f=new Float32Array(s.buffer);
  for(let i=0;i<s.n;i++){
    f.set([i*.003,.14-i*.002,0,1,1,0,0,-1,0],12*i);
    u.set([i+1,5,2],12*i+9);
  }
  const get=()=>optics.jetSections(s).get(0);
  assert.ok(Math.abs(get().radius-Math.sqrt(50e-6/Math.PI))<1e-10);
  assert.ok(get().contraction<1);
  u[11]=1;assert.equal(get(),undefined);u[11]=2;
  u[10]=9;assert.equal(get(),undefined);u[10]=5;
  u[10]=7;assert.equal(get(),undefined);u[10]=5;
  f[7]=0;assert.equal(get(),undefined);f[7]=-1;
  s.pour=false;assert.equal(get(),undefined);s.pour=true;
  f[1]=.16;assert.equal(get(),undefined);
  f[1]=.14;s.nozzleZ=.07;
  assert.equal(get(),undefined);
  for(let i=0;i<s.n;i++)f[12*i+2]=.07;
  assert.ok(get().contraction<1);
});

test('승인된 원통의 법선 감속으로 물막을 산출하고 물리 버퍼는 변경하지 않는다',()=>{
  const s={n:1,d:.005,time:.1,step:4,epoch:0,jobId:8,buffer:new ArrayBuffer(48),
    cups:[{type:'glass',x:0,y:0,z:0,a:0,R:.04,H:.05}]};
  const h=optics.impactHistory();
  const f=new Float32Array(s.buffer);
  f.set([.032,.02,0,1,1,0,.2,0,0]);
  new Uint32Array(s.buffer).set([42,6,1],9);
  assert.equal(h.approve(s).length,0);
  s.step++;s.time+=.02;f[0]=.0375;f[6]=0;
  const original=s.buffer.slice(0);
  const hit=h.approve(s);
  assert.equal(hit.length,1);
  assert.ok(hit[0].impulse>0);
  assert.deepEqual(h.approve(s),hit);
  assert.deepEqual(s.buffer,original);
});

import * as mesh from '../src/simulation/liquid/mesh.js';
test('닫힌 메시의 체적은 평행 이동에 불변이며 반대 방향 모서리 짝이 필수다',()=>{
  const verts=[[0,0,0],[0,1,0],[1,0,0],[0,0,1]],faces=[[0,1,2],[0,2,3],[0,3,1],[3,2,1]];
  const read=(shift=0)=>mesh.closedVolume({positions:faces.flatMap(face=>face.flatMap(i=>verts[i].map(x=>shift+.01*x)))});
  assert.ok(Math.abs(read().volumeMl-1/6)<1e-10);
  assert.ok(Math.abs(read(1).volumeMl-1/6)<1e-10);
  faces[0].reverse();assert.equal(read().volumeMl,null);
  faces.pop();assert.equal(read().volumeMl,null);
});

test('등면 보정은 단조 구간 안에서만 체적을 맞춘다',()=>{
  const sample=iso=>({iso,volumeMl:100*(1-iso)});
  assert.ok(Math.abs(mesh.fitIso(sample,65).volumeMl-65)<.2);
  assert.equal(mesh.fitIso(sample,110).volumeMl,null);
  assert.equal(mesh.fitIso(x=>({iso:x,volumeMl:100*x}),30).volumeMl,null);
});

test('승인 충격은 정지 시 유지되며 구역 변경과 되감기, 실험 교체 때 사라진다',()=>{
  const history=optics.impactHistory();
  const event={cupId:0,particleId:17,point:[.035,.02,0],impulse:.0001,region:1};
  const s={step:10,time:.1,jobId:1,epoch:1,cups:[{type:'glass'}]};
  const now=()=>history.approve(s,[event,event]);
  const initial=now();
  assert.equal(initial.length,1);
  assert.deepEqual(now(),initial);
  assert.notEqual(optics.waveHeight(initial,0,1,[.036,.02,0]),0);
  assert.equal(optics.waveHeight(initial,0,2,[.036,.02,0]),0);
  assert.equal(optics.waveHeight(initial,1,1,[.036,.02,0]),0);
  s.step++;s.time+=.1;
  assert.ok(history.approve(s,[])[0].strength<initial[0].strength);
  for(const update of [{step:1,time:0},{epoch:2},{jobId:2},{cups:[{type:'tall'}]}]){
    Object.assign(s,update);
    assert.equal(history.approve(s,[]).length,0);
    s.step++;now();
  }
});
