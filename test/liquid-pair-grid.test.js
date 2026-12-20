// 수량·방향·용기 조합을 빠짐없이 실행하고 중복 결과를 거부하는지 검사한다.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {grid,account,grade} from '../scripts/liquid-grid.mjs';

test('28종 10수량 양방향 키는 유일하고 중단 지점에서 재개한다',()=>{
  const jobs=grid();
  assert.equal(jobs.length,15680);
  const done=jobs.map(([a,b,from,ml])=>({a,b,from,ml,status:'full'}));
  assert.equal(account(jobs,done).pending.length,0);
  assert.equal(account(jobs,done.slice(1)).pending.length,1);
  assert.throws(()=>account(jobs,[done[0],done[0]]),/중복/);
  assert.throws(()=>account(jobs,[{...done[0],ml:7}]),/범위/);
});
test('이월, 순이송 부족과 후속 정지를 구분한다',()=>{
  const row={status:'full',created:.448,ml:.5,arrived:.448,supplied:.448,transfer:.448,reverse:0,returned:true};
  assert.equal(grade(row).generation,.896);
  assert.equal(grade(row).arrival,1);
  assert.equal(grade({...row,late:true}).status,'error');
  assert.equal(grade({...row,status:'partial',arrived:.445}).status,'near');
  assert.equal(grade({...row,status:'partial',arrived:.2}).status,'partial');
});
