// Chrome 교대 시험의 예열과 측정 회차를 같은 열로 정리한다.
import {readFileSync} from 'node:fs';
import {readRecords} from './cup-speed.mjs';

const files=process.argv.slice(2);
if(files.length!==2)throw Error('6초 급수와 20 mL 따르기의 JSONL 두 개가 필요합니다.');
const keys=new Set(),builds=new Map();
const lines=[['action','version','pair','run','status','asset','backend','mm','ml3s','ml6s','supplySimS','fps',
  'p95Ms','firstWaterMs','first294Ms','transferBackend','initialMl','returnMs','pace','receivedMl','leaks',
  'residual','acceptedSteps','readBytes','events','waitMs','startBackend','switchMs','transferSimS','finalBMl','note']];
for(const [i,file] of files.entries()){
  for(const r of readRecords(readFileSync(file,'utf8')).values()){
    const {version,pair,run,status,asset,supply:s,transfer:t}=r;
    const action=i?'move':'fill',key=[action,version,pair,run].join('|');
    if(keys.has(key)||builds.has(version)&&builds.get(version)!==asset)throw Error('중복 회차 또는 빌드 불일치 '+key);
    keys.add(key);builds.set(version,asset);
    const counters=Object.entries(s?.attempts??{}).filter(([k])=>k.startsWith('supply/')).map(([,v])=>v);
    const sum=k=>counters.length?counters.reduce((n,x)=>n+(x[k]??0),0):null;
    const totals=(i?t:s)?.totals;
    const change=t?.switches?.[0];
    const note=change?.reason??(i&&status!=='ok'?r.transferConfig?.reason?.split(' · 비교 초기')[0]:null);
    lines.push([action,version,pair,run,status,asset,s?.backend,r.config?.mm,s?.ml3s,i?null:s?.ml,s?.simS,
      s?.display?.fps,s?.display?.p95,s?.firstWaterMs,s?.first294Ms,t?.backend,t?.startMl,t?.returnMs,
      t?.pace,r.received,totals?.leaks,totals?.residual,sum('accepted'),sum('bytes'),sum('events'),sum('wait'),
      r.transferConfig?.backend,change?.stepMs,t?.simS,t?.totals?.b,note]);
  }
}
for(const row of lines)console.log(row.map(x=>{
  if(typeof x==='number')return +x.toFixed(6);
  if(x!=null&&/[,\r\n"]/.test(x))throw Error('CSV 값 오류');
  return x;
}).join(','));
