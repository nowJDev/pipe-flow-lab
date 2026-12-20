// 장치 측정과 계산을 직렬화하고 최신 작업의 외피·유선만 화면으로 보낸다.
import { runValidation } from '../../../scripts/validate-flow.js';
import { resolveConditions } from './conditions.js';
import { loadMonitor } from './loads.js';
import { wallApplication } from './wall-series.js';
import { surfaceStudy } from './surface-study.js';
import { pressureRefinement, stepBatch, runOptions, inspectShape, flowRefinement, compareResolution, sampleResolution, schedule, comparisonStep } from './adaptive.js';
import { auditWallOwners, displayOnlyParts, acceptRefinement, wallOwners, wallPlanId, planOwnedBlocks, studyRefinement, errorFocus, missingWalls, reduceOptionalTiles } from './tile-study.js';
import { planBlocks } from './blocks.js';
import { multigrid } from './multigrid.js';
import { domain } from './domain.js';
import { buildBoundary, meshIndex } from './mesh-boundary.js';
import { modelGeometry, buildParts, geometryKey } from './models.js';
import { lattice } from './lbm.js';
import { surface, streamlines } from './sample.js';
import { connect, gpuLattice, timed, NumericError } from './webgpu.js';
import { settings, levels, choose, allows, validProfile, version } from './policy.js';

const now = () => performance.now();
const channel = new MessageChannel();
const yieldTask = () => new Promise(resolve => {
  channel.port1.onmessage = resolve;
  channel.port2.postMessage(0);
});
// 최종 속도·격자만 보유해 표시 변경 시 해석을 반복하지 않는다.
let field;
function retainLines(job,sim,steps){
  const pick=({grid,velocity})=>({grid,velocity});
  const flow=pick(sim);
  if(sim.levels)flow.levels=sim.levels.map(pick);
  const bytes=(flow.levels??[flow]).reduce((sum,l)=>sum+l.velocity.byteLength+l.grid.solid.byteLength,0);
  field=bytes<=96*1024*1024?{flow,jobId:job.jobId,planEpoch:job.planEpoch??0,steps}:null;
}
// 같은 입력의 보호 정책은 3.2셀 예비 해에서 구한 타일 후보를 재사용한다.
let pilot;
let current, gpu, queue = Promise.resolve();
const cancelled = Symbol('취소');
const send = (job, type, payload) => {
  if (job === current) postMessage({ jobId: job.jobId, planEpoch:job.planEpoch??0, type, ...payload });
};

async function ready(job) {
  while (current === job && !job.visible) await new Promise(resolve => { job.resume = resolve; });
  if (current !== job) throw cancelled;
}

async function measure(job, key, deadline) {
  const start = now();
  const config = settings(key === 'cpu' ? 'basic' : key);
  const detailed = job.requestedGeometry==='detail';
  const grid = detailed ? await createGrid({...job},config.D,job) : domain('sphere',270,config.D);
  config.solver={population:job.population};
  const sim = key === 'cpu' ? lattice(grid) : await gpuLattice(gpu, grid, config);
  try {
    const setup = now() - start;
    const samples = [];
    const { period, maxSteps } = config;
    for (let block = 0; block < 4; block++) {
      if (current !== job) throw cancelled;
      if (job.interrupted || now() >= deadline) return;
      const t = now();
      if (sim.advance) await sim.advance(block * period, (block + 1) * period);
      else for (let i = 0; i < period; i++) {
        try { sim.step(); } catch (error) { throw new NumericError(error.message); }
        if (now() > deadline) return;
      }
      const check = sim.check();
      if (!Number.isFinite(check.residual + check.fluxImbalance)) throw new NumericError('측정 중 유동장 수치 오류');
      if (block) samples.push(now() - t);
      await yieldTask();
      if (current !== job) throw cancelled;
      if (job.interrupted || now() > deadline) return;
    }
    const geo = detailed ? modelGeometry(job.modelId,grid.boundary?job.enabledParts:undefined) : modelGeometry('sphere');
    const t = now();
    const { Cp, surfaceValid } = surface(sim, geo);
    const { linePositions, lineOffsets } = streamlines(sim);
    const arrays = [Cp, surfaceValid, linePositions, lineOffsets];
    structuredClone(arrays, { transfer: arrays.map(a => a.buffer) });
    const display = now() - t;
    if (now() <= deadline) return setup + Math.ceil(maxSteps / period) * samples.sort((a,b) => a-b)[1] + 13 * display;
  } finally {
    sim.dispose?.();
  }
}

async function select(job) {
  const { requestedBackend: backend, requestedQuality: quality, cachedProfile } = job;
  if (job.recovery || backend === 'cpu') return { target: 'cpu', reason: '' };
  const signature = JSON.stringify([job.requestedGeometry==='detail'?geometryKey(job.modelId,job.enabledParts):'standard',
    job.airFromDeg,job.requested,job.conditions,job.gridPolicy,job.maxD,job.sparse]);
  const automatic = quality === 'auto' || (backend === 'auto' && quality === 'basic');
  const deadline = now() + 1500;
  try {
    if (gpu?.failed && !job.remeasure) {
      return { target: 'cpu', reason: gpu.failed, unavailable: true };
    }
    if (!gpu || job.remeasure) {
      gpu?.device.destroy();
      gpu = null;
      gpu = await timed(connect(), automatic ? 1500 : 5000, late => late.device.destroy());
      await ready(job);
    }
    if (!automatic && !job.remeasure) return { target: quality };
    if (!job.remeasure && cachedProfile?.signature===signature && validProfile(cachedProfile, gpu.limits)
      && (backend === 'webgpu' || cachedProfile.times.cpu)) {
      return { target: choose(backend, quality, cachedProfile.times), reason: '저장된 측정값 적용' };
    }
    const times = {};
    job.interrupted = false;
    const candidates = backend === 'auto' ? ['cpu', 'basic', 'medium', 'high'] : ['basic','medium','high'];
    for (const key of candidates) {
      if (now() >= deadline || (key !== 'cpu' && !allows(gpu.device.limits, levels[key]))) break;
      send(job, 'measuring', { stage: key });
      let cost;
      try {
        cost = await measure(job, key, deadline);
      } catch (error) {
        if (error === cancelled || error instanceof NumericError || !times.basic || gpu.failed) throw error;
        break;
      }
      await ready(job);
      if (!cost || job.interrupted) break;
      times[key] = cost;
      if (key !== 'cpu' && cost > 3000) break;
    }
    if (gpu.failed) return { target: 'cpu', reason: gpu.failed, unavailable: true };
    if (!times.basic || job.interrupted) {
      if (!automatic) return { target: quality, reason: '측정 중단 · 요청 품질 적용' };
      return { target: backend === 'webgpu' ? 'basic' : 'cpu', reason: '측정 중단 · 기본 품질 적용' };
    }
    const target = choose(backend, quality, times);
    return { target, reason: target === 'cpu' ? 'GPU 예상 단축률 20% 미만' : '성능 측정 완료',
      profile: { signature, times, limits: gpu.limits, version, time: Date.now() } };
  } catch (error) {
    if (error === cancelled || error instanceof NumericError) throw error;
    return { target: 'cpu', reason: 'WebGPU 준비 실패 · CPU로 계산합니다.', unavailable: true };
  }
}

// 마지막 형상과 격자 한 쌍만 보관한다. 방위 변경 시 삼각형 인덱스는 그대로 쓴다.
let cached;
async function createGrid(job, D, active=job) {
  const { modelId:id, enabledParts, airFromDeg:angle } = job;
  if (job.requestedGeometry !== 'detail') return domain(id,angle,D);
  const key = geometryKey(id,enabledParts);
  if (cached?.key !== key) cached = { key, tree:meshIndex(buildParts(id,enabledParts)) };
  await yieldTask();
  await ready(active);
  const signature = angle+'/'+D;
  if (signature !== cached.signature) {
    const grid = domain(null,angle,D);
    buildBoundary(cached.tree,grid);
    cached = { key, tree:cached.tree, signature, grid };
    await yieldTask();
    await ready(active);
  }
  const {counts} = cached.grid.boundary;
  if (!counts[id] || (D===8 && enabledParts.some(part=>!counts[part]))) {
    job.omitted = enabledParts;
    return domain(id,angle,D);
  }
  return cached.grid;
}

const wantsLoads=job=>job.conditions?.mode==='physical'||Boolean(job.conditions?.requestLoads);

function configure(job,config,grids) {
  const input=job.comparing && !wantsLoads(job)?{areaOverD2:1,momentLengthOverD:1,requestLoads:true}:job.conditions;
  config.solver={population:job.population,forceMode:job.population==='shifted'?'centered':'legacy'};
  if(job.study&&grids.length>1) {
    config.schemaVersion='4.0';
    config.solver.collision=job.study.collision;
    config.solver.lambda=job.study.lambda;
    if(job.study.collision==='mrt') config.solver.rates={bulk:1.2,third:1.2,fourth:1.2};
  }
  config.workgroupSize=job.workgroupSize;
  config.conditions=resolveConditions(config.schemaVersion?{...input,solver:config.solver,schemaVersion:config.schemaVersion}:input,grids.map(g=>g.D),job.airFromDeg);
  const b=(grids.findLast(g=>g.ownsWalls)??grids.at(-1)).boundary;
  if(job.omitted || (b && Object.values(b.hitsById).some(n=>!n)))
    config.loadError='요청한 형상의 일부 벽 교점이 없습니다. 해상도 또는 부품을 변경하세요.';
  return config;
}

async function prepare(job, choice) {
  if (job.requestedGrid==='local' && choice.target!=='cpu') {
    const tick=async()=>{await yieldTask(); await ready(job);};
    const {modelId:id,airFromDeg:deg,enabledParts}=job;
    const key=geometryKey(id,enabledParts);
    if (cached?.key!==key) cached={key,tree:meshIndex(buildParts(id,enabledParts))};
    const envelope=buildParts(id);
    for (const maxD of job.candidates) {
      if(job.comparing && maxD<job.nextD) continue;
      await tick();
      try {
        const wakeD=maxD===128?job.study?.wakeD:0;
        const nested=job.study&&job.blockMode==='tiles'&&(wakeD||maxD>=256);
        const root=domain(null,deg,16,{shiftD:(job.study?.shiftCells??0)/maxD});
        const padding=Math.max(5,(job.study?.radiusOverD??0)*maxD,(job.study?.tangentOverD??0)*maxD);
        const owned=job.study?.refinement==='owned'&&maxD>=256;
        if(owned&&!job.owners?.[maxD])throw Error('벽 정련 예비 해 미수렴 또는 후보 없음');
        if(owned&&maxD===512&&(!job.acceptedOwners||
           Object.entries(job.owners[512]).some(([part,d])=>d===512&&job.acceptedOwners[part]!==256)))
          throw Error('512셀 후보의 256셀 벽 소유 검증 누락');
        const pressure=job.protection?.[maxD]??job.pressureFocus;
        const grids=nested?planOwnedBlocks(root,cached.tree.parts,
          job.owners?.[maxD]??Object.fromEntries(cached.tree.parts.map(p=>[p.id,maxD])),{padding,wakeD:wakeD||undefined,planEpoch:job.planEpoch,
            focus:pressure?.d===maxD?pressure:undefined}):
          planBlocks(root,envelope,maxD,{padding,focus:pressure?[job.focus,pressure]:job.focus,blockMode:job.blockMode,planEpoch:job.planEpoch});
        const wallGrid=grids.findLast(g=>g.ownsWalls)??grids.at(-1);
        await tick();
        if(!nested) buildBoundary(cached.tree,wallGrid);
        await tick();
        if(pressure?.d===maxD){
          const {d,candidates,skipped,required,missingIds}=pressure;
          const tiles=wallGrid.extraTiles??[];
          job.pressureSummary={d,candidates,skipped,tiles,selected:tiles.length,
            protectedCount:required?.length,missingIds,ownerD:wallGrid.D,budgetAttempts:pressure.budgetAttempts,
            previewD:job.provisional?.d,bufferOnly:job.provisional?.d===wallGrid.D,
            excluded:candidates==null?null:Math.max(0,candidates-tiles.length)};
        }
        const shape=inspectShape(wallGrid);
        job.history.push(shape);
        if(job.study?.refinement==='protected'&&shape.missing.length&&maxD<job.maxD) {
          // 교점 없는 격자의 하중을 사용하지 않고 다음 격자의 삼각형 보호 영역만 남긴다.
          const d=job.candidates.find(v=>v>maxD);
          job.rows??=[];
          job.rows.push({d:maxD,planEpoch:job.planEpoch,wallStatus:'incomparable',
            hitsById:shape.hits,reason:'교점 누락 · '+shape.missing.join(', ')});
          job.protection??={};
          job.protection[d]=missingWalls(wallGrid,d);
          job.nextD=d;
          job.previous=job.previousStudy=undefined;
          job.planEpoch++;
          continue;
        }
        if(!job.study && job.comparing && maxD<job.maxD && (shape.missing.length || shape.low.length)) {
          job.planEpoch++;
          continue;
        }
        const config=configure(job,settings('high'),grids);
        if(job.study&&config.loadError) throw Error(config.loadError);
        config.sparse=Boolean(job.sparse);
        if(job.study){
          // 이전 표본은 일치 대조가 끝날 때까지 보존한다. 표본당 좌표·법선·투영·절편·진단의 추정치다.
          config.hostLive=(job.previousStudy?.samples.length??0)*384+(job.previous?.cp?.byteLength??0);
          config.sampleBytes=(job.previousStudy?.samples.length??0)*(job.study.exportPairs?768:384);
        }
        const {jobId,planEpoch,blockMode,dispatch,doubleRead,reduceFlux,layout}=job;
        Object.assign(config,{activeList:job.activeList,compensated:job.compensated,fluxVariant:job.fluxVariant});
        Object.assign(config,{jobId,planEpoch,blockMode,dispatch,doubleRead,reduceFlux,layout});
        if(job.study&&(job.comparing||job.benchmarkSteps)) config.maxSteps=job.benchmarkSteps??comparisonStep;
        let sim;
        try {
          sim=maxD===16 ? await gpuLattice(gpu,grids[0],config) : await multigrid(gpu,grids,config,tick);
        } catch(error) {
          if(job.study || !config.sparse || gpu.failed || maxD===16 || error===cancelled || error instanceof NumericError) throw error;
          config.sparse=false;
          choice.reason=[choice.reason,'희소 격자 준비 실패 · 조밀 경로 적용'].filter(Boolean).join(' / ');
          sim=await multigrid(gpu,grids,config,tick);
        }
        if (gpu.exchangeFailure) choice.reason=[choice.reason,'특화 셰이더 준비 실패 · 기준 경로 적용'].filter(Boolean).join(' / ');
        return {sim,config,quality:'high',backend:'webgpu'};
      } catch(error) {
        if (error===cancelled || error instanceof NumericError || (!job.study&&error.message.includes('교점'))) throw error;
        if(job.study) {
          const reduced=reduceOptionalTiles(job.protection?.[maxD],error);
          if(reduced&&!gpu.failed){
            job.protection[maxD]=reduced;
            if(job.planKey&&pilot?.key===job.planKey)pilot.protection[maxD]=reduced;
            job.planEpoch++;
            job.nextD=maxD;
            await tick();
            return prepare(job,choice);
          }
          if((job.previousStudy||job.rows?.length)&&!gpu.failed){
            job.rows.push({d:maxD,wallStatus:'incomparable',reason:error.message,budgetAttempts:job.protection?.[maxD]?.budgetAttempts});
            send(job,'studyRejected',{rows:job.rows,reason:maxD+'셀 비교 불가 · '+error.message});
            return null;
          }
          throw error;
        }
        choice.reason=[choice.reason,'국소 '+maxD+'셀 준비 실패 · '+error.message].filter(Boolean).join(' / ');
        choice.invalidate=true;
        choice.profile=undefined;
        job.planEpoch++;
        if(job.pressureFocus?.selected&&job.pressureFocus.d===maxD){
          job.pressureFocus={...job.pressureFocus,selected:0,skipped:true};
          return prepare(job,choice);
        }
        if(job.comparing && job.focus?.selected && job.focus.d===maxD) {
          job.focus={...job.focus,selected:0,skipped:true};
          return prepare(job,choice);
        }
        if(job.blockMode==='tiles'&&!gpu.failed){
          job.blockMode='box';
          job.layout='direction';
          job.dispatch='direct';
          job.focus=job.pressureFocus=job.pressureSummary=undefined;
          job.previous=job.previousStudy=undefined;
          choice.reason+=' · 단일 영역으로 재시작';
          job.nextD=16;
          return prepare(job,choice);
        }
        if(job.comparing) {
          // 더 큰 후보는 같은 예산에서 준비할 수 없다. 마지막 유효 격자를 다시 계산한다.
          job.comparing=false;
          if(job.previous && !gpu.failed) {
            job.candidates=[job.previous.d];
            return prepare(job,choice);
          }
          break;
        }
      }
    }
  }
  const keys = Object.keys(levels);
  for (let i = keys.indexOf(choice.target); i >= 0; i--) {
    const quality = keys[i];
    const config = settings(quality);
    if (!gpu.failed && allows(gpu.device.limits, config.D)) {
      const grid = await createGrid(job,config.D);
      configure(job,config,[grid]);
      try {
        const sim = await gpuLattice(gpu, grid, config);
        return { sim, config, quality, backend: 'webgpu' };
      } catch(error) {
        if (error.message.includes('교점')) throw error;
        await ready(job);
      }
    }
    choice.reason = gpu.failed || 'GPU 한도 또는 메모리 부족 · 하위 품질 적용';
    choice.profile = undefined;
    choice.invalidate = true;
  }
  if (choice.target !== 'cpu') choice.unavailable = true;
  const grid=await createGrid(job,8);
  const config=configure(job,settings('basic'),[grid]);
  return { sim: lattice(grid,config), config, quality: 'basic', backend: 'cpu' };
}

async function solve(job) {
  await ready(job);
  job.started=now();
  job.requested=runOptions(job);
  Object.assign(job,job.requested);
  resolveConditions(job.conditions);
  const choice = await select(job);
  if(job.study&&choice.target==='cpu'){
    if(job.benchmarkSteps) throw Error('비교 불가 · WebGPU 고정 시험 장치 미지원');
    choice.reason=(choice.reason||'WebGPU 미지원')+' · 벽면 연구 중단, CPU 기본 미리보기';
    job.study=undefined;
    job.population='raw';
    job.surfaceMode='vertex';
  }
  await ready(job);
  job.planEpoch=0;
  job.history=[];
  if(job.study?.refinement==='protected'){
    const {expand,exportPairs,...fixed}=job.study;
    job.planKey=JSON.stringify([job.modelId,job.airFromDeg,job.enabledParts,job.conditions,job.population,
      job.benchmarkSteps,job.blockMode,job.layout,job.sparse,job.reduceFlux,job.dispatch,job.doubleRead,job.workgroupSize,fixed]);
    if(pilot?.key===job.planKey&&pilot.device===gpu.device){
      job.protection={...pilot.protection};
      job.replanned=true;
      job.planEpoch=pilot.provisional.planEpoch+1;
      job.provisional={...pilot.provisional,reused:true};
    }else pilot=undefined;
  }
  if(job.requestedGrid==='local' && choice.target!=='cpu') {
    job.candidates=job.study?.levels??schedule(job.gridPolicy,job.maxD);
    job.comparing=job.gridPolicy==='adaptive'||job.study?.levels.length>1;
    job.nextD=16;
  }
  while(await solvePlan(job,choice)) {
    job.planEpoch++;
    job.pool.length=0;
    await yieldTask();
    await ready(job);
  }
}

async function solvePlan(job,choice) {
  const planStart=now();
  const prepared=await prepare(job,choice);
  if(!prepared) return;
  const {sim,config,quality,backend}=prepared;
  try {
    await ready(job);
    const { nx, ny, nz } = sim.grid;
    const { ramp, period, D } = config;
    const compare=job.comparing && !config.loadError;
    const maxSteps=job.benchmarkSteps??(compare?comparisonStep:config.maxSteps);
    const showLoads=wantsLoads(job);
    const appliedConditions=showLoads?config.conditions:{...config.conditions,requestLoads:false};
    const { reason, profile, unavailable, invalidate } = choice;
    const wallIndex=sim.levels?.findLastIndex(l=>l.grid.ownsWalls)??-1;
    const wallSim=wallIndex<0?sim:{...sim,levels:sim.levels.slice(0,wallIndex+1)};
    const finest=wallSim.levels?.at(-1)??sim;
    const b = finest.grid.boundary;
    const enabled = b ? job.enabledParts : undefined;
    const key = geometryKey(job.modelId,enabled);
    const unresolvedParts = job.omitted ?? enabled?.filter(id=>!b.counts[id]) ?? [];
    const applied={...job.requested,study:job.study,population:job.population,backend,quality,activeList:!!config.activeList,compensated:!!config.compensated,fluxVariant:sim.fluxVariant,grid:sim.levels?'local':'uniform',
      geometry:b?'detail':'standard',enabledParts:enabled,maxD:finest.grid.D,blockMode:sim.levels?job.blockMode:'box',
      layout:sim.levels?job.layout:'direction',dispatch:sim.levels?job.dispatch:'direct',surfaceMode:b?job.surfaceMode:'vertex',sparse:Boolean(sim.sparse),
      reduceFlux:Boolean(sim.levels&&config.reduceFlux),doubleRead:Boolean(sim.levels&&config.doubleRead),collision:config.solver.collision??'bgk',forceMode:config.solver.forceMode};
    const detail = { deviceId:backend==='webgpu'?gpu.deviceId:'cpu',displayOnlyParts:displayOnlyParts(job.modelId),
      planId:job.study?wallPlanId(sim.levels?.map(l=>l.grid)??[sim.grid]):undefined, wakeD:wallIndex<0?undefined:sim.levels.at(-1).grid.D, planEpoch:job.planEpoch,requested:{...job.requested,maxD:job.maxD,backend:job.requestedBackend,
        quality:job.requestedQuality,grid:job.requestedGrid,gridPolicy:job.gridPolicy,sparse:job.sparse,
        geometry:job.requestedGeometry,enabledParts:job.enabledParts},applied,reason,blockStats:sim.blockStats,
      allocation:{gpuBytes:backend==='webgpu'?sim.allocatedBytes:0,cpuBytes:backend==='cpu'?sim.allocatedBytes:undefined,
        hostPlanBytes:sim.performanceStats?.hostBytes??sim.grid.hostPlanBytes},
      sparse:Boolean(sim.sparse), denseBytes:sim.denseBytes??sim.allocatedBytes,
      pressureRefinement:job.pressureSummary,flowRefinement:job.focus,lowSampleIds:b?inspectShape(finest.grid).low:[],planHistory:job.history,
      appliedConditions,geometryKey:key, fluxVariant:sim.fluxVariant, appliedGeometry:b?'detail':'standard', appliedGrid:sim.levels?'local':'uniform',
      minD:D, maxD:finest.grid.D, activeCells:sim.activeCells ?? sim.grid.size,
      blockCounts:sim.levels?.map(({grid:g,packedSize})=>({D:g.D,allocated:packedSize??g.size,active:g.activeCells})), allocatedBytes:sim.allocatedBytes,
      unresolvedParts, unresolvedIds:b && Object.keys(b.hitsById).filter(id=>!b.hitsById[id]),
      counts:b?.counts, hitsById:b?.hitsById,
      boundaryLinks:b?.q.length, fallbackLinks:b?.fallback, fallbackById:b?.fallbackById,fallbackReasons:b?.fallbackReasons,fallbackByPart:b?.fallbackByPart };
    // 승인 전 정련 후보의 미리보기가 직전 안전한 벽면 지도를 덮어쓰지 않게 한다.
    const pendingWall=job.study?.refinement==='owned'&&finest.grid.D>=256;
    const publish=()=>send(job,'selected',{...detail,backend,quality,nx,ny,nz,maxSteps,reason,profile,unavailable,invalidate});
    if(!pendingWall)publish();
    const geometry = modelGeometry(job.modelId,enabled);
    const setupMs=now()-planStart;
    const monitor=loadMonitor(config);
    let elapsedMs = 0, steps = 0, passes = 0, check, loads, firstConvergence;
    let nextCheck = maxSteps % period || period;
    let preview = pendingWall?Infinity:6*D;
    while (steps < maxSteps) {
      await ready(job);
      const t = now();
      const chunk=stepBatch(sim.levels?.at(-1).grid.D??D,config.doubleRead);
      const to = sim.advance ? Math.min(nextCheck, preview, sim.levels ? steps+chunk : Infinity) : steps + 1;
      if (sim.advance) {
        try {
          const display=to===preview||to===maxSteps;
          const split=config.doubleRead&&sim.levels&&to-steps>16;
          const result=split?(await Promise.all([
            sim.advance(steps,steps+16,false,false),
            sim.advance(steps+16,to,to===nextCheck,display),
          ]))[1]:await sim.advance(steps,to,to===nextCheck,display);
          if (result) check = result;
        }
        catch (error) {
          if (error instanceof NumericError) throw error;
          gpu.device.destroy();
          gpu = null;
          send(job, 'error', { code: 'gpu', recoverable: true, message: 'GPU 작업 중단 · '+steps+'스텝 · '+error.message });
          return;
        }
      } else sim.step();
      elapsedMs += now() - t;
      await ready(job);
      steps = to;
      const stamp = now();
      const inspect = steps === nextCheck;
      if (inspect) {
        nextCheck += period;
        if (!sim.advance) check = sim.check();
        if (!Number.isFinite(check.residual + check.fluxImbalance)) throw new RangeError('유동장 수치 오류');
        passes = steps >= ramp + period && check.residual <= 0.001 && check.fluxImbalance <= 0.03 ? passes+1 : 0;
        if(passes>=3) firstConvergence??=steps;
        loads=monitor?.record(steps,sim.takeLoads?.(),passes>=3);
      }
      const converged=passes>=3 && (!monitor || config.loadError || loads?.state==='stable');
      const done = steps===maxSteps || (!compare && !job.benchmarkSteps && converged);
      let status = steps < ramp ? 'initializing' : done && converged ? 'converged' : done ? 'limit' : 'running';
      if(done && sim.advance && steps!==preview && steps!==maxSteps) {
        try { await sim.readField(); }
        catch(error) {
          if(error instanceof NumericError) throw error;
          gpu.device.destroy();
          gpu=null;
          send(job,'error',{code:'gpu',recoverable:true,message:'GPU 결과 읽기 중단'});
          return;
        }
        await ready(job);
      }
      if (steps === preview || done) {
        if(compare && wallIndex<0 && (job.sparse||job.blockMode==='tiles') && !job.focus && sim.levels && steps>=ramp && !done) {
          job.focus=flowRefinement(finest);
          detail.flowRefinement=job.focus;
          if(job.focus.selected) {
            job.nextD=finest.grid.D;
            return true;
          }
        }
        preview = (Math.floor(steps / (20*D)) + 1) * 20*D;
        const pool = job.pool.pop();
        let { Cp, surfaceValid, diagnostics } = surface(wallSim, geometry, pool);
        elapsedMs += now() - stamp;
        let refine=false,delta;
        const priorSample=job.previous;
        if(done && compare) {
          const sample=sampleResolution(sim,Cp,surfaceValid,loads,steps);
          sample.d=finest.grid.D;
          detail.accuracy=compareResolution(job.previous,sample);
          job.previous=sample;
          job.nextD=sample.d*2;
          refine=(!!job.study||!detail.accuracy.pass) && sample.d<job.maxD;
          if(refine) status='running';
        }
        if(done&&applied.surfaceMode!=='vertex'){
          const checkpoint=async()=>{await yieldTask();await ready(job);};
          const postStart=now();
          const study=await surfaceStudy(wallSim,geometry,{...applied,tree:cached?.tree,planEpoch:job.planEpoch,steps,stable:converged,previous:job.previousStudy,
            gpu:backend==='webgpu'?gpu:null,checkpoint});
          await checkpoint();
          detail.surfaceMs=now()-postStart;
          delta=study.delta;
          const previousStable=job.previousStudy?.stable;
          if(job.study?.refinement==='owned'&&finest.grid.D===128&&previousStable&&converged){
            job.owners={};
            for(const d of job.study.levels.filter(d=>d>=256)){
              const plan=wallOwners(finest.grid,cached.tree.parts,job.previousStudy,study.record,d);
              job.owners[d]=plan.owners;
              detail.refinementPlan=plan;
            }
          }
          if(job.study?.refinement==='owned'&&finest.grid.D>=256){
            detail.wallOwners=job.owners[finest.grid.D];
            const row=study.record.rows[0];
            const ownership=study.record.samples.map(({id:sampleId,areaD2,partId},i)=>({
              sampleId,partId,areaD2,localD:row.localD[i],ownerLevel:row.owner[i],planEpoch:job.planEpoch}));
            study.summary.ownerAreas=auditWallOwners(ownership,detail.wallOwners,job.planEpoch);
            if(job.study.exportPairs)study.summary.owners=ownership;
            if(!acceptRefinement(job.rows?.at(-1),{stable:converged,wallStatus:study.summary.status,
              mae:study.summary.mae,coverage:study.summary.coverage,...loads?.coefficients,interfaceBalance:sim.interfaceBalance})){
              send(job,'studyRejected',{rows:job.rows,reason:finest.grid.D+'셀 정련 미채택 · 벽면·하중·수렴 기준 미달',
                candidate:{d:finest.grid.D,owners:detail.wallOwners,mae:study.summary.mae,coverage:study.summary.coverage,accuracy:detail.accuracy}});
              return;
            }
            job.acceptedOwners=detail.wallOwners;
          }
          if(job.study?.planD>128&&job.previousStudy?.d===64&&finest.grid.D===128){
            detail.refinementPlan=studyRefinement(finest.grid,job.previousStudy,study.record,
              {maxD:job.study.planD,limits:gpu.device.limits});
          }
          // 확장 복원 자체가 타일 순위를 바꾸지 않도록 예비 해만 기본 반경으로 대조한다.
          let pilotStudy=study;
          if(job.planKey&&!job.replanned&&job.study.expand&&wallIndex<0){
            pilotStudy=await surfaceStudy(wallSim,geometry,{...applied,study:{...job.study,expand:false,exportPairs:false},
              planEpoch:job.planEpoch,steps,stable:converged,previous:job.pilotRecord,gpu,checkpoint});
          }
          const priorPilot=job.pilotRecord??job.previousStudy;
          if(job.planKey&&!job.replanned)job.pilotRecord=pilotStudy.record;
          if(compare&&previousStable&&converged&&job.blockMode==='tiles'){
            const protect=job.study?.refinement==='protected';
            if((job.study?.refinement==='error'||protect)&&!job.replanned&&wallIndex<0){
              job.replanned=true;
              const focus=errorFocus(finest.grid,priorPilot,pilotStudy.record,32,finest.grid.D,protect);
              if(protect||focus.selected||focus.required?.length){
                job.pressureFocus=focus;
                if(protect){
                  job.provisional={noCandidates:!focus.candidates&&!focus.required?.length,pilotId:job.jobId+'/'+job.planEpoch+'/'+detail.planId,d:finest.grid.D,planEpoch:job.planEpoch,mae:pilotStudy.summary.mae,
                    coverage:pilotStudy.summary.coverage,hitsById:b.hitsById,fallbackById:b.fallbackById};
                  job.protection??={};
                  job.protection[finest.grid.D]=focus;
                  if(finest.grid.D<job.maxD)
                    job.protection[job.maxD]=errorFocus(finest.grid,priorPilot,pilotStudy.record,32,job.maxD,true);
                  pilot={key:job.planKey,device:gpu.device,protection:{...job.protection},provisional:job.provisional};
                  job.pilotRecord=undefined;
                }
                job.previous=priorSample;
                job.nextD=finest.grid.D;
                return true;
              }
            } else if(!job.study&&finest.grid.D<job.maxD){
              job.pressureFocus=pressureRefinement(finest.grid,job.previousStudy,study.record);
            }
          }
          job.previousStudy={...study.record,stable:converged};
          const summary=detail.surfaceStudy=study.summary;
          if(job.provisional)detail.provisional=job.provisional;
          if(!converged||previousStable===false){
            summary.status='incomparable';
            summary.reason='동일 시각 하중 미확정';
            for(const row of summary.perDistance){
              row.status=summary.status;
              row.reason=summary.reason;
            }
          }
          if(compare&&applied.surfaceMode==='wall'&&summary.status!=='pass'&&finest.grid.D<job.maxD){
            refine=true;
            status='running';
          }
          if(job.study){
            const allocation=detail.allocation;
            const live=sim.performanceStats;
            const currentBytes=study.record.samples.length*(job.study.exportPairs?768:384);
            allocation.hostPlanBytes+=(summary.gpu?.cacheBytes??0)+Math.max(0,currentBytes-(live?.sampleBytes??0));
            if(allocation.hostPlanBytes>768*2**20){
              if(!job.rows?.length)throw Error('호스트 벽면 표본 예산 초과');
              send(job,'studyRejected',{rows:job.rows,reason:finest.grid.D+'셀 호스트 벽면 표본 예산 초과',allocation});
              return;
            }
          }
          detail.allocation.peakGpuBytes=(detail.allocation.gpuBytes??0)+(summary.gpu?.allocatedBytes??0);
          diagnostics.vertex={...diagnostics};
          Cp=study.Cp;
          surfaceValid=study.surfaceValid;
          diagnostics.valid=surfaceValid.reduce((n,v)=>n+Number(Boolean(v)),0);
          diagnostics.coverage=summary.validCoverage;
          diagnostics.saturated=Cp.reduce((n,v,i)=>n+Number(surfaceValid[i]&&Math.abs(v)>2),0);
        }
        if(done&&job.study){
          job.rows??=[];
          const s=detail.surfaceStudy,a=detail.accuracy;
          job.rows.push({...wallApplication(job.study,detail.planId,detail.pressureRefinement,job.provisional,s,converged),d:finest.grid.D,planId:detail.planId,allocation:detail.allocation,planEpoch:job.planEpoch,ownership:s?.ownership,pressure:detail.pressureRefinement,steps,timeD:steps*config.conditions.uLat/D,stable:converged,...loads?.coefficients,
            window:loads&&{start:loads.startStep,end:loads.endStep,samples:loads.samples,state:loads.state},
            levelAreas:s?.levelAreas,hitsById:b.hitsById,fallbackById:b.fallbackById,invalidByReason:s?.invalidByReason,
            sampleVersion:s?.sampleVersion,byPart:s?.byPart,bias:s?.bias,p95:s?.p95,vertexPass:a?.pass,
            residual:check.residual,fluxImbalance:check.fluxImbalance,interfaceBalance:sim.interfaceBalance,
            timing:{...sim.performanceStats,surfaceMs:detail.surfaceMs},coverage:s?.coverage,mae:s?.mae,
            wallStatus:s?.status,reason:s?.reason,vertexMAE:a?.cpMAE,deltaCd:a?.deltaCd,deltaCl:a?.deltaCl,
            loadStatus:a?.deltaCd==null?'incomparable':Math.abs(a.deltaCd)<=Math.max(.001,.01*Math.abs(loads.coefficients.Cd))&&
              Math.abs(a.deltaCl)<=.0005?'pass':'fail'});
          detail.rows=job.rows;
          detail.interfaceBalance=sim.interfaceBalance;
        }
        const traceStart=now();
        const { linePositions, lineOffsets, lineSpeedRatio } = streamlines(sim, pool,job.seedCount);
        elapsedMs+=now()-traceStart;
        job.firstMs??=now()-job.started;
        detail.timing={...sim.performanceStats,firstMs:job.firstMs,totalMs:now()-job.started,
          planSetupMs:setupMs,interrupted:!!job.interrupted};
        if(done&&!refine&&job===current)retainLines(job,sim,steps);
        if(pendingWall)publish();
        postMessage({ type: 'flowSnapshot', lineSpeedRatio, seedCount:job.seedCount, lineRevision:job.lineRevision, jobId: job.jobId, planEpoch:job.planEpoch,
          status, steps, maxSteps, elapsedMs, loads:showLoads?loads:undefined, firstConvergence,
          Cp, surfaceValid, delta, linePositions, lineOffsets, geometryKey:key, diagnostics:{...diagnostics,...detail,interfaceFluxError:sim.interfaceFluxError}, ...check },
        [Cp.buffer, surfaceValid.buffer, linePositions.buffer, lineOffsets.buffer, lineSpeedRatio.buffer]);
        if(refine) return true;
      } else if (inspect&&!pendingWall) {
        elapsedMs += now() - stamp;
        send(job, 'progress', { stage: status, steps, maxSteps, elapsedMs, loads:showLoads?loads:undefined, firstConvergence, ...check });
      }
      if (done) return;
      await yieldTask();
    }
  } finally {
    sim.dispose?.();
  }
}

async function validate(job) {
  await ready(job);
  let last=-Infinity;
  const [result]=await runValidation([job.caseId],job.backend,async info=>{
    await yieldTask();
    await ready(job);
    if(info.completed||now()-last>=100) {
      send(job,'validationProgress',info);
      last=now();
    }
  },job.options);
  await ready(job);
  send(job,'validationResult',{...result,interrupted:!!job.interrupted});
}

self.onmessage = ({ data }) => {
  const { jobId, type } = data;
  if (type==='traceLines'){
    const {seedCount,lineRevision}=data;
    if(![6,8,10].includes(seedCount))return;
    if(current?.jobId===jobId){
      current.seedCount=seedCount;
      current.lineRevision=lineRevision;
    }
    if(field?.jobId===jobId && field.planEpoch===data.planEpoch){
      const result=streamlines(field.flow,{},seedCount);
      postMessage({type:'newLines',jobId,steps:field.steps,planEpoch:field.planEpoch,
        seedCount,lineRevision,...result},Object.values(result).map(x=>x.buffer));
    }else if(current?.jobId!==jobId)postMessage({type:'linesUnavailable',jobId,lineRevision});
    return;
  }
  if (type === 'start' || type === 'validate') {
    if(type==='start')field=null;
    current?.resume?.();
    const job = current = { ...data, pool: [] };
    queue = queue.then(() => type==='validate'?validate(job):solve(job)).catch(error => {
      if (error !== cancelled) send(job, 'error', { code: error.code ?? 'solver', message: error.message, recoverable: false });
    }).finally(() => { if (current === job) current = null; });
  } else if (current?.jobId === jobId) {
    if (type === 'cancel') {
      current.resume?.();
      current = null;
    } else if (type === 'setVisible') {
      current.visible = data.visible;
      if (!data.visible) current.interrupted = true;
      else current.resume?.();
    } else if (type === 'recycle' && data.planEpoch===current.planEpoch && current.pool.length<2) current.pool.push(data.arrays);
  }
};
