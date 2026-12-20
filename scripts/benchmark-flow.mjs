// 배포 Worker에 같은 입력을 순서만 바꿔 제출하고 성능과 수치 동등성을 함께 기록한다.
import {createRequire} from 'node:module';
import {open,readdir} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {authorizeWallTiming,budgetRetry,policyPassed,policyRows,policyGroup,fullPolicyReport} from './flow-policy-record.js';
import {preview} from 'vite';
import {pairedTiming,wallPolicy,wallMatch} from './flow-timing.js';
import {choices} from '../src/simulation/flow/models.js';

const pathOption=name=>process.argv.find(v=>v.startsWith('--'+name+'='))?.slice(name.length+3);
const raw=pathOption('raw'),replay=pathOption('replay'),proof=pathOption('proof');
const quick=process.argv.includes('--quick'),series=process.argv.includes('--series');
const strict=process.argv.includes('--strict');
const policies=process.argv.includes('--policies');
const wall=policies||series||process.argv.includes('--wall');
const radius=process.argv.find(x=>x.startsWith('--support='))?.split('=')[1];
const supports={base:{},expand:{expand:true},physical:{support:'physical',radiusOverD:.025},
  directional:{support:'physical',radiusOverD:.025,tangentOverD:.02}};
if(radius!==undefined&&(!wall||policies||!Object.hasOwn(supports,radius)))throw Error('벽면 반경 후보 오류');
const owned=process.argv.includes('--owned');
const shiftCells=Number(process.argv.find(x=>x.startsWith('--shift='))?.split('=')[1]??0);
if(![0,.25,.5].includes(shiftCells)||owned&&(!series||process.argv.includes('--box')))throw Error('벽 정련 조건 오류');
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
const variants={active:{activeList:true},sum:{compensated:true},exchange:{fluxVariant:'reference'},indirect:{dispatch:'indirect'},block:{layout:'block'},small:{workgroupSize:64},
  large:{workgroupSize:256},double:{doubleRead:true},reduce:{reduceFlux:true},sparse:{sparse:true}};
const key=process.argv[2]?.startsWith('--')?'indirect':process.argv[2]??'indirect';
if(!Object.hasOwn(variants,key))throw Error('비교 항목 '+Object.keys(variants).join(', '));
if((raw||replay)&&!policies||raw&&replay||quick&&replay||raw===''||replay==='')throw Error('정책 원자료 경로 오류');
if(proof===''||proof&&(!wall||series||policies||quick))throw Error('성능 판정 근거 경로 오류');
const proofs=new Map();
const required={models,angles,strict,quick,policies,series,owned,shiftCells,radius,
  levels:policies?(quick?[64,128]:[64,128,256]):series?owned&&process.argv.includes('--512')?[64,128,256,512]:[64,128,256]:depths,
  repeats:quick?1:policies||series?3:5,steps:quick?32:2128,variant:policies||series?undefined:key,raw,replay,proof};
console.log(JSON.stringify({required}));
if(replay||proof){
  const remaining=new Set(['car/45','car/270','plane/45','plane/270']);
  let group,rows=[];
  function flush(){
    if(!group)return;
    if(!remaining.delete(group))throw Error('정책 원자료 그룹 중복 · '+group);
    const comparison=policyRows(rows);
    proofs.set(group,policyGroup(rows,comparison));
    console.log(JSON.stringify({group,comparison}));
    if(strict&&!policyPassed(comparison))process.exitCode=1;
    rows=[];
  }
  for await(const line of createInterface({input:createReadStream(replay??proof),crlfDelay:Infinity})){
    const row=JSON.parse(line),id=row.modelId+'/'+row.airFromDeg;
    if(!['car','plane'].includes(row.modelId)||![45,270].includes(row.airFromDeg))throw Error('정책 원자료 형상 또는 각도 오류');
    if(id!==group){flush();group=id;}
    rows.push(row);
    if(rows.length>36)throw Error('정책 원자료 행 초과');
  }
  flush();
  const report=fullPolicyReport([...proofs.values()]);
  console.log(JSON.stringify({P72:report}));
  if(report.status!=='pass'){
    proofs.clear();
    if(strict)process.exitCode=1;
  }
  if(remaining.size){
    console.log(JSON.stringify({status:'incomparable',missing:[...remaining]}));
    process.exitCode=1;
  }
}
if(!replay)await benchmark();

async function benchmark(){
const {chromium}=createRequire(import.meta.url)('playwright-core');
const outDir=process.env.FLOW_BENCH_DIST??'dist';
const file=(await readdir(outDir+'/assets')).find(name=>/^flow\.worker-.*\.js$/.test(name));
if(!file)throw Error('npm run build로 배포본을 먼저 만드세요.');
const browser=await chromium.launch({channel:'chrome',headless:true});
let server,output;
try{
  if(raw)output=await open(raw,'wx');
  server=await preview({build:{outDir},preview:{port:0,host:'127.0.0.1',open:false}});
  const page=await browser.newPage();
  if(output)await page.exposeFunction('saveWallRow',line=>output.writeFile(line+'\n'));
  await page.goto(server.resolvedUrls.local[0],{waitUntil:'networkidle'});
  if(wall){
    await page.route('**/benchmark-wall-series.js',route=>route.fulfill({
      path:'src/simulation/flow/wall-series.js',contentType:'text/javascript'}));
    await page.addScriptTag({content:'window.wallMatch='+wallMatch.toString()+';window.policyRows='+policyRows.toString()+';window.budgetRetry='+budgetRetry.toString()+
      ';window.policyGroup='+policyGroup.toString()+';window.policyPassed='+policyPassed.toString()});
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
        if(r.type==='error'||r.type==='studyRejected')return complete({failed:r.message??r.reason,candidate:r.candidate,rows});
        if(r.type!=='flowSnapshot'||r.steps!==spec.benchmarkSteps&&!['limit','converged'].includes(r.status))return;
        const {applied,deviceId,timing,allocatedBytes,reason,blockStats,interfaceFluxError,surfaceStudy:s,allocation,surfaceMs}=r.diagnostics;
        const study=spec.surfaceMode==='wall';
        const conditionKey=study?JSON.stringify(['wall-4.0',spec.modelId,spec.airFromDeg,spec.enabledParts,
          deviceId,spec.blockMode,spec.conditions,spec.study.shiftCells,spec.study.support,spec.study.radiusOverD,spec.study.tangentOverD,Boolean(!spec.study.refinement&&spec.study.expand),s?.sampleVersion,window.limitClass]):undefined;
        const c=r.diagnostics.appliedConditions;
        const seriesRow=study&&{deviceId,worker:file,d:applied.maxD,timeD:r.steps*.065/16,conditionKey,
          protocol:{reD:c?.reD,uLat:c?.uLat,baseD:r.diagnostics.minD,collision:applied.collision,backend:applied.backend,
            geometry:applied.geometry,enabledParts:applied.enabledParts,blockMode:applied.blockMode},
          stable:r.status==='converged'&&!timing.interrupted&&!interrupted,...r.loads?.coefficients,samples:s?.samples};
        if(spec.study?.levels.length>1){
          const {planId}=r.diagnostics;
          const record=r.diagnostics.rows?.at(-1);
          if(!record||record.d!==applied.maxD)return;
          rows.push({...seriesRow,...record,stable:record.stable&&!timing.interrupted&&!interrupted,
            planId,planEpoch:r.planEpoch,allocation,wallStatus:record.wallStatus,
            applied:applied.study,checked:s?.gpu?.checked,reason:s?.reason??s?.gpu?.reason,
            audited:s?.gpu?.used&&s.gpu.checked===s.valid&&s.gpu.searchMismatch===0,
            samples:s?.samples?.map(({id,partId,areaD2,side,d,valid,cp,pointD,reason})=>({id,partId,areaD2,side,d,valid,cp,pointD,reason}))});
          if(applied.maxD!==spec.maxD)return;
          const valid=rows.length===spec.study.levels.length&&rows.every((row,i)=>
            row.d===spec.study.levels[i]&&row.audited&&row.allocation.peakGpuBytes<=768*2**20&&
            row.allocation.hostPlanBytes<=768*2**20&&row.applied.refinement===spec.study.refinement&&
            row.applied.expand===spec.study.expand);
          return complete({failed:valid&&applied.backend==='webgpu'&&r.steps===spec.benchmarkSteps?false:
            reason||s?.gpu?.reason||'격자·장치·표본·예산 불일치',rows});
        }
        const matched=applied.backend==='webgpu'&&applied.maxD===spec.maxD&&
          ['layout','blockMode','sparse','dispatch','doubleRead','reduceFlux','workgroupSize','activeList','compensated','fluxVariant'].every(k=>spec[k]===applied[k]);
        const exact=!study||s?.mode==='wall'&&s.samples?.length&&s.gpu?.used&&
          applied.surfaceMode==='wall'&&applied.study?.audit==='full'&&!r.planEpoch&&window.limitClass;
        complete({deviceId,worker:file,conditionKey,failed:matched&&exact?false:reason||s?.gpu?.reason||'적용 조건 불일치',steps:r.steps,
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
      blockMode:'tiles',dispatch:'direct',sparse:key!=='sparse',layout:'direction',workgroupSize:128,doubleRead:false,reduceFlux:false,activeList:false,compensated:false,fluxVariant:'specialized'};
    if(wall)Object.assign(base,{schemaVersion:'4.0',surfaceMode:'wall',variant:key,
      study:{shiftCells,...supports[radius],levels:[maxD],wallBackend:radius?'gpu':'hybrid',audit:'full',exportPairs:true}});
    if(policies){
      Object.assign(base,{reduceFlux:true,sparse:true,gridPolicy:'adaptive',seedCount:8,lineRevision:0});
      const result=await page.evaluate(async({base,quick})=>{
        const records=[],attempts=[];
        let incomplete=false;
        // 전체 대조군을 한 번 더 실행해도 배치가 다르면 policyRows에서 비교를 거절한다.
        for(let round=1;round<=2;round++){
          records.length=0;
          for(let run=1;run<=(quick?1:3);run++){
            for(const policy of ['A','B','C','D']){
              const study={...base.study,levels:quick?[64,128]:[64,128,256],expand:'CD'.includes(policy),
                refinement:'BD'.includes(policy)?'protected':'geometry'};
              const {ms,interrupted,failed,rows=[]}=await window.measure({...base,study});
              attempts.push({round,run,policy,ms,interrupted,failed,rows:rows.map(({samples,...r})=>({...r,count:samples?.length}))});
              if(failed||interrupted)incomplete=true;
              for(const r of rows)records.push(Object.assign(r,{round,run,modelId:base.modelId,airFromDeg:base.airFromDeg,failed,interrupted}));
            }
          }
          if(quick||incomplete||!window.budgetRetry(records))break;
        }
        if(window.saveWallRow)for(const r of records)await window.saveWallRow(JSON.stringify(r));
        const comparison=quick||incomplete?{status:'incomparable',reason:quick?'32스텝 수행 점검':'실행 중단 또는 적용 조건 불일치'}:
          window.policyRows(records);
        return {attempts,comparison,evidence:window.policyGroup(records,comparison)};
      },{base,quick});
      console.log(JSON.stringify({modelId,airFromDeg,quick,...result}));
      proofs.set(modelId+'/'+airFromDeg,result.evidence);
      const c=result.comparison;
      if(result.attempts.some(r=>r.failed||r.interrupted)||strict&&!policyPassed(c))process.exitCode=1;
      continue;
    }
    if(owned){
      const levels=process.argv.includes('--512')?[64,128,256,512]:[64,128,256];
      const spec={...base,maxD:levels.at(-1),sparse:true,reduceFlux:true,gridPolicy:'adaptive',
        study:{...base.study,levels,refinement:'owned',expand:radius==='expand'}};
      const result=await page.evaluate(async spec=>{
        const trials=[],attempts=[];
        for(let run=1;run<=3;run++){
          const {failed,ms,rows=[],candidate,interrupted}=await window.measure(spec);
          attempts.push({run,failed,ms,candidate,interrupted,rows:rows.map(({samples,...r})=>r)});
          if(failed||interrupted)break;
          trials.push(rows.slice(-3));
        }
        return {attempts,study:window.wallSeries(trials)};
      },spec);
      console.log(JSON.stringify({modelId,airFromDeg,levels,shiftCells,...result}));
      if(strict&&(result.study.status!=='pass'||result.study.trend!=='decreasing'||
        !result.study.common.strict.flat().every(r=>r.status==='pass'&&r.loadStatus==='pass')))process.exitCode=1;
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
      if(strict&&(result.study.status!=='pass'||result.study.trend!=='decreasing'||
        !result.study.common.strict.flat().every(r=>r.status==='pass'&&r.loadStatus==='pass')))process.exitCode=1;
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
            if(base.maxD===64)(window.coarse??=[])[index]=b.seriesRow;
            if(base.maxD===128&&window.coarse?.[index]){
              const proof=window.wallPair(window.coarse[index],b.seriesRow);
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
    const policy=wall&&authorizeWallTiming(decisions.find(d=>!d.qualified)??decisions[0]??wallPolicy(summary),
      pairs[0].candidate,proofs.get(modelId+'/'+airFromDeg));
    console.log(JSON.stringify({modelId,airFromDeg,maxD,key,summary,policy}));
    if(strict&&(quick||!summary.faster||wall&&(depths.length<2||maxD===128&&!policy?.qualified)))process.exitCode=1;
    if(wall&&maxD===128)await page.evaluate(()=>{delete window.coarse;});
  }
  if(policies&&!quick){
    const report=fullPolicyReport([...proofs.values()]);
    console.log(JSON.stringify({P72:report}));
    if(strict&&report.status!=='pass')process.exitCode=1;
  }
}finally{await output?.close();await browser.close();await server?.close();}
}
