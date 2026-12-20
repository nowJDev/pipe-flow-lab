// 선언된 단면과 실제 입자 경로가 일치하는지 비교한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {catalog,model} from '../src/simulation/liquid/geometry/compile.js';
import {passage} from '../src/simulation/liquid/geometry/connectivity.js';
import {levels} from '../src/simulation/liquid/backend.js';
import {observeCandidate} from '../src/simulation/liquid/gpu/resume.js';
import {observe} from '../src/simulation/liquid/ports.js';
import {DataUtils} from 'three';
import {fieldSpec} from '../src/simulation/liquid/gpu/field-cache.js';
import {vessel} from '../src/simulation/liquid/vessels.js';

// 단면 자체가 제거된 형상도 검출하도록 카탈로그와 별도로 기대 목록을 고정한다.
test('20종 특수 용기마다 의도한 내부 통로·입구·배출구가 모두 있다',()=>{
  const expected={
    boot:'rim',horn:'rim',banana:'rim',heart:'rim',star:'rim',skull:'rim',bulb:'rim',
    ring:'rim-front rim-back left right',spiral:'rim start',twin:'rimL rimR window',
    maze:'rim-a gap0 over0 rim-b gap1 over1 rim-c gap2 over2 rim-d',
    honeycomb:'rim '+Array.from({length:6},(_,i)=>'rim-cell'+(i+1)+' gate-cell'+(i+1)).join(' '),
    pythagoras:'rim drain intake',hourglass:'neck',teapot:'rim spout',funnel:'rim drain',
    wateringCan:'rim jet1 jet2 jet3 jet4 jet5 jet6 jet7',duck:'rim spout',dumbbell:'rim grip',dragon:'rim spout',
  };
  assert.deepEqual(Object.keys(catalog).sort(),Object.keys(expected).sort());
  for(const [type,cup] of Object.entries(catalog)){
    assert.deepEqual(cup.ports.map(p=>p.id).sort(),expected[type].split(' ').sort());
    for(const p of cup.ports)assert.equal(p.to==='outside',/^(rim|drain|spout|jet)/.test(p.id));
  }
});

// 전체 텍스처를 올리지 않는 회귀 검사다. 실제 Chrome 검사는 scripts/check-liquid-fields.mjs에서 수행한다.
test('281개 단면·해상도 조합에서 반정밀도 저장과 삼선형 보간 이후에도 중심 경로가 열린다',()=>{
  const {toHalfFloat,fromHalfFloat}=DataUtils;
  let count=0;
  for(const [type,cup] of Object.entries(catalog))for(const mm of levels.keys()){
    if(cup.width<4*mm)continue;
    const {low,step}=fieldSpec(vessel(type),mm/1000);
    function sample(...q){
      const indices=q.map((x,i)=>(x/1000-low[i])/step);
      const base=indices.map(Math.floor);
      let value=0;
      for(let mask=0;mask<8;mask++){
        let weight=1;
        const point=base.map((k,i)=>{
          const n=k+((mask>>i)&1);
          weight*=1-Math.abs(indices[i]-n);
          return 1000*(low[i]+n*step);
        });
        value+=weight*fromHalfFloat(toHalfFloat(cup.wall(...point)/1000))*1000;
      }
      return value;
    }
    for(const p of cup.ports){
      const result=passage(cup,p,mm,sample);
      assert.ok(result.open&&result.minimum>0,type+' '+p.id+' '+mm+' mm '+JSON.stringify(result));
      count++;
    }
  }
  assert.equal(count,281);
});

test('사이펀 흡입구는 입자 반경 이상 열리고 내부 바닥은 닫힌다',()=>{
  for(const cup of [catalog.pythagoras,model('vented')]){
    for(let i=40;i<=120;i++)assert.ok(cup.wall(-10,i/10,0)>1.25);
    assert.ok(cup.wall(-10,-.5,0)<0&&cup.wall(-3,9,0)<0);
    assert.equal(cup.region(-10,7.5,0),'main');
    assert.equal(cup.region(-10,8.5,0),'tube');
  }
});

test('실제 격벽과 단면 유무를 독립적으로 검사하고 좁은 우회로를 찾는다',()=>{
  const cup=catalog.twin,p=cup.ports.find(p=>p.id==='window');
  const obstruct=(zLimit)=>({...cup,wall:(x,y,z)=>Math.min(cup.wall(x,y,z),Math.max(Math.abs(x-.5)-.5,z-zLimit))});
  assert.equal(passage(obstruct(12),p,4).open,false);
  assert.equal(passage(obstruct(1),p,4).open,true);
  assert.equal(passage({...cup,ports:[]},p,4).open,true);
  assert.equal(passage(cup,{...p,center:[0,40,0]},4).open,false);
  assert.equal(passage(model('twinClosed'),cup.ports[1],4).open,false);
  assert.equal(passage(catalog.hourglass,{...cup.ports[0],center:[0,80,0],from:'upper'},2.5).open,false);
});

test('20종의 지원 간격에서 입자 통로가 열리고 CPU·GPU 후보의 양방향 통과 기록이 같다',()=>{
  assert.equal(Object.keys(catalog).length,20);
  for(const [type,cup] of Object.entries(catalog))for(const p of cup.ports)for(const mm of levels.keys()){
    if(cup.width<4*mm)continue;
    const result=passage(cup,p,mm);
    assert.ok(result.open,type+' '+p.id+' '+mm+' mm '+JSON.stringify(result));
    const {start,end}=result;
    const ledger=()=>({tracks:[new Map()],flux:{},paths:new Map()});
    const s={d:mm*.001,inv:ledger(),time:0,id:[1],unit:mm**3/1000,cups:[{type}]},cpu=ledger();
    observe(cpu,0,1,cup,start,s.d,0,s.unit);
    for(const [a,b] of [[start,end],[end,start]]){
      s.time++;
      observe(cpu,0,1,cup,b,s.d,s.time,s.unit);
      observeCandidate(s,0,0,a,b,1);
    }
    assert.equal(cpu.flux['A.'+p.id].positive,s.unit);
    assert.equal(cpu.flux['A.'+p.id].negative,s.unit);
    assert.deepEqual(cpu.flux,s.inv.flux);
    assert.deepEqual(cpu.paths,s.inv.paths);
  }
});
