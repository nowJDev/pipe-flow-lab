// 공개 측정표가 방향별 모든 조합과 재검사 대상을 빠짐없이 포함하는지 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pairs,scenario} from '../scripts/cup-speed.mjs';

function readTable(name){
  const [header,...lines]=readFileSync(new URL('../docs/roadmap/'+name+'.csv',import.meta.url),'utf8').trim().split(/\r?\n/);
  const names=header.split(',');
  return lines.map(line=>{
    const fields=line.split(',');
    assert.equal(fields.length,names.length);
    return Object.fromEntries(names.map((k,i)=>[k,fields[i]]));
  });
}
test('784쌍의 두 버전 속도와 소량 이송 결과, 10% 저하 조합을 대조한다',()=>{
  const rows=readTable('cup-speed'),repeat=readTable('cup-speed-recheck');
  const id=r=>r.a+'/'+r.b;
  assert.equal(rows.length,784);
  assert.deepEqual(rows.map(id).sort(),[...pairs].sort());
  const slow=[];
  for(const r of rows){
    const kind=scenario(id(r)),move=['through','store'].includes(kind);
    assert.equal(r.scenario,kind);
    assert.equal(r.pulseStatus,move?'full':kind==='sealed'?'sealed':'drain');
    assert.equal(r.leaks,'0');assert.equal(r.residual,'0');
    assert.ok(+r.pulseSupplyMs>0&&+r.pulseMl>0);
    assert.equal(+r.pulseTransferWallMs>0,move);
    for(const name of ['base','next']){
      assert.ok(+r[name+'_ml3s']>0);
      const result=r[name+'_result'],pace=r[name+'_pace'];
      if(move){
        assert.ok(result==='returned'||result==='cutoff');
        assert.ok(+pace>0);
        assert.ok(Math.abs(pace-1000*r[name+'_transferSimS']/r[name+'_transferWallMs'])<.00001);
      }else{
        assert.equal(result,'rejected');
        assert.equal(pace,'');
      }
    }
    if(+r.next_ml3s<.9*r.base_ml3s||move&&+r.next_pace<.9*r.base_pace)slow.push(id(r));
  }
  assert.deepEqual(repeat.map(id).sort(),slow.sort());
  for(const r of repeat)assert.equal(+r.below90,Number(+r.supplyRatio<.9||!!r.paceRatio&&+r.paceRatio<.9));
});
