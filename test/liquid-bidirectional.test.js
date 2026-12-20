// 같은 용기 조합에서도 좌우 배치와 실제 급수량에 따라 달라지는 도착량을 검사한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

function run(pattern,volumes,direction){
  const script=fileURLToPath(new URL('../scripts/check-pour-pairs.mjs',import.meta.url));
  const output=execFileSync(process.execPath,[script,pattern,volumes,direction,'2'],{encoding:'utf8',stdio:'pipe'});
  return output.trim().split('\n').map(JSON.parse);
}

test('주전자·머그컵·비커의 역방향 급수 후 실제 이송과 복귀',()=>{
  const rows=run('^(teapot/(glass|paper|beaker)|mug/bottle|beaker/mug)$','1','reverse');
  assert.equal(rows.length,5);
  for(const row of rows){
    assert.equal(row.from,1);
    assert.equal(row.status,'full');
    assert.equal(row.returned,true);
    assert.equal(row.received,row.created);
    assert.equal(row.remaining+row.tray+row.air,0);
  }
});

test('좁은 페트병 양방향 이송은 소량과 연속 급수 모두 입자 수지를 보존한다',()=>{
  const rows=run('^glass/bottle$','1,20','both');
  assert.deepEqual(rows.map(t=>[t.from,t.ml]).sort(),[[0,1],[0,20],[1,1],[1,20]]);
  for(const r of rows){
    assert.equal(r.status,'full');
    assert.ok(Math.abs(r.created+r.remainder-r.ml)<1e-7);
    assert.equal(r.received,r.created);
    assert.equal(r.leaks+r.residual,0);
  }
});

test('소량 역이송에서 분산되는 입자와 나선형 목의 잔량을 모두 검사한다',()=>{
  const rows=run('^(horn/paper|heart/beaker|dragon/wine|spiral/spiral)$','0.5','both');
  assert.equal(rows.length,8);
  for(const row of rows){
    assert.equal(row.status,'full');
    assert.equal(row.received,row.created);
    assert.ok(row.seconds<=9);
  }
});

test('도착했다가 출발 컵으로 튄 입자는 누적 유량에서 반대 방향을 뺀다',()=>{
  const [row]=run('^pythagoras/mug$','2','reverse');
  assert.equal(row.status,'full');
  assert.ok(Math.abs(row.transfer-row.reverse-row.received)<1e-7);
  assert.equal(row.received,row.created);
});

test('머그컵 손잡이 쪽으로 새던 5.5 mL를 페트병으로 좌우 모두 전량 옮긴다',()=>{
  const rows=run('^mug/bottle$','5.5','both');
  assert.deepEqual(rows.map(r=>r.from).sort(),[0,1]);
  for(const r of rows){
    assert.equal(r.status,'full');
    assert.ok(Math.abs(r.received-5.5)<1e-7);
    assert.equal(r.remaining+r.tray+r.air,0);
  }
});
