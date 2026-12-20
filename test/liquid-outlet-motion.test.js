// 특수 용기에서 실제로 도착한 수량과 복귀를 함께 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {homes} from '../src/simulation/liquid/controls.js';
import {experiment,control} from '../src/simulation/liquid/engine.js';
import {model} from '../src/simulation/liquid/geometry/compile.js';
import {trial} from '../src/simulation/liquid/transfer.js';

for(const type of ['boot','banana','heart','dumbbell','dragon']){
  test(type+'에서 비커로 따를 때 출구를 향해 기울이고 전량 도착 후 복귀한다',()=>{
    const d=['dumbbell','dragon'].includes(type)?.004:.005;
    const cups=homes([type,'beaker']);
    const s=experiment({cups,d,capacity:80,mode:'legacy',model:'pbf',fill:1});
    control(s,{seq:1,action:'transfer',id:0,requireContent:true});
    assert.equal(s.action?.from,0);
    const row=trial(s,s.action);
    assert.ok(row.returned,row.reason);
    assert.equal(row.residual,0);
    assert.equal(row.leaks,0);
    assert.equal(row.trayMl,0);
    assert.equal(row.receivedMl,row.initialMl);
  });
}

test('나선형 수조에서 관으로 이어지는 단면은 4 mm 입자에 열려 있다',()=>{
  const shape=model('spiral');
  for(let y=19;y<=26;y+=.25)assert.ok(shape.wall(-32,y,0)>2,`y=${y}`);
});
