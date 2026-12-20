// 정상 배관의 압력·열수지 및 지원하지 않는 입력을 독립적으로 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {solvePipe,solvePreset} from '../src/simulation/pipe/transport.js';

const fluid={densityKgM3:1000,muPaS:.001,cpJKgK:4180};
const inlet={pressurePa:2e5,temperatureK:353.15,flowM3S:.00001};
const pipe={lengthM:3,innerM:.04,outerM:.05,roughnessM:1e-6,riseM:0,
  wallWmK:12,insideWm2K:300,outsideWm2K:10,ambientK:293.15};
const run=(seg={},flow={})=>solvePipe([{...pipe,...seg}],{...inlet,...flow},fluid);
const near=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<t,a+' ≠ '+b);

test('층류 해석해와 국소 손실, 고도차와 단열 조건을 보존한다',()=>{
  const r=run({K:2,kSource:'시험',riseM:1,insulated:true});
  const expected=128*fluid.muPaS*pipe.lengthM*inlet.flowM3S/(Math.PI*pipe.innerM**4);
  near(r.losses.frictionPa,expected);
  near(r.losses.localPa,1000*(4*inlet.flowM3S/(Math.PI*pipe.innerM**2))**2);
  near(r.stations.at(-1).pressurePa,inlet.pressurePa-9806.65-r.losses.totalPa);
  near(r.heatW,0);
  near(r.balance.pressurePa,0);
});
test('열저항은 구간 분할에 무관하며 냉각·가열 방향이 반대다',()=>{
  const a=run(),b=solvePipe(Array.from({length:10},()=>({...pipe,lengthM:.3})),inlet,fluid);
  near(a.heatW,b.heatW);
  near(a.balance.heatW,0);
  near(a.losses.totalPa,b.losses.totalPa);
  assert.ok(a.heatW>0&&run({ambientK:373.15}).heatW<0);
});
test('무유량의 온도 이류, 역류, 단위, 내경, 천이, 중복 국소 손실을 검출한다',()=>{
  const r=run({riseM:1},{flowM3S:0});
  near(r.stations.at(-1).pressurePa,inlet.pressurePa-9806.65);
  assert.equal(r.heatW,null);
  assert.equal(r.stations.at(-1).temperatureK,null);
  for(const bad of [{unit:'cm'},{innerM:0},{K:2},{K:1,kSource:'시험',equivalentLengthM:2}])
    assert.throws(()=>run(bad));
  assert.match(run({},{flowM3S:-1}).reason,/역류/);
  assert.match(run({},{flowM3S:.0001}).reason,/천이/);
});
test('세 형상 중심선은 구간별 실제 고도차를 사용하고 곡관 총손실은 미정이다',()=>{
  for(const preset of ['straight','elbow','coil']){
    const r=solvePreset(preset,{...inlet,flowM3S:.001},128);
    assert.equal(r.stations.length,129);
    assert.equal(r.losses.totalPa==null,preset!=='straight');
    assert.ok(r.losses.frictionPa>0);
    const {friction:f,re}=r.stations[1];
    near(1/Math.sqrt(f),-2*Math.log10(r.roughnessM/(3.7*r.innerM)+2.51/(re*Math.sqrt(f))));
    near(r.balance.heatW,0);
  }
});
