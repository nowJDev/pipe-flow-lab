// 배포 Worker에 같은 입력을 순서만 바꿔 제출하고 성능과 수치 동등성을 함께 기록한다.
import {createRequire} from 'node:module';
import {readdir} from 'node:fs/promises';
import {preview} from 'vite';
import {pairedTiming} from './flow-timing.js';
import {choices} from '../src/simulation/flow/models.js';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const quick=process.argv.includes('--quick');
const variants={indirect:{dispatch:'indirect'},block:{layout:'block'},small:{workgroupSize:64},
  large:{workgroupSize:256},double:{doubleRead:true},reduce:{reduceFlux:true},sparse:{sparse:true}};
const key=process.argv[2]?.startsWith('--')?'indirect':process.argv[2]??'indirect';
if(!Object.hasOwn(variants,key))throw Error('비교 항목 '+Object.keys(variants).join(', '));
const file=(await readdir('dist/assets')).find(name=>/^flow\.worker-.*\.js$/.test(name));
if(!file)throw Error('npm run build로 배포본을 먼저 만드세요.');
const browser=await chromium.launch({channel:'chrome',headless:true});
let server;
try{
  server=await preview({preview:{port:0,host:'127.0.0.1',open:false}});
  const page=await browser.newPage();
  await page.goto(server.resolvedUrls.local[0],{waitUntil:'networkidle'});
  await page.evaluate(file=>{
    const worker=new Worker('/assets/'+file,{type:'module'});
    let jobId=0,interrupted=false;
    document.addEventListener('visibilitychange',()=>{
      interrupted=true;
      worker.postMessage({jobId,type:'setVisible',visible:!document.hidden});
    });
    window.measure=spec=>new Promise(resolve=>{
      interrupted=document.hidden;
      const start=performance.now();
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
        if(r.type==='error')return complete({failed:r.message});
        if(r.type!=='flowSnapshot'||r.steps!==spec.benchmarkSteps&&!['limit','converged'].includes(r.status))return;
        const {applied,timing,allocatedBytes,reason,blockStats,interfaceFluxError}=r.diagnostics;
        const matched=applied.backend==='webgpu'&&applied.maxD===spec.maxD&&
          ['layout','blockMode','sparse','dispatch','doubleRead','reduceFlux','workgroupSize'].every(k=>spec[k]===applied[k]);
        complete({failed:matched?false:reason||'적용 조건 불일치',steps:r.steps,bytes:allocatedBytes,blockStats,
          timing,applied,status:r.status,residual:r.residual,flux:r.fluxImbalance,interfaceFluxError,
          coefficients:r.loads?.coefficients,Cp:r.Cp,valid:r.surfaceValid});
      };
      worker.postMessage({...spec,type:'start',jobId:++jobId,visible:!document.hidden});
    });
  },file);
  for(const modelId of ['car','plane'])for(const airFromDeg of [45,270])for(const maxD of [64,128]){
    const base={modelId,airFromDeg,maxD,schemaVersion:'3.0',requestedGrid:'local',gridPolicy:'fixed',
      requestedGeometry:'detail',enabledParts:Object.keys(choices[modelId]),requestedBackend:'webgpu',requestedQuality:'high',
      conditions:{requestLoads:true,areaOverD2:1,momentLengthOverD:1},benchmarkSteps:quick?32:2128,
      blockMode:'tiles',dispatch:'direct',sparse:key!=='sparse',layout:'direction',workgroupSize:128,doubleRead:false,reduceFlux:false};
    const pairs=[];
    for(let index=0;index<=(quick?1:5);index++){
      const pair=await page.evaluate(async({base,change,index})=>{
        const p={index};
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
        for(const r of [a,b]){delete r.Cp;delete r.valid;}
        return p;
      },{base,change:variants[key],index});
      pairs.push(pair);
      console.log(JSON.stringify({modelId,airFromDeg,maxD,key,...pair}));
      if(pair.base.failed||pair.candidate.failed)break;
    }
    console.log(JSON.stringify({modelId,airFromDeg,maxD,key,summary:pairedTiming(pairs)}));
  }
}finally{await browser.close();await server?.close();}
