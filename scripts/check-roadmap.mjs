// 저장한 시험 행을 다시 계산해 누락, 수치 미달, 비교 불가를 구별한다.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {transferMatrix} from './check-liquid-gallery.mjs';
import {dfg} from '../src/simulation/flow/benchmarks.js';
import {replayDfg} from '../src/simulation/flow/validation.js';
import {auditRuns} from './roadmap-audit.js';
import {policyRows,policyPassed,policyGroup} from './flow-policy-record.js';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {buildReference,checkReference,compareExperiment} from '../src/simulation/flow/reference-cases.js';

const status=ok=>ok?'pass':'fail';
const missing=reason=>({status:'incomparable',reason});
const median=values=>{
  const a=values.slice().sort((x,y)=>x-y),n=a.length;
  return n?(a[(n-1)>>1]+a[n>>1])/2:null;
};
export function supplyReport({mm,device,rows}){
  const real=rows.filter(r=>r.kind==='real'&&r.index>0),sim=rows.filter(r=>r.kind==='sim'&&r.index>0);
  const ml=r=>r.created*mm**3/1000;
  const worker=rows[0]?.request?.worker;
  const same=r=>{
    const c=r.request;
    return !!worker&&c?.worker===worker&&c.device===device&&c.rate===50&&c.fill===0&&
      c.height===.17&&c.nozzle===-.08&&c.seed===17&&c.capacity===(mm===5?3000:5000)&&
      c.reuseSteps===true&&!c.indirect&&!c.stableCells&&r.mode===(mm===5?'realtime':'precision');
  };
  const safe=r=>same(r)&&r.safe===true&&r.backend?.startsWith('WebGPU')&&r.mm===mm&&Number.isInteger(r.created)&&
    r.created>=0&&Number.isFinite(r.time)&&r.time>0&&r.time<=6&&Number.isFinite(r.remainder)&&Number.isFinite(r.ml)&&r.remainder>=0&&r.remainder<mm**3/1000&&
    Math.abs(ml(r)-r.ml)<1e-8&&Math.abs(ml(r)+r.remainder-r.time*50)<1e-7;
  const success=r=>safe(r)&&r.elapsedMs>=0&&r.elapsedMs<=6000&&
    Math.abs(r.timeline?.cumulativeMl?.[5]-ml(r))<1e-8&&ml(r)>=294&&ml(r)<=306&&r.time>=5.88&&
    Number.isFinite(r.display?.fps)&&r.display.fps>=30&&r.display.p95>0&&r.display.p95<=1000/30;
  const passed=real.filter(success).length;
  const complete=[real,sim].every(list=>list.map(x=>x.index).join(',')==='1,2,3,4,5');
  const audit=rows.filter(r=>r.kind==='audit'),full=rows.filter(r=>r.kind==='audit6');
  if(!complete||audit.length!==2||full.length!==1||rows.length!==15||
      !['real','sim'].every(k=>rows.filter(r=>r.index===0&&r.kind===k).length===1))return {...missing('필수 회차 누락'),passed};
  if(!rows.every(same)||rows.some(r=>r.kind!=='audit'&&!r.adaptive))return {...missing('실험 조건 또는 코드 변경'),passed};
  const [a,b]=audit;
  const auditOK=a.adaptive&&!b.adaptive&&audit.every(r=>safe(r)&&r.time===.25&&r.leaks===0&&Number.isFinite(r.level)&&Number.isFinite(r.peak))&&
    Math.abs(a.level-b.level)<=mm/2000&&a.peak-b.peak<=.005&&safe(full[0])&&full[0].leaks===0&&full[0].time===6;
  const simulated=sim.filter(r=>safe(r)&&r.time===6&&r.created===Math.floor(300000/mm**3)).length;
  return {passed,simulated,auditOK,medianMl:median(real.map(ml)),progress:median(real.map(r=>r.time/6)),
    fps:median(real.map(r=>r.display?.fps)),p95:median(real.map(r=>r.display?.p95)),
    status:status(rows.every(safe)&&passed>=3&&simulated===5&&auditOK)};
}

export function transferReport({rows,mm,fill}){
  const counts={unavailable:0,rejected:0,untested:0,failed:0,passed:0},efficiency=[];
  if(rows.length!==784||new Set(rows.map(r=>r.a+'/'+r.b)).size!==784)return missing('784쌍 필요');
  const expected=transferMatrix({mm,fill,limit:0}).rows;
  for(const [i,r] of rows.entries()){
    const base=expected[i];
    if(r.a!==base.a||r.b!==base.b||(base.status==='untested'?!['untested','failed','passed'].includes(r.status):base.status!==r.status))return missing('용기 또는 사전 분류 불일치');
    if(i!==r.id||!Object.hasOwn(counts,r.status))return missing('분류 오류');
    counts[r.status]++;
    if(r.initialMl>0&&Number.isFinite(r.receivedMl))efficiency.push(r.receivedMl/r.initialMl);
    const amounts=[r.receivedMl,r.remainingMl,r.airMl,r.trayMl];
    if(r.status==='passed'&&(r.passed!==true||r.reason||!(r.transferMl>0&&r.time>0&&r.time<=9&&r.steps>0)||
      !amounts.every(n=>Number.isFinite(n)&&n>=0)||Math.abs(amounts.reduce((x,y)=>x+y)-r.initialMl)>1e-7||
      !(r.initialMl>0&&r.receivedMl>0)||!r.returned||r.residual!==0||r.leaks!==0))
      return missing('통과 근거 불일치');
  }
  const n=counts.passed+counts.failed+counts.untested;
  return {counts,n,median:median(efficiency),measured:efficiency.length,
    status:counts.untested||!n?'incomparable':status(counts.passed>=Math.ceil(.95*n))};
}
export const auditRoadmap=(manifest,policyEvidence)=>auditRuns(manifest,supplyReport,transferReport,policyEvidence);

async function replayPolicyFile(path){
  const groups=[];
  let key,rows=[];
  function flush(){
    if(rows.length)groups.push(policyGroup(rows));
    rows=[];
  }
  for await(const line of createInterface({input:createReadStream(path),crlfDelay:Infinity})){
    const r=JSON.parse(line),group=r.modelId+'/'+r.airFromDeg;
    if(key!==group){flush();key=group;}
    rows.push(r);
    if(rows.length>36)throw Error('정책별 반복 수 초과');
  }
  flush();
  return groups;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const read=async path=>JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
  const option=name=>process.argv.find(a=>a.startsWith('--'+name+'='))?.slice(name.length+3);
  if(option('audit')!==undefined){
    const manifest=await read(option('audit'));
    const evidence=option('policies')?await replayPolicyFile(option('policies')):undefined;
    const result=auditRoadmap(manifest,evidence);
    console.log(JSON.stringify(result,null,2));
    if(process.argv.includes('--strict')&&result.status!=='pass')process.exitCode=1;
  }else{
  const dir='docs/roadmap/',results={};
  const series=await read(option('supply')??dir+'supply-19.json');
  for(const mm of [5,4])for(const device of ['resident','auto']){
    const list=series.filter(x=>x.mm===mm&&x.device===device);
    results['P19/'+mm+'/'+device]=list.length===1?supplyReport(list[0]):missing('계열 누락 또는 중복');
  }
  for(const mm of [5,4])for(const fill of [1,10]){
    const file=dir+'transfer-'+mm+'-'+fill+'.json';
    try{
      const run=await read(file);
      results['P30/'+mm+'/'+fill]=run.mm===mm&&run.fill===fill?transferReport(run):missing('실험 조건 불일치');
    }catch(e){
      if(e.code!=='ENOENT')throw e;
      results['P30/'+mm+'/'+fill]=missing('실행 자료 없음');
    }
  }
  const policies=option('policies');
  for(const model of ['car','plane'])for(const angle of [45,270]){
    const rows=[];
    if(policies)for await(const line of createInterface({input:createReadStream(policies),crlfDelay:Infinity})){
      const row=JSON.parse(line);
      if(row.modelId===model&&row.airFromDeg===angle)rows.push(row);
      if(rows.length>36)throw Error('정책별 반복 수 초과');
    }
    const wall=policyRows(rows);
    results['P31/'+model+'/'+angle]=wall.status==='diagnostic'?{
      status:status(policyPassed(wall)),coverage:wall.coverage,effects:wall.effects}:missing(wall.reason);
  }
  const raw=await read('docs/flow-detail/windows-36-55.json');
  for(const [key,g] of Object.entries(replayDfg(raw,dfg)))
    results['P35/'+key]={status:g.suiteStatus,finest:g.finestStatus};
  for(const id of ['ahmed25','naca0012']){
    const data=option(id)?await read(option(id)):{};
    const check=checkReference(id,buildReference(id));
    results['P38/'+id]=data.caseId===id?compareExperiment(check,data.experiment,data.solution):missing('독립 실험 자료 없음');
  }
  console.log(JSON.stringify(results,null,2));
  if(process.argv.includes('--strict')&&Object.values(results).some(r=>r.status!=='pass'))process.exitCode=1;
  }
}
