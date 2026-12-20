// 급수와 이송을 연이어 지시해도 현재 용량과 열린 출구에 맞는 상태만 보고한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {homes} from '../src/simulation/liquid/controls.js';
import {control,experiment,snapshot} from '../src/simulation/liquid/engine.js';
import {observe} from '../src/simulation/liquid/ports.js';
import {sweepAudit} from '../src/simulation/liquid/boundaries.js';
import {trial} from '../src/simulation/liquid/transfer.js';

function setup(type,fill,d=.005){
  return experiment({cups:homes([type,'beaker']),capacity:3000,d,fill,mode:'realtime',model:'pbf'});
}
test('거부된 요청의 빈 컵 안내는 해당 컵에 물이 도착하면 사라진다',()=>{
  for(const id of [0,1]){
    const s=setup('glass',0);
    control(s,{seq:1,inlet:{pour:true}});
    control(s,{seq:2,id,requireContent:true,action:'transfer'});
    const sample=()=>snapshot(s,new ArrayBuffer(0));
    assert.ok(s.pour);assert.ok(!s.action);
    s.inv.counts[2-id]=1;
    assert.match(sample().block,/비어/);
    s.inv.counts[id+1]=1;
    assert.ok(!sample().block);
    assert.ok(!sample().supply.block);
    s.block='입자 한도 도달';
    assert.equal(sample().block,s.block);
  }
});
test('내부 통로 판정이 늦어져도 외부 출구 통과를 한 번만 소비한다',()=>{
  const inv={tracks:[new Map()],flux:{}};
  const spec={region:(x,y)=>y<0?'in':'',ports:[
    {id:'inner',to:'next',center:[0,0,0],normal:[1,0,0],radius:10},
    {id:'exit',to:'outside',center:[0,0,0],normal:[0,1,0],radius:10},
  ]};
  const read=(x,y,time)=>observe(inv,0,7,spec,[x,y,0],.004,time,1);
  read(-2,-2,0);
  const a=read(.1,2,1),b=read(2,3,2);
  assert.equal(b.zone,'');
  assert.ok(a.zone?b.exited:a.exited);
  assert.equal(read(3,4,3).exited,false);
  assert.equal(inv.flux['A.exit'].positive,1);
  read(4,-3,4);
  assert.equal(read(20,2,5).exited,false);
});
for(const type of ['heart','bottle']){
  test(type+' 이송 궤적에서 벽과 입자가 허용치 이상 겹치지 않는다',()=>{
    const audit=sweepAudit(),row=trial(setup(type,1),null,9,audit);
    assert.equal(row.returned,true,row.reason);
    assert.ok(audit.stats.target>1000);
    assert.equal(audit.stats.penetrations,0);
  });
}
for(const type of ['tall','ring','paper','bottle']){
  test(type+' 초기 10 mL 즉시 이송에서 압축 보정과 복귀를 마친다',()=>{
    const row=trial(setup(type,10));
    assert.equal(row.returned,true,row.reason);
    assert.equal(row.residual,0);
    assert.equal(row.receivedMl,row.initialMl);
  });
}
