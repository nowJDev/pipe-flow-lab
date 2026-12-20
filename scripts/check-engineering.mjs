// 저장한 원통 시간창을 재판정하고 지정한 별도 실험 자료의 비교 가능 범위를 검사한다.
import {readFile} from 'node:fs/promises';
import {dfg} from '../src/simulation/flow/benchmarks.js';
import {dfgExperiments,replayDfg} from '../src/simulation/flow/validation.js';
import {buildReference,checkReference,compareExperiment} from '../src/simulation/flow/reference-cases.js';

import {channel} from '../src/simulation/flow/channel.js';

for(const turbulent of [false,true])for(const cells of [128,256,512]){
  const {velocity,k,omega,nut,shear,...summary}=channel({turbulent,cells});
  console.log(JSON.stringify({channel:summary}));
  if(!summary.converged)process.exitCode=1;
}

const option=name=>process.argv.find(s=>s.startsWith('--'+name+'='))?.slice(name.length+3);
const read=async path=>JSON.parse(await readFile(path,'utf8'));
const raw=await read(option('windows')??'docs/flow-detail/windows-36-55.json');
const groups=replayDfg(raw,dfg);
for(const [name,{rows,gridSeries,suiteStatus,finestStatus}] of Object.entries(groups)){
  const summary=rows.map(r=>({d:r.d,status:r.status,reason:r.reason,reasons:r.reasons,
    trials:r.trials?.map(t=>({status:t.status,errors:Object.fromEntries(t.metrics.map(m=>[m.id,m.error]))}))}));
  const convergence=Object.fromEntries(Object.entries(gridSeries).map(([id,a])=>[id,
    a.map(({grids,p,fine,consistency,reason})=>({grids,p,fine,consistency,reason}))]));
  console.log(JSON.stringify({name,suiteStatus,finestStatus,summary,convergence}));
}
const file=option('experiment'),data=file?await read(file):{};
if(file&&!['ahmed25','naca0012'].includes(data.caseId))throw Error('표준 사례 ID 필요');
for(const id of ['ahmed25','naca0012']){
  const check=checkReference(id,buildReference(id));
  const physical=data.caseId===id?compareExperiment(check,data.experiment,data.solution):compareExperiment(check);
  console.log(JSON.stringify({id,geometry:check.geometryStatus,physical}));
  if(data.caseId===id&&physical.status!=='pass')process.exitCode=1;
}

// --run은 기존 수치 기록과 섞지 않고 새 Chrome WebGPU 계산을 실행한다.
if(process.argv.includes('--run')||process.argv.includes('--gpu')){
  const {createRequire}=await import('node:module');
  const {chromium}=createRequire(import.meta.url)('playwright-core');
  const {createServer}=await import('vite');
  const server=await createServer({server:{host:'127.0.0.1',port:0,open:false}});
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
    const d=option('depth'),gridList=d?[Number(d)]:[20,40,80,160];
    if(gridList.some(x=>![20,40,80,160].includes(x)))throw Error('원통 격자는 20·40·80·160셀입니다.');
    for(const {axis,solver} of process.argv.includes('--run')?dfgExperiments():[]){
      const result=await page.evaluate(async({solver,gridList})=>{
        const {runValidation}=await import('/scripts/validate-flow.js');
        const [r]=await runValidation(['dfg'],'webgpu',undefined,{solver,gridList,profile:'precision',stopT:160,
          repeats:3,schemaVersion:'4.0'});
        return r;
      },{solver,gridList});
      console.log(JSON.stringify({axis,result}));
      if(result.suiteStatus!=='pass')process.exitCode=1;
    }
  }finally{
    await browser?.close();
    await server.close();
  }
}
