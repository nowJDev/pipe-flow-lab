// 액체 유동 44단계의 수치와 실행 경계를 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {journal,retain,restore,frameQueue,confirmReplay,acceptedIndex} from '../src/simulation/liquid/gpu/resume.js';
test('예약 중 예산이 소진된 묶음은 실제 실행한 마지막 위치 버퍼를 쓴다',()=>{
  assert.equal(acceptedIndex(0,1),1);assert.equal(acceptedIndex(1,3),0);assert.equal(acceptedIndex(1,2),1);
});
test('오래된 복구점 이후의 입력도 유실하지 않고 복구한다',()=>{
  const log=journal(1);retain(log,{step:0,lastSeq:0});
  log.entries.push({dt:1});retain(log,{step:1,lastSeq:0});
  log.entries.push({dt:1});log.slots.at(-1).complete=false;
  assert.equal(restore(log,1,null,s=>s.step++).step,2);
  assert.equal(restore(log,2),null);
});
test('표시 슬롯은 응답까지 보존하고 가장 최근 대기 요청만 그린다',async()=>{
  const queue=frameQueue(),delays=[],views=[];
  const draw=x=>queue.request(i=>{views.push([x,i]);return new Promise(resolve=>delays.push(resolve));});
  draw(1);draw(2);draw(3);draw(4);
  assert.deepEqual(views,[[1,0],[2,1]]);
  delays[0]();await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(views.at(-1),[4,0]);
  queue.close();draw(5);assert.equal(views.length,3);
});
test('승인한 ID와 시간, 배수 수를 비교한다',()=>{
  const s={step:3,time:1,created:1,drained:0,n:1,id:[8],remainder:.01,inv:{counts:[1,0,0,0],events:[]}};
  assert.doesNotThrow(()=>confirmReplay(s,s));
  for(const x of [{step:4},{id:[9]},{remainder:0},{drained:1}])assert.throws(()=>confirmReplay(s,{...s,...x}));
});
test('같은 재고라도 과거 누계나 개별 출구 방향이 다르면 재생을 거절한다',()=>{
  const s={time:1,n:0,id:[],inv:{counts:[0,0,0,0],events:[],transfer:2,returned:0,
    flux:{rim:{positive:.125,negative:0}},paths:new Map([[3,['rim+']]])}};
  for(const changes of [{transfer:1},{flux:{rim:{positive:0,negative:.125}}},{paths:new Map([[4,['rim+']]])}]){
    assert.throws(()=>confirmReplay(s,{...s,inv:{...s.inv,...changes}}));
  }
});
test('두 번째 복구점이 손상돼도 그 경계에서 통과 이력을 다시 시작한다',()=>{
  const log=journal(1);
  retain(log,{inv:{paths:new Map([[5,['port']]])}});
  log.entries.push({clearPaths:true});
  retain(log,{inv:{paths:new Map()}});
  log.slots.at(-1).complete=false;
  assert.equal(restore(log,1,null,()=>{}).inv.paths.size,0);
});
