// 배포 Worker에 같은 입력을 순서만 바꿔 제출하고 성능과 수치 동등성을 함께 기록한다.
import {createRequire} from 'node:module';
import {readdir} from 'node:fs/promises';
import {preview} from 'vite';
import {pairedTiming,wallPolicy,wallMatch} from './flow-timing.js';
import {choices} from '../src/simulation/flow/models.js';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const quick=process.argv.includes('--quick'),series=process.argv.includes('--series');
const policies=process.argv.includes('--policies');
const wall=policies||series||process.argv.includes('--wall');
const seriesMode=process.argv.includes('--box')?'box':'tiles';
function filter(name,choices){
  const value=process.argv.find(x=>x.startsWith('--'+name+'='))?.split('=')[1];
  if(value===undefined)return choices;
  const selected=choices.filter(x=>String(x)===value);
  if(!selected.length)throw Error('허용된 '+name+' 값 · '+choices.join(', '));
  return selected;
}
const models=filter('model',['car','plane']),angles=filter('angle',[45,270]),depths=filter('depth',[64,128]);
if(policies&&(series||seriesMode!=='tiles'||depths.length<2))throw Error('정책 비교는 전체 타일 격자에서 실행하세요.');
if(series&&(quick||depths.length<2))throw Error('격자 연구는 64·128·256셀의 전체 실행이 필요합니다.');
const variants={indirect:{dispatch:'indirect'},block:{layout:'block'},small:{workgroupSize:64},
  large:{workgroupSize:256},double:{doubleRead:true},reduce:{reduceFlux:true},sparse:{sparse:true}};
const key=process.argv[2]?.startsWith('--')?'indirect':process.argv[2]??'indirect';
if(!Object.hasOwn(variants,key))throw Error('비교 항목 '+Object.keys(variants).join(', '));
const outDir=process.env.FLOW_BENCH_DIST??'dist';
const file=(await readdir(outDir+'/assets')).find(name=>/^flow\.worker-.*\.js$/.test(name));
if(!file)throw Error('npm run build로 배포본을 먼저 만드세요.');
const browser=await chromium.launch({channel:'chrome',headless:true});
let server;
try{
  server=await preview({build:{outDir},preview:{port:0,host:'127.0.0.1',open:false}});
  const page=await browser.newPage();
  await page.goto(server.resolvedUrls.local[0],{waitUntil:'networkidle'});
  if(wall){
    await page.route('**/benchmark-wall-series.js',route=>route.fulfill({
      path:'src/simulation/flow/wall-series.js',contentType:'text/javascript'}));
    await page.addScriptTag({content:'window.wallMatch='+wallMatch.toString()});
    await page.evaluate(async()=>{
      const {policyMatrix,wallSeries,wallPair}=await import('/benchmark-wall-series.js');
      Object.assign(window,{policyMatrix,wallSeries,wallPair});
      const limits=(await navigator.gpu?.requestAdapter())?.limits;
      window.limitClass=limits&&[limits.maxBufferSize,limits.maxStorageBufferBindingSize,limits.maxStorageBuffersPerShaderStage];
    });
  }
  await page.evaluate(file=>{
    const worker=new Worker('/assets/'+file,{type:'module'});
    let jobId=0,interrupted=false;
    document.addEventListener('visibilitychange',()=>{
      interrupted=true;
      worker.postMessage({jobId,type:'setVisible',visible:!document.hidden});
    });
    window.measure=spec=>new Promise(resolve=>{
      interrupted=document.hidden;
      const start=performance.now(),rows=[];
      const timer=setTimeout(()=>{
        worker.postMessage({type:'cancel',jobId});
        complete({failed:'계산 시간 한도 초과'});
      },spec.benchmarkSteps===32?90000:900000);
      const complete=row=>{
        clearTimeout(timer);
        resolve({...row,interrupted,ms:performance.now()-start});
      };
      worker.onerror=e=>complete({failed:e.message});
      worker.onmessage=({data:r})=>{
        if(r.jobId!==jobId)return;
        if(r.type==='error'||r.type==='studyRejected')return complete({failed:r.message??r.reason,rows});
        if(r.type!=='flowSnapshot'||r.steps!==spec.benchmarkSteps&&!['limit','converged'].includes(r.status))return;
        const {applied,timing,allocatedBytes,reason,blockStats,interfaceFluxError,surfaceStudy:s,allocation,surfaceMs}=r.diagnostics;
        const study=spec.surfaceMode==='wall';
        const conditionKey=study?JSON.stringify(['wall-4.0',spec.modelId,spec.airFromDeg,spec.enabledParts,
          spec.blockMode,spec.conditions,s?.sampleVersion,window.limitClass]):undefined;
        const seriesRow=study&&{d:applied.maxD,timeD:r.steps*.065/16,conditionKey,
          stable:r.status==='converged'&&!timing.interrupted&&!interrupted,...r.loads?.coefficients,samples:s?.samples};
        if(spec.study?.levels.length>1){
          const {planId}=r.diagnostics;
          const record=r.diagnostics.rows?.at(-1);
          if(!record||record.d!==applied.maxD)return;
          rows.push({...seriesRow,stable:record.stable&&!timing.interrupted&&!interrupted,
            planId,planEpoch:r.planEpoch,allocation,wallStatus:record.wallStatus,
            applied:applied.study,checked:s?.gpu?.checked,reason:s?.reason??s?.gpu?.reason,
            audited:s?.gpu?.used&&s.gpu.checked===s.valid&&s.gpu.searchMismatch===0,
            samples:s?.samples?.map(({id,partId,areaD2,side,d,valid,cp})=>({id,partId,areaD2,side,d,valid,cp}))});
          if(applied.maxD!==spec.maxD)return;
          const valid=rows.length===spec.study.levels.length&&rows.every((row,i)=>
            row.d===spec.study.levels[i]&&row.audited&&row.allocation.peakGpuBytes<=768*2**20&&
            row.allocation.hostPlanBytes<=768*2**20&&row.applied.refinement===spec.study.refinement&&
            row.applied.expand===spec.study.expand);
          return complete({failed:valid&&applied.backend==='webgpu'&&r.steps===spec.benchmarkSteps?false:
            reason||s?.gpu?.reason||'격자·장치·표본·예산 불일치',rows});
        }
        const matched=applied.backend==='webgpu'&&applied.maxD===spec.maxD&&
          ['layout','blockMode','sparse','dispatch','doubleRead','reduceFlux','workgroupSize'].every(k=>spec[k]===applied[k]);
        const exact=!study||s?.mode==='wall'&&s.samples?.length&&s.gpu?.used&&
          applied.surfaceMode==='wall'&&applied.study?.audit==='full'&&!r.planEpoch&&window.limitClass;
        complete({failed:matched&&exact?false:reason||s?.gpu?.reason||'적용 조건 불일치',steps:r.steps,
          bytes:allocation?.peakGpuBytes??allocatedBytes,blockStats,surfaceMode:applied.surfaceMode,surfaceMs,
          wall:study&&{mode:s?.mode,sampleVersion:s?.sampleVersion,samples:s?.samples,gpu:s?.gpu},
          seriesRow,key:study?JSON.stringify([conditionKey,spec.maxD,spec.variant]):undefined,
          timing,applied,status:r.status,residual:r.residual,flux:r.fluxImbalance,interfaceFluxError,
          coefficients:r.loads?.coefficients,Cp:r.Cp,valid:r.surfaceValid});
      };
      worker.postMessage({...spec,type:'start',jobId:++jobId,visible:!document.hidden});
    });
  },file);
  for(const modelId of models)for(const airFromDeg of angles)for(const maxD of policies?[quick?128:256]:series?[256]:depths){
    const base={modelId,airFromDeg,maxD,schemaVersion:'3.0',requestedGrid:'local',gridPolicy:'fixed',
      requestedGeometry:'detail',enabledParts:Object.keys(choices[modelId]),requestedBackend:'webgpu',requestedQuality:'high',
      conditions:{requestLoads:true,areaOverD2:1,momentLengthOverD:1},benchmarkSteps:quick?32:2128,
      blockMode:'tiles',dispatch:'direct',sparse:key!=='sparse',layout:'direction',workgroupSize:128,doubleRead:false,reduceFlux:false};
    if(wall)Object.assign(base,{schemaVersion:'4.0',surfaceMode:'wall',variant:key,
      study:{levels:[maxD],wallBackend:'hybrid',audit:'full',exportPairs:true}});
    if(policies){
      Object.assign(base,{reduceFlux:true,sparse:true,gridPolicy:'adaptive',seedCount:8,lineRevision:0});
      const result=await page.evaluate(async({base,quick})=>{
        const sets={A:[],B:[],C:[],D:[]},attempts=[];
        let incomplete=false;
        for(let run=1;run<=(quick?1:3);run++){
          for(const policy of ['A','B','C','D']){
            const study={...base.study,levels:quick?[64,128]:[64,128,256],expand:'CD'.includes(policy),
              refinement:'BD'.includes(policy)?'protected':'geometry'};
            const {ms,interrupted,failed,rows=[]}=await window.measure({...base,study});
            attempts.push({run,policy,ms,interrupted,failed,rows:rows.map(({samples,...r})=>({...r,count:samples?.length}))});
            if(failed||interrupted)incomplete=true;
            else sets[policy].push(rows);
          }
          if(incomplete)break;
        }
        const comparison=quick||incomplete?{status:'incomparable',reason:quick?'32스텝 수행 점검':'실행 중단 또는 적용 조건 불일치'}:
          window.policyMatrix(sets);
        return {attempts,comparison};
      },{base,quick});
      console.log(JSON.stringify({modelId,airFromDeg,quick,...result}));
      if(result.attempts.some(r=>r.failed||r.interrupted))process.exitCode=1;
      continue;
    }
    if(series){
      Object.assign(base,{blockMode:seriesMode,sparse:true,reduceFlux:true});
      const result=await page.evaluate(async base=>{
        const trials=[],attempts=[];
        for(let run=0;run<3;run++){
          const rows=[];
          trials.push(rows);
          for(const d of [64,128,256]){
            const r=await window.measure({...base,maxD:d,study:{...base.study,levels:[d]}});
            attempts.push({run,d,failed:r.failed,ms:r.ms,bytes:r.bytes,applied:r.applied,steps:r.steps,status:r.status,
              interrupted:r.interrupted,coefficients:r.coefficients,flux:r.flux,residual:r.residual,audit:r.wall?.gpu});
            if(r.failed||r.interrupted||r.steps!==2128)break;
            rows.push(r.seriesRow);
          }
          if(rows.length!==3)break;
        }
        return {attempts,study:window.wallSeries(trials)};
      },base);
      console.log(JSON.stringify({modelId,airFromDeg,seriesMode,...result}));
      continue;
    }
    const pairs=[];
    for(let index=0;index<=(quick?1:5);index++){
      const pair=await page.evaluate(async({base,change,index})=>{
        const p={index,first:index%2?'candidate':'base'};
        for(const k of index%2?['candidate','base']:['base','candidate'])
          p[k]=await window.measure(k==='base'?base:{...base,...change});
        const {base:a,candidate:b}=p;
        const same=(x,y,eps)=>Number.isFinite(x)&&Math.abs(x-y)<=eps;
        p.equal=!a.failed&&!b.failed&&!a.interrupted&&!b.interrupted&&a.status===b.status&&a.steps===b.steps&&
          a.Cp.length===b.Cp.length&&a.valid.every((v,i)=>v===b.valid[i]&&(!v||same(a.Cp[i],b.Cp[i],1e-5)))&&
          same(a.residual,b.residual,1e-6)&&same(a.flux,b.flux,1e-6)&&a.interfaceFluxError?.length>0&&
          a.interfaceFluxError.length===b.interfaceFluxError?.length&&a.interfaceFluxError.every((v,i)=>
            v.length===4&&v.every((x,k)=>same(x,b.interfaceFluxError[i][k],1e-5)))&&
          (base.benchmarkSteps===32||a.status==='converged'&&['Cd','Cl','Cs','Cm'].every(k=>same(a.coefficients?.[k],b.coefficients?.[k],1e-5)));
        if(base.surfaceMode==='wall'){
          p.wallEqual=p.equal&&window.wallMatch(a.wall,b.wall);
          if(p.wallEqual&&index>0){
            if(base.maxD===64&&index===1)window.coarse=b.seriesRow;
            if(base.maxD===128&&window.coarse){
              const proof=window.wallPair(window.coarse,b.seriesRow);
              p.proof={key:b.key,wallStatus:proof.status,loadStatus:proof.loadStatus,mae:proof.mae,reason:proof.reason};
            }
          }
        }
        for(const r of [a,b]){
          if(r.wall)r.audit={gpu:r.wall.gpu,count:r.wall.samples?.length};
          delete r.Cp;delete r.valid;delete r.wall;delete r.seriesRow;
        }
        return p;
      },{base,change:variants[key],index});
      pairs.push(pair);
      console.log(JSON.stringify({modelId,airFromDeg,maxD,key,...pair}));
      if(pair.base.failed||pair.candidate.failed)break;
    }
    const summary=pairedTiming(pairs,{wall});
    const decisions=wall&&pairs.slice(1).map(p=>wallPolicy(summary,p.proof));
    const policy=wall&&(decisions.find(d=>!d.qualified)??decisions[0]??wallPolicy(summary));
    console.log(JSON.stringify({modelId,airFromDeg,maxD,key,summary,policy}));
    if(wall&&maxD===128)await page.evaluate(()=>{delete window.coarse;});
  }
}finally{await browser.close();await server?.close();}
