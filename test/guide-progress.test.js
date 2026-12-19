// 알고리즘 해설의 도식 강조와 늦은 작업·필드·검증 결과 폐기를 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { projectProgress, accept } from '../src/guide/progress.js';

test('장치 복구 후 이전 작업의 수렴을 버리고 한도 도달을 별도로 표시한다', () => {
  const state = {};
  const send = (kind,jobId,data) => accept(state,{channel:'flow',kind,jobId,...data});
  send('start',1);
  send('selected',1,{backend:'webgpu'});
  send('progress',1,{stage:'running',steps:30});
  assert.ok(projectProgress(state)[0].active.includes('FLoop'));
  send('start',2,{recovery:'GPU 중단'});
  send('selected',2,{backend:'cpu'});
  send('flowSnapshot',1,{stage:'converged'});
  assert.ok(!projectProgress(state)[0].active.includes('FDone'));
  send('flowSnapshot',2,{stage:'limit'});
  const [flow,device]=projectProgress(state);
  assert.ok(flow.active.includes('FLimit'));
  assert.ok(device.active.includes('DCpu'));
  assert.ok(device.completed.includes('DRetry'));
  for (const d of [flow,device]) {
    const ids = [...d.active,...d.completed,...d.skipped];
    assert.equal(ids.length,new Set(ids).size);
  }
});
test('재클릭한 배관에서 이전 완료와 숨은 필드가 현재 값을 덮지 않는다', () => {
  const state = {};
  const pipe = { channel:'pipe',jobId:1,field:'temperature',revision:2,source:{},settings:{mode:'local'},running:true,lengthM:3 };
  accept(state,{...pipe,kind:'setSource'});
  accept(state,{...pipe,kind:'pipeSnapshot',revision:1,done:true});
  accept(state,{...pipe,field:'pressureDemo',kind:'pipeSnapshot',done:true});
  assert.ok(projectProgress(state)[0].active.includes('PLocal'));
  accept(state,{...pipe,kind:'setRunning',running:false});
  assert.ok(projectProgress(state)[0].active.includes('PPause'));
});
test('검증 중단 후 도착한 결과를 거른다', () => {
  const state = {};
  for (const kind of ['validate','cancel','validationResult']) accept(state,{channel:'check',kind,jobId:1});
  assert.equal(state.check.kind,'cancel');
});
