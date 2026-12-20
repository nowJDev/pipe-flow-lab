// 국소 격자의 분포 표현과 계면 전달을 독립 제조해로 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as exchange from '../src/simulation/flow/coupling.js';
import { weights, directions } from '../src/simulation/flow/lbm.js';
import { resolveConditions } from '../src/simulation/flow/conditions.js';
import { flowShader } from '../src/simulation/flow/shader.js';

const close=(a,b,epsilon=1e-13)=>assert.ok(Math.abs(a-b)<=epsilon,`${a} ≠ ${b}`);
const field=weights.map((w,i)=>w*(1+.03*directions[i][0]+.0003*Math.cos(i)));
const delta=field.map((v,i)=>v-weights[i]);
const options={schemaVersion:'4.0',solver:{population:'shifted'}};

test('연구용 국소 BGK만 이동 분포를 열고 기존 요청과 불안정 조건은 차단한다',()=>{
  assert.throws(()=>resolveConditions({...options,schemaVersion:'3.0'},[16,32]));
  const c=resolveConditions(options,[16,32,64,128]);
  assert.equal(c.levels.length,4);
  close(exchange.ratio(64,c),-1.976190476190476);
  assert.throws(()=>resolveConditions(options,[16,77]),/교환 비율/);
  const code=flowShader({collision:'bgk'},false,false,{population:'shifted',deltaField:true});
  assert.match(code,/field\[k\]=vec4f\(dr,v\)/);
});

test('정지장과 밀도 펄스를 이동 분포로 교환해도 FP64 원래 분포 해와 일치한다',()=>{
  const zero=delta.map(()=>0);
  for(const d of [16,32,64,128]){
    const factor=exchange.ratio(d);
    assert.deepEqual(exchange.rescale(zero,factor,'shifted'),zero);
    const reference=exchange.rescale(field,factor);
    const fine=exchange.rescale(delta,factor,'shifted');
    fine.forEach((v,i)=>close(v+weights[i],reference[i]));
    exchange.rescale(fine,1/factor,'shifted').forEach((v,i)=>close(v,delta[i]));
  }
});

test('장치 교환 셰이더 캐시에서 이동 분포와 일반 분포를 분리한다',async()=>{
  const ctx={device:{}},build=async()=>({});
  const load=population=>exchange.selectExchange(ctx,'specialized',build,true,false,{population});
  assert.notEqual(await load('shifted'),await load('raw'));
  assert.equal(await load('raw'),await load('raw'));
});

test('TRT와 MRT의 각 단일 비평형 모드가 보존 모드와 섞이지 않고 왕복한다',async()=>{
  const {basis}=await import('../src/simulation/flow/moments.js');
  const {inverse}=basis(directions,weights);
  for(const solver of [{collision:'trt'},{collision:'mrt',rates:{bulk:1.2,third:1.15,fourth:1.1}}]) {
    const c=resolveConditions({schemaVersion:'4.0',solver},[16,32,64]);
    const scale=exchange.transferRates(32,c,solver);
    close(scale.shear,exchange.ratio(32,c));
    if(solver.collision==='trt')assert.notEqual(scale.odd,scale.shear);
    for(let mode=4;mode<19;mode++) {
      const v=weights.map((w,i)=>w+.0001*inverse[i][mode]);
      const fine=exchange.rescale(v,scale);
      const factor=solver.collision==='trt'?(mode>=10&&mode<=15?scale.odd:scale.shear):
        (mode>=5&&mode<=9?scale.shear:.5);
      fine.forEach((x,i)=>close(x,weights[i]+(v[i]-weights[i])*factor));
      const reverse=exchange.transferRates(32,c,solver,true);
      exchange.rescale(fine,reverse).forEach((x,i)=>close(x,v[i]));
    }
  }
});

test('동일 모드 이완은 BGK로 귀결되고 특이점과 미지원 조합은 거절한다',()=>{
  const tau=.604;
  const a=exchange.rescale(field,{collision:'trt',shear:.25,odd:.25});
  exchange.rescale(field,.25).forEach((v,i)=>close(v,a[i]));
  assert.throws(()=>exchange.transferRates(16,{}, {collision:'trt',lambda:.5*(tau-.5)}),/교환 비율/);
  assert.throws(()=>resolveConditions({schemaVersion:'4.0',solver:{collision:'mrt'}},[16,32]),/교환 비율/);
  assert.throws(()=>resolveConditions({...options,solver:{population:'shifted',collision:'mrt'}},[16,32]),/MRT/);
  assert.throws(()=>resolveConditions({solver:{collision:'trt'}},[16,32]),/BGK/);
});

test('두 하위 스텝과 면적 네 조각의 수송을 같은 부피 단위로 복원한다',()=>{
  const parent=[.2,.4,.6,.8], a=[.1,.3,.5,.7], b=[.3,.5,.7,.9];
  const fine=[Array(4).fill(a),Array(4).fill(b)];
  exchange.correctInterface(weights,parent,fine).forEach((x,i)=>close(x,weights[i]));
  assert.throws(()=>exchange.correctInterface(weights,parent,[fine[0]]),/시각/);
  const shifted=exchange.correctInterface(weights.map(()=>0),[.01,.001,-.002,.003],
    Array(2).fill(Array(4).fill([0,0,0,0])),'shifted');
  for(let axis=0;axis<3;axis++)close(shifted.reduce((s,v,j)=>s+v*directions[j][axis],0),[.001,-.002,.003][axis]);
  close(shifted.reduce((a,b)=>a+b),.01);
  assert.throws(()=>exchange.correctInterface(weights,[-3,0,0,0],fine),/음수/);
  assert.throws(()=>exchange.correctInterface(weights,[NaN,0,0,0],fine),/비유한/);
});

test('계면 오차의 부호와 체적 가중치는 보정 전후 독립적으로 기록된다',()=>{
  const result=exchange.balanceReport([1,2,3,4, 8,-8,0,0, 0,.008,0,0, 16,24,4,6],32);
  assert.deepEqual(result.required,[1,-1,0,0]);
  assert.deepEqual(result.applied,[1,-1.001,0,0]);
  assert.deepEqual(result.remaining,[0,.001,0,0]);
  assert.deepEqual(result.absolute,[2,3,.5,.75]);
  assert.throws(()=>exchange.balanceReport(Array(16).fill(NaN),16));
});

test('격자 경계 시험의 전단·와류 초기 분포가 같은 속도를 복원한다',async()=>{
  const { initialField }=await import('../scripts/check-exchange.js');
  const g={size:1,nx:1,ny:1,world:()=>[-.2,.05,.1]};
  for(const type of ['shear','vortex']){
    const a=initialField(g,type,'raw'), b=initialField(g,type,'shifted');
    a.forEach((v,j)=>close(v,b[j]+weights[j],2e-8));
    close(b.reduce((sum,x)=>sum+x,0),0,2e-9);
  }
});

test('양면 표본마다 실제 교점이 있는 소유 격자가 정확히 하나여야 한다',()=>{
  const samples=[{partId:'fin',id:1,side:1},{partId:'fin',id:2,side:-1}];
  const level=d=>({grid:{D:d,ownsWalls:true,boundary:{hitsById:{fin:8}}}});
  const fine=level(256);
  assert.deepEqual(exchange.sampleOwners([level(128),fine].slice(1),samples),[fine,fine]);
  assert.throws(()=>exchange.sampleOwners([level(128),fine],samples),/중복/);
  assert.throws(()=>exchange.sampleOwners([fine],[{partId:'missing',id:5}]),/미소유/);
});
