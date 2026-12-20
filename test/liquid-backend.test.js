// WebGPU와 CPU 전환의 경계와 수치 동작을 검증한다.
import test from "node:test";
import assert from "node:assert/strict";
import {choose,quality} from '../src/simulation/liquid/backend.js';
import {commitStep} from '../src/simulation/liquid/checkpoint.js';
test('장치 없음과 버퍼 부족은 CPU, 빠른 GPU는 WebGPU',()=>{
 assert.equal(choose('auto',5,null).backend,'CPU');
 assert.equal(choose('auto',5,1).backend,'WebGPU');
 assert.equal(quality(2,{maxStorageBufferBindingSize:128,maxBufferSize:256}),null);
 assert.equal(quality(2.5).capacity,20000);
});
test('취소·중복 완료는 반영하지 않는다',()=>{
 const s={step:7},copy={step:8};
 assert.equal(commitStep(s,copy,7,true),false);
 assert.ok(commitStep(s,copy,7,false));
 assert.equal(commitStep(s,copy,7,false),false);
});
import {automatic} from '../src/simulation/liquid/backend.js';
test('자동 품질은 지연과 모의 시간 기준을 함께 만족해야 한다',()=>{
 const scores=[{mm:5,p95:25,ratio:1},{mm:4,p95:32,ratio:.91},{mm:2.5,p95:35,ratio:.92}];
 assert.equal(automatic(scores),4);scores[1].ratio=.89;assert.equal(automatic(scores),5);
});

import {probeDecision} from '../src/simulation/liquid/gpu/probe.js';
test('묶음 장치 선택은 수지·급수·재고·실행 속도를 각각 검사한다',()=>{
 const r={cpu:2000,cost:900,births:1,p95:33.3,ratio:.9,delta:1,valid:true};
 for(const delta of [0,1,2,572])assert.equal(probeDecision({...r,delta}).ok,delta<=1);
 for(const change of [{p95:33.4},{cost:2000},{births:0},{ratio:.89},{valid:false},{delta:NaN}])
   assert.equal(probeDecision({...r,...change}).ok,false);
});
