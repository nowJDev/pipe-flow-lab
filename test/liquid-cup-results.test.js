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
function validateWindows(rows){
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
  return slow;
}
test('784쌍의 두 버전 속도와 소량 이송 결과, 10% 저하 조합을 대조한다',()=>{
  const slow=validateWindows(readTable('cup-speed')),repeat=readTable('cup-speed-recheck');
  const id=r=>r.a+'/'+r.b;
  assert.deepEqual(repeat.map(id).sort(),slow.sort());
  for(const r of repeat)assert.equal(+r.below90,Number(+r.supplyRatio<.9||!!r.paceRatio&&+r.paceRatio<.9));
});

test('8~20순위 CPU 시간창은 784쌍을 측정하고 미복귀를 성공과 구분한다',()=>{
  const rows=readTable('cup-speed-8-20');
  assert.equal(validateWindows(rows).length,257);
  assert.equal(rows.filter(r=>r.next_result==='returned').length,33);
  assert.equal(rows.filter(r=>r.next_result==='cutoff').length,669);
  assert.equal(rows.filter(r=>r.next_result==='rejected').length,82);
  for(const r of rows){
    assert.equal(r.parallel,'16');
    if(r.next_result!=='rejected')assert.equal(+r.initialMl,+r.mm===4?20.032:20);
  }
});
test('8~20순위 화면 비교는 예열을 포함한 모든 교대 회차를 공개한다',()=>{
  const rows=readTable('cup-speed-ui-8-20');
  const seen=new Set();
  for(const r of rows){
    const key=[r.action,r.version,r.pair,r.run].join('/');
    assert.ok(!seen.has(key));
    seen.add(key);
    assert.ok(+r.ml3s>0);
    assert.equal(r.leaks,'0');
    assert.equal(r.residual,'0');
    if(r.action==='fill'){
      assert.ok(+r.ml6s>=+r.ml3s&&+r.fps>0&&+r.p95Ms>0);
      assert.ok(['ok','miss'].includes(r.status));
    }else if(r.status==='ok'){
      assert.ok(+r.returnMs>0&&+r.pace>0&&+r.receivedMl>=.99*r.initialMl);
      assert.equal(+r.initialMl,20);
    }else{
      assert.ok(['failure','timeout'].includes(r.status));
      assert.ok(r.note);
      assert.equal(r.receivedMl,'');
      if(r.status==='timeout')assert.equal(r.returnMs,'');
      else assert.ok(r.startBackend!==r.transferBackend&&+r.switchMs>0);
    }
  }
  assert.equal(rows.filter(r=>r.status==='timeout'||r.status==='failure').length,2);
  assert.equal(seen.size,60);
  for(const version of ['base','candidate'])for(let run=0;run<=5;run++){
    for(const pair of ['glass/beaker','glass/honeycomb','honeycomb/glass']){
      for(const action of pair==='honeycomb/glass'?['move']:['fill','move'])
        assert.ok(seen.has([action,version,pair,run].join('/')));
    }
  }
});
