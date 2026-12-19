// 브라우저와 전용 Worker에서 같은 해석기·판정기로 고정 사례를 순차 재현한다.
import { buildCase, dfg, version, pressureDrop, outletResidual } from '../src/simulation/flow/benchmarks.js';
import { compareMetric, verdict, gridConvergence } from '../src/simulation/flow/validation.js';
import { channel } from '../src/simulation/flow/plates.js';
import { domain } from '../src/simulation/flow/domain.js';
import { resolveConditions } from '../src/simulation/flow/conditions.js';
import { loadMonitor } from '../src/simulation/flow/loads.js';
import { lattice, U } from '../src/simulation/flow/lbm.js';
import { settings } from '../src/simulation/flow/policy.js';
import { connect, gpuLattice, NumericError } from '../src/simulation/flow/webgpu.js';
import { compareParts } from './compare-parts.js';

const now=()=>performance.now();
const zero=(id,v,tolerance=.001,strict=false)=>compareMetric(v,{id,unit:'1',reference:0,tolerance,strict});
const create=(gpu,grid,config)=>gpu?gpuLattice(gpu,grid,config):lattice(grid,config);

async function steady(gpu,{grid,config},tick) {
  const start=now();
  const sim=await create(gpu,grid,config);
  const monitor=loadMonitor(config);
  const {D:d,maxSteps,period,ramp,minSteps=0}=config;
  let steps=0,first,loads,check,passes=0;
  try {
    while(steps<maxSteps) {
      const end=steps+(steps===0?maxSteps%period||period:period);
      await tick({d,steps,maxSteps,angle:grid.angle});
      if(gpu) check=await sim.advance(steps,end,true,false);
      else {
        for(let i=steps;i<end;i++) {
          if(i>steps && (i-steps)%8===0) await tick({d,steps:i,maxSteps,angle:grid.angle});
          sim.step();
        }
        check=sim.check();
      }
      steps=end;
      const ok=grid.channel ? check.residual<=.0001 && check.fluxImbalance<=.005
        : check.residual<=.001 && check.fluxImbalance<=.03;
      passes=ok&&steps>=ramp+period?passes+1:0;
      if(passes>=3) first??=steps;
      loads=monitor.record(steps,sim.takeLoads(),passes>=3);
      if(steps>=minSteps && loads.state==='stable') break;
    }
    const result={d,angle:grid.angle,steps,first,...check,loads,converged:loads.state==='stable'&&steps>=minSteps,
      shape:[grid.nx,grid.ny,grid.nz],conditions:config.conditions};
    if(grid.channel) {
      await sim.readField?.();
      result.pressure=pressureDrop(grid,sim.rho);
      result.outletResidual=outletResidual(sim,.04*d/20);
    }
    return {...result,ms:now()-start};
  } finally {sim.dispose?.();}
}

async function cylinder(gpu,tick) {
  const rows=[];
  for(const d of [10,20,40]) {
    const row=await steady(gpu,buildCase('dfg',d),tick);
    const v=row.loads.coefficients;
    row.metrics=[compareMetric(v?.Cd,dfg.Cd),compareMetric(v?.Cl,dfg.Cl),
      compareMetric(row.pressure,dfg.pressure),compareMetric(row.fluxImbalance*100,dfg.flux),
      zero('출구 잔차',row.outletResidual,1e-6)];
    row.status=verdict(row.metrics,row);
    rows.push(row);
  }
  const gridStudy={};
  for(const id of ['Cd','Cl','Δp']) {
    const phi=rows.map(r=>r.metrics.find(m=>m.id===id).value).reverse();
    gridStudy[id]=gridConvergence(...phi,2,{matched:rows.every(r=>r.converged)});
  }
  const cd=gridStudy.Cd;
  cd.status=cd.fine===null?'incomparable':cd.asymptotic&&cd.fine<=.03?'pass':'fail';
  const fine=rows.at(-1);
  return {rows,gridStudy,metrics:fine.metrics,steps:fine.steps,converged:fine.converged,source:dfg.source};
}

async function sphere(gpu,tick) {
  const rows=[],metrics=[];
  for(const quality of ['basic','medium']) {
    const config=settings(quality);
    const {D:d}=config;
    for(const angle of [270,90]) {
      config.conditions=resolveConditions({requestLoads:true,areaOverD2:Math.PI/4,momentLengthOverD:1},[d],angle);
      const row=await steady(gpu,{grid:domain('sphere',angle,d),config},tick);
      rows.push(row);
      const v=row.loads.coefficients;
      for(const k of ['Cl','Cs']) metrics.push(zero(d+'셀 '+angle+'° '+k,v?.[k]));
      if(angle===90) metrics.push(zero(d+'셀 ΔCd',v?.Cd-rows.at(-2).loads.coefficients?.Cd));
    }
  }
  return {rows,metrics,steps:rows.map(r=>r.steps),converged:rows.every(r=>r.converged)};
}

export function compareBackends(label,cpu,gpu) {
  const matched=['steps','d','angle'].every(k=>cpu[k]===gpu[k]);
  return ['Cd','Cl','Cs','Cm'].map(key=>{
    const rule={id:label+' '+key,unit:'1',reference:cpu.loads.coefficients?.[key],tolerance:.001};
    const row=compareMetric(gpu.loads.coefficients?.[key],rule);
    if(!matched) return {...row,value:null,error:null,status:'incomparable',reason:'격자 또는 시각 불일치'};
    if(!cpu.converged||!gpu.converged) return {...row,status:'fail',reason:'미수렴'};
    return row;
  });
}

async function agreement(gpu,tick) {
  const steps=1600,metrics=[],pairs=[];
  const conditions=resolveConditions({requestLoads:true,areaOverD2:1,momentLengthOverD:1});
  const config={...settings('basic'),conditions,minSteps:steps,maxSteps:steps};
  for(const [id,label] of [['sphere','구체'],['car','자동차'],['plane','비행기']]) {
    const setup={grid:domain(id,270),config};
    const cpu=await steady(null,setup,info=>tick({...info,label:label+' CPU'}));
    const device=await steady(gpu,setup,info=>tick({...info,label:label+' WebGPU'}));
    pairs.push({id,cpu,webgpu:device});
    metrics.push(...compareBackends(label,cpu,device));
  }
  return {steps,metrics,pairs};
}

async function fields(gpu,tick) {
  const metrics=[];
  for(const rest of [true,false]) {
    const grid=domain(rest?'sphere':null,270);
    const conditions=resolveConditions({requestLoads:rest,areaOverD2:1,momentLengthOverD:1});
    const speed=rest?0:U;
    // 정지 시험은 유입 속도만 0으로 두고 완화 시간은 기본값으로 고정한다.
    const sim=await create(gpu,grid,{ramp:0,maxSteps:100,conditions,initialSpeed:speed});
    try {
      for(let i=0;i<100;i+=10) {
        await tick({steps:i,maxSteps:100,d:8});
        if(gpu) await sim.advance(i,i+10,i===90,i===90);
        else for(let j=0;j<10;j++) sim.step();
      }
      let rho=0,u=0;
      grid.solid.forEach((s,k)=>{
        if(s) return;
        rho=Math.max(rho,Math.abs(sim.rho[k]-1));
        const v=sim.velocity;
        u=Math.max(u,Math.hypot(v[k*3]-speed,v[k*3+1],v[k*3+2]));
      });
      const label=rest?'정지 ':'균일 ';
      metrics.push(zero(label+'밀도 편차',rho,1e-5),zero(label+'속도 편차',u,1e-5));
      if(rest) metrics.push(zero('정지 합력',Math.hypot(...sim.takeLoads().slice(0,3))/100,1e-5));
    } finally {sim.dispose?.();}
  }
  return {metrics,steps:100};
}

function plates() {
  const rows=[.25,.5,.75].map(q=>({q,...channel(q)}));
  const metrics=rows.flatMap(({q,error,load,body})=>[zero(q+'셀 속도 오차',error,.02,true),
    compareMetric(load,{id:q+'셀 벽 하중',unit:'격자',reference:body,errorKind:'relative',tolerance:.01})]);
  return {rows,metrics,steps:2400};
}

async function parts(id,tick) {
  const rows=[];
  for(const angle of [270,45]) {
    rows.push(...await compareParts(id,angle,[16,32,64,128],v=>tick({...v,angle,maxSteps:2128})));
  }
  const metrics=rows.map(r=>zero(r.angle+'° '+r.depth+'셀 결측·미수렴',
    Number(!r.stable || !r.pressure.count || !r.wake.every(w=>w.count) ||
      !Object.values(r.delta).every(Number.isFinite)),0));
  return {rows,metrics,steps:2128,observation:true};
}

export async function runValidation(caseIds,backend='webgpu',tick=async()=>{}) {
  const results=[];
  for(const caseId of caseIds) {
    const start=now();
    const requested={backend,caseId,caseVersion:version};
    let gpu,applied;
    const report=info=>tick({caseId,...info});
    try {
      await report({});
      const part=caseId==='car'||caseId==='plane';
      if(!['cpu','webgpu'].includes(backend) || ((part||caseId==='agreement') && backend!=='webgpu') || (caseId==='plates'&&backend!=='cpu'))
        throw Error('사례와 장치 조건 불일치');
      if(backend==='webgpu'&&!part) gpu=await connect();
      applied={...requested};
      const data=caseId==='agreement'?await agreement(gpu,report):caseId==='dfg'?await cylinder(gpu,report):caseId==='sphere'?await sphere(gpu,report)
        :caseId==='fields'?await fields(gpu,report):caseId==='plates'?plates():part?await parts(caseId,report):null;
      if(caseId==='agreement') applied.backend='CPU + WebGPU';
      if(!data) throw Error('등록되지 않은 사례');
      if(gpu?.failed) throw Error(gpu.failed);
      const status=verdict(data.metrics,data);
      results.push({caseId,caseVersion:version,requested,applied,...data,status,
        reason:data.converged===false?'유동 또는 하중 미수렴':undefined,timing:{totalMs:now()-start}});
    } catch(error) {
      if(typeof error==='symbol') throw error;
      const unavailable=!applied || (backend==='webgpu'&&!(error instanceof NumericError)
        && /GPU|장치|한도|메모리|버퍼|device|mapAsync/i.test(error.message));
      results.push({caseId,caseVersion:version,requested,applied,metrics:[],status:unavailable?'incomparable':'fail',
        reason:error.message,steps:null,timing:{totalMs:now()-start}});
    } finally {gpu?.device.destroy();}
  }
  return results;
}
