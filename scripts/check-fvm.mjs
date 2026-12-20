// 순차적 3차원 연구 실행에서 CPU와 혼합 WebGPU 결과 및 미비한 표준 형상 자료를 기록한다.
import {readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {boxMesh,readMesh} from '../src/simulation/flow/fvm-mesh.js';
import {solveFvm,criteria,manufacturedError} from '../src/simulation/flow/fvm.js';
import {channel,initialFields} from '../src/simulation/flow/channel.js';
import {buildReference,checkReference,standardConditions,compareExperimentSeries,probeSolution} from '../src/simulation/flow/reference-cases.js';

const flag=name=>process.argv.includes('--'+name);
const option=name=>process.argv.find(s=>s.startsWith('--'+name+'='))?.slice(name.length+3);
const conditions={densityKgM3:1,nuM2S:.01,speedMs:.1,lengthM:1,areaM2:1,pressurePa:0,
  turbulenceIntensity:.03,turbulenceLengthM:.1,yawDeg:0,groundMs:0,wheelRadS:0,
  transition:'fully-turbulent',wall:'resolved'};
const runId=(option('mesh')?'P77-':flag('resident-channel')||flag('gpu-correction')?'P75-':flag('mg')||flag('profile')||flag('periodic')?'P74-':'P37-')+randomUUID(),rows=[];
const tolerance=1e-4;
const analysis=channel({turbulent:false,cells:128});
const manufactured=[4,8,16].map(n=>({n,error:manufacturedError(n)}));
const ok=analysis.converged&&manufactured.slice(1).every(({error},i)=>manufactured[i].error/error>3.9);
if(!ok)process.exitCode=1;
const report={runId,criteria,tolerance,manufactured,analytical:{converged:analysis.converged,
  velocityError:analysis.velocityError,balance:analysis.balance},rows};
console.log(JSON.stringify(report));

function record(result,backend){
  const {cells,faces,...data}=result;
  const maxVelocity=cells&&[0,1,2].map(d=>cells.reduce((v,a)=>Math.max(v,Math.abs(a.u[d])),0));
  return {...data,backend,maxVelocity,massFlux:faces?.map(f=>f.massFlux)};
}

function compare(cpu,gpu){
  if(gpu.numericalStatus==='incomparable')return {status:'incomparable',reason:gpu.reason};
  const peak=a=>a.reduce((v,x)=>Math.max(v,Math.abs(x)),0);
  const errors={};
  for(const key of ['massFlux','wallShearPa','yPlus']){
    const reference=cpu[key];
    errors[key]=peak(reference.map((x,i)=>x-gpu[key][i]))/Math.max(1e-20,peak(reference));
  }
  for(const key of ['Cd','Cl'])errors[key]=Math.abs(cpu.loads[key]-gpu.loads[key]);
  const stable=[cpu,gpu].every(r=>r.numericalStatus==='pass');
  return {status:stable&&Object.values(errors).every(x=>x<=tolerance)?'pass':'fail',errors};
}

let browser,server,page;
async function run(mesh,c,options={}){
  if(flag('mg'))Object.assign(options,{pressure:'multigrid',mg:{smoother:flag('point')?'point':'line'}});
  if(flag('second-order'))options.secondOrder=true;
  if(flag('adaptive'))options.adaptive=true;
  const start=performance.now();
  const solution=solveFvm(mesh,c,options);
  const cpu=record(solution,'cpu-f64');
  cpu.totalMs=performance.now()-start;
  const row={id:runId+'-'+(rows.length+1),meshId:mesh.meshId,geometryId:mesh.geometryId,
    expectedBytes:mesh.expectedBytes,options,cpu};
  if(page){
    const {result,adapter}=await page.evaluate(data=>new Promise((resolve,reject)=>{
      const worker=new Worker('/src/simulation/flow/fvm.worker.js',{type:'module'});
      worker.onmessage=e=>{worker.terminate();resolve(e.data);};
      worker.onerror=e=>{worker.terminate();reject(Error(e.message));};
      worker.postMessage(data);
    }),{mesh,conditions:c,options:{...options,gpuCorrection:flag('gpu-correction'),residentChannel:flag('resident-channel')&&options.turbulent===false}});
    row.gpu=record(result,result.execution?.backend==='resident-channel'?'resident-channel-f32':'hybrid-webgpu-f32');
    row.adapter=adapter;
    row.comparison=compare(cpu,row.gpu);
  }
  rows.push(row);
  const status=row.comparison?.status??cpu.numericalStatus;
  if(flag('strict')&&status!=='pass')process.exitCode=1;
  console.log(JSON.stringify({meshId:row.meshId,cpu:cpu.numericalStatus,steps:cpu.history.length,
    pressure:cpu.history[0].pressure,boundary:cpu.boundary,totalMs:cpu.totalMs,
    last:cpu.history.at(-1),stopped:cpu.stopped,maxYPlus:cpu.yPlus.reduce((x,y)=>Math.max(x,y),0),bulkMs:cpu.bulkMs,loads:cpu.loads,
    gpu:row.gpu?.numericalStatus,execution:row.gpu?.execution,gpuSteps:row.gpu?.history?.length,comparison:row.comparison,adapter:row.adapter}));
  return solution;
}

try{
  if(flag('gpu')){
    const {chromium}=createRequire(import.meta.url)('playwright-core');
    const {createServer}=await import('vite');
    server=await createServer({server:{host:'127.0.0.1',port:0,open:false,hmr:false}});
    await server.listen();
    browser=await chromium.launch({channel:'chrome',headless:true});
    page=await browser.newPage();
    report.chrome=browser.version();
    await page.goto(server.resolvedUrls.local[0]);
  }
  for(const test of ['laminar','plate','sides','channel']){
    const plane=test==='plate'||test==='sides',geometryId=plane?'plate':'channel';
    const c=plane?conditions:{...conditions,inletPressurePa:.012};
    for(const n of test==='sides'?[6]:plane?[8,12]:[4,8]){
      let mesh=boxMesh({geometryId,counts:[4,n,test==='sides'?6:2],size:[1,1,1]});
      if(test==='sides'){
        mesh.patches.side={type:'wall',load:true};
        mesh.meshId+='-sides';
        mesh=readMesh(mesh,{geometryId});
      }
      await run(mesh,c,{turbulent:test!=='laminar'});
    }
  }
  if(flag('retau')){
    const ref=channel({cells:96,reTau:180});
    const mesh=boxMesh({geometryId:'channel',counts:[2,192,2],size:[.01,.02,.01]});
    await run(mesh,{...conditions,densityKgM3:1.2,nuM2S:ref.nu,speedMs:ref.bulkMs,lengthM:.02,
      areaM2:.0001,inletPressurePa:flag('periodic')?undefined:ref.gradientPaM*.01,turbulenceLengthM:.001},
      {iterations:Number(option('iterations')??128),coupledLines:flag('coupled-lines'),
        periodic:flag('periodic')?{gradientPaM:ref.gradientPaM}:undefined,
        initial:flag('profile')?initialFields(mesh,{...ref,periodic:flag('periodic')}):undefined});
  }
  const local=option('mesh');
  if(local){
    const data=JSON.parse(await readFile(local,'utf8'));
    const check=checkReference(data.caseId,buildReference(data.caseId));
    const c=standardConditions(check.reference,data.conditions);
    const series=[];
    try{
      for(const raw of data.meshes??[data.mesh]){
        const mesh=readMesh(raw,{geometryId:check.reference.geometryId,lengthM:c.lengthM,
          nonOrthogonal:flag('non-orthogonal')});
        const result=await run(mesh,c);
        if(data.experiment){
          const row=probeSolution(check,data.experiment.registration.samples,result);
          row.compressibilityRequired=data.compressibilityRequired;
          series.push(row);
        }
      }
      report.standard=compareExperimentSeries(check,data.experiment,series);
    }catch(e){
      report.standard={status:'incomparable',reason:e.message};
      process.exitCode=1;
    }
    console.log(JSON.stringify(report.standard));
    if(flag('strict')&&report.standard.physicalStatus!=='pass')process.exitCode=1;
  }else{
    report.standard={status:'incomparable',reason:'독립 체적 격자 및 실험별 격자 계열 없음'};
    console.log(JSON.stringify(report.standard));
    if(flag('strict'))process.exitCode=1;
  }
  if(option('out'))await writeFile(option('out'),JSON.stringify(report)+'\n','utf8');
}finally{
  await browser?.close();
  await server?.close();
}
