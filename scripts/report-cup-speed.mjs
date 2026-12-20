// 두 빌드의 Chrome CPU 시간창과 별도 소량 이송 결과를 방향별로 결합한다.
import {readFileSync} from 'node:fs';
import {pairs,scenario} from './cup-speed.mjs';

const files=process.argv.slice(2);
if(files.length!==3)throw Error('기준판, 후보판, 1 mL 이송 JSONL을 차례로 지정하세요.');
const [base,next,physical]=files.map(file=>{
  const rows=new Map();
  for(const line of readFileSync(file,'utf8').trim().split(/\r?\n/)){
    const r=JSON.parse(line),pair=r.a+'/'+r.b;
    if(rows.has(pair)||!pairs.includes(pair)||r.leaks!==0||r.residual!==0||r.error)
      throw Error(file+' 중복·수지·실행 오류 '+pair);
    rows.set(pair,r);
  }
  if(rows.size!==784)throw Error(file+' 누락된 조합');
  return rows;
});

const keys=['ml3s','supplySimS','transferSimS','transferWallMs','pace','result'];
const lines=[['a','b','scenario','mm','parallel','initialMl',
  ...['base','next'].flatMap(prefix=>keys.map(k=>prefix+'_'+k)),
  'pulseStatus','pulseMl','pulseSupplyMs','pulseTransferSimS','pulseTransferWallMs','leaks','residual']];
const parallel=base.values().next().value.parallel;
for(const pair of pairs){
  const a=base.get(pair),b=next.get(pair),c=physical.get(pair);
  const type=scenario(pair),move=['store','through'].includes(type);
  const rejection=type==='sealed'?'닫힌 용기':'비어';
  const fail=()=>{throw Error('급수·이송 조건 불일치 '+pair);};
  if(a.mm!==b.mm||a.mm!==c.mm||Math.abs(a.initial-b.initial)>1e-8||
    c.status!==(move?'full':type==='sealed'?'sealed':'drain')||!c.returned||c.started!==move||
    !(c.created>0&&c.supplyMs>0)||move&&!(c.transferMs>0&&c.seconds>0))fail();
  const samples=[a,b].flatMap(r=>{
    if(r.parallel!==parallel||r.supplyBlock||!(r.ml>0&&r.supplySim>0&&r.supplyMs>=3000)||
      r.started!==move||!Number.isFinite(r.initial)||move&&(!(r.initial>0&&r.elapsed>0&&r.transferMs>0)||r.block)||
      !move&&(!r.block.includes(rejection)||r.completed||r.elapsed!=null))fail();
    const ms=move?(r.completed?r.transferMs:6000):null;
    return [r.ml,r.supplySim,r.elapsed,ms,move?1000*r.elapsed/ms:null,
      move?r.completed?'returned':'cutoff':'rejected'];
  });
  lines.push([a.a,a.b,type,a.mm,parallel,move?a.initial:null,...samples,c.status,c.created,c.supplyMs,
    move?c.seconds:null,c.transferMs,0,0]);
}
for(const row of lines)console.log(row.map(x=>typeof x==='number'?+x.toFixed(6):x).join(','));
