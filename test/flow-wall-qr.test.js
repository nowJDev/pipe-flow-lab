// GPU QR에 보낼 표본의 크기와 CPU 복귀, 오차 점검 경계를 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { gpuQR, validWeights } from '../src/simulation/flow/wall-qr.js';
import { wallWeights } from '../src/simulation/flow/wall-pressure.js';

const points=[];
for(const x of [-1,0,1]) for(const y of [-1,0,1]) for(const z of [.3,1,2]) points.push([x,y,z]);
const row={order:2,points};

test('GPU QR 대상이 없는 경우 GPU 자원 접근 없이 표본 순서를 지킨다',async()=>{
  const result=await gpuQR(null,[null,{...row,order:1},{...row,regularization:1e-8},
    {...row,points:points.slice(0,9)},{...row,points:Array(97).fill([0,0,1])},
    {...row,points:Array(12).fill([NaN,0,1])}],0);
  assert.deepEqual(result,{weights:Array(6).fill(null),allocatedBytes:0});
});

test('한 배치의 표본 수와 GPU 예산을 할당 전에 검사한다',async()=>{
  await assert.rejects(gpuQR(null,Array(1025).fill(row),Infinity),/1024/);
  await assert.rejects(gpuQR(null,[row],1),/예산/);
  await assert.rejects(gpuQR(null,[row],NaN),/예산/);
});

test('GPU QR 복원 계수의 절편과 9개 비상수 기저를 점검한다',()=>{
  const result=Float32Array.from(wallWeights(points).weights);
  assert.ok(validWeights(points,result));
  result[0]+=.002;
  result[1]-=.002;
  assert.ok(!validWeights(points,result));
  result[1]=NaN;
  assert.ok(!validWeights(points,result));
});

test('GPU QR 계수 배열의 이웃 수가 다르면 정확한 절편도 거절한다',()=>{
  const w=wallWeights(points).weights;
  assert.equal(validWeights(points,[...w,0]),false);
});
