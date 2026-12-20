// 저장한 원통 시간창을 재판정하고 지정한 별도 실험 자료의 비교 가능 범위를 검사한다.
import {readFile} from 'node:fs/promises';
import {dfg} from '../src/simulation/flow/benchmarks.js';
import {auditDfgGrade,dfgExperiments,dfgGrades,replayDfg,regradeDfg} from '../src/simulation/flow/validation.js';
import {buildReference,checkReference,compareExperiment,compareExperimentSeries} from '../src/simulation/flow/reference-cases.js';

import {channel} from '../src/simulation/flow/channel.js';

const option=name=>process.argv.find(s=>s.startsWith('--'+name+'='))?.slice(name.length+3);
const strict=process.argv.includes('--strict'),run=process.argv.includes('--run'),gpu=process.argv.includes('--gpu');
const file=option('experiment'),axisFilter=option('axis');
if(file==='')throw Error('실험 파일 경로가 필요합니다.');
if(!run&&['depth','profile','axis'].some(name=>option(name)!==undefined))throw Error('원통 해석 조건에는 --run이 필요합니다.');
const grades=run?dfgGrades(option('profile'),option('depth')===undefined?undefined:Number(option('depth'))):[];
const experiments=run?dfgExperiments({extended:true}).filter(({axis})=>axisFilter===undefined||(axis??'base')===axisFilter):[];
if(run&&!experiments.length)throw Error('원통 시험 축 오류');
const replayRequired=option('windows')!==undefined||!run&&!gpu&&!file;
const required={channel:true,channelGpu:run||gpu,replay:replayRequired,geometry:true,experiment:file??null,
  newDfg:grades.flatMap(g=>experiments.map(e=>({...g,axis:e.axis??'base',solver:e.solver,repeats:3,stopT:160})))};
console.log(JSON.stringify({strict,required}));

for(const turbulent of [false,true])for(const cells of [128,256,512]){
  const {velocity,k,omega,nut,shear,...summary}=channel({turbulent,cells});
  console.log(JSON.stringify({channel:summary}));
  if(!summary.converged)process.exitCode=1;
}

const read=async path=>JSON.parse(await readFile(path,'utf8'));
const raw=await read(option('windows')??'docs/flow-detail/windows-36-55.json');
const groups=replayDfg(raw,dfg);
for(const [name,{rows,gridSeries,suiteStatus,finestStatus}] of Object.entries(groups)){
  const summary=rows.map(r=>({d:r.d,status:r.status,reason:r.reason,reasons:r.reasons,
    trials:r.trials?.map(t=>({status:t.status,errors:Object.fromEntries(t.metrics.map(m=>[m.id,m.error]))}))}));
  const convergence=Object.fromEntries(Object.entries(gridSeries).map(([id,a])=>[id,
    a.map(({grids,p,fine,consistency,reason})=>({grids,p,fine,consistency,reason}))]));
  console.log(JSON.stringify({name,suiteStatus,finestStatus,summary,convergence}));
  if(strict&&replayRequired&&suiteStatus!=='pass')process.exitCode=1;
}
const data=file?await read(file):{};
if(file&&!['ahmed25','naca0012'].includes(data.caseId))throw Error('표준 사례 ID 필요');
for(const id of ['ahmed25','naca0012']){
  const check=checkReference(id,buildReference(id));
  const physical=data.caseId!==id?compareExperiment(check):data.series!==undefined?
    compareExperimentSeries(check,data.experiment,data.series):compareExperiment(check,data.experiment,data.solution);
  console.log(JSON.stringify({id,geometry:check.geometryStatus,physical}));
  if(strict&&check.geometryStatus!=='pass'||data.caseId===id&&(physical.status!=='pass'||strict&&physical.physicalStatus!=='pass'))process.exitCode=1;
}

// --run은 기존 수치 기록과 섞지 않고 새 Chrome WebGPU 계산을 실행한다.
if(run||gpu){
  const {createRequire}=await import('node:module');
  const {chromium}=createRequire(import.meta.url)('playwright-core');
  const {createServer}=await import('vite');
  const server=await createServer({server:{host:'127.0.0.1',port:0,open:false,hmr:false}});
  let browser;
  try{
    await server.listen();
    browser=await chromium.launch({channel:'chrome',headless:true});
    const page=await browser.newPage();
    await page.goto(server.resolvedUrls.local[0]);
    const channelAudit=await page.evaluate(async()=>{
      const {channel,verifyChannelGPU}=await import('/src/simulation/flow/channel.js');
      const device=await (await navigator.gpu?.requestAdapter())?.requestDevice();
      try{return await verifyChannelGPU(device,channel({cells:512}));}
      finally{device?.destroy();}
    });
    console.log(JSON.stringify({channelAudit}));
    if(channelAudit.status!=='pass')process.exitCode=1;
    for(const {profile,gridList,axis,solver} of required.newDfg){
      const result=await page.evaluate(async({solver,gridList,profile})=>{
        const {runValidation}=await import('/scripts/validate-flow.js');
        const [r]=await runValidation(['dfg'],'webgpu',undefined,{solver,gridList,profile,stopT:160,
          repeats:3,schemaVersion:'4.0'});
        return r;
      },{solver,gridList,profile});
      const checked=gridList.every((d,i)=>{
        const row=result.rows?.[i];
        return row?.d===d&&row.trials?.length===3&&row.trials.every((t,j)=>
          t.trial===j+1&&t.d===d&&t.applied?.backend==='webgpu'&&t.applied.profile===profile&&
          t.applied.stopT===160&&Object.entries(solver).every(([key,value])=>t.applied[key]===value)&&
          regradeDfg(t,dfg,profile).status==='pass');
      });
      const fullGrade=gridList.length===dfgGrades(profile)[0].gridList.length;
      const audit=auditDfgGrade(result.rows??[],profile,solver,dfg);
      console.log(JSON.stringify({axis,profile,checked,fullGrade,audit,result}));
      if(result.suiteStatus!=='pass'||!checked||fullGrade&&audit.status!=='pass')process.exitCode=1;
    }
  }finally{
    await browser?.close();
    await server.close();
  }
}
