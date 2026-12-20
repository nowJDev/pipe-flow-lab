// 실제 배포본의 Worker 적용·승인·표시 시각을 원래 메시지에서 수집한다.
import {displayStats} from '../src/simulation/liquid/validation.js';
import {validateSupply,qualifySeries} from '../src/simulation/liquid/qualification.js';

export function instrument(first=false){
  if(first){
    window.plan={kind:'real',first:true};
    document.addEventListener('click',e=>{
      if(e.target.closest('#l-pour')&&window.trace)window.trace.clickAtMs??=performance.timeOrigin+performance.now();
    },true);
  }
  const stamp=()=>performance.timeOrigin+performance.now();
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden&&window.trace)window.trace.invalid='탭 숨김';
  });
  window.Worker=class extends window.Worker{
    constructor(url,...args){
      super(url,...args);
      this.build=new URL(url,location.href).pathname.split('/').pop();
    }
    postMessage(m,...rest){
      if(window.plan&&m.type==='init'&&m.spec?.device===(window.plan.first?'auto':window.plan.device??'resident')){
        const {kind,profile,adaptive,first,device,stableCells,reuseSteps,indirect,maxBatchSteps,partialRows}=window.plan;
        window.plan=null;
        m={...m,spec:{...m.spec,validation:kind,...(first?{}:{profile,adaptive,stableCells,reuseSteps,indirect,maxBatchSteps,partialRows,seed:17})}};
        const {mode,mm,capacity,fill,height,rate,nozzle}=m.spec;
        const trace=this.trace=window.trace={mode,mm,capacity,fill,height,rate,nozzle,jobId:m.jobId,kind,worker:this.build,
          approvals:[],frames:[],samples:[],rejections:[]};
        this.addEventListener('message',({data:s})=>{
          if(trace!==window.trace||s.jobId!==trace.jobId)return;
          const receivedAtMs=stamp();
          switch(s.type){
            case 'ready':trace.backend=s.backend;trace.record=s.record;break;
            case 'startSupply':trace.start=s;break;
            case 'approved':
              if(trace.start)trace.approvals.push({...s,receivedAtMs});
              break;
            case 'frame':
              if(trace.start&&s.step>trace.start.step)trace.frames.push({...s,receivedAtMs});
              break;
            case 'reject':trace.rejections.push(s.failure);if(s.replay)trace.replay=s.replay;break;
            case 'profile':trace.profile=s.profile;break;
            case 'sample':
              if(trace.backend&&trace.backend!==s.backend)trace.invalid='계산 장치 변경';
              trace.reason=s.reason;
              if(trace.sentAtMs)trace.samples.push({receivedAtMs,step:s.step,batchCap:s.batchCap,time:s.time,ms:s.ms,a:s.totals.a,
                created:s.created,residual:s.totals.residual,backend:s.backend});
              break;
            case 'error':trace.invalid=s.reason;break;
          }
        });
      }
      if(this.trace&&m.type==='control'&&m.inlet?.pour)this.trace.sentAtMs=stamp();
      if(this.trace?.start&&m.type==='run'&&(!m.playing||!m.visible||m.speed!==1))this.trace.invalid='일시정지 또는 재생 변경';
      return super.postMessage(m,...rest);
    }
  };
}

export async function prepareSupply(page,mode,device='resident'){
  await page.evaluate(instrument);
  await page.locator('#l-options summary').click();
  await page.selectOption('#l-mode',mode);
  await page.selectOption('#l-quality','1');
  await page.evaluate(()=>{
    document.getElementById('l-quality').addEventListener('change',()=>{
      if(window.trace)window.trace.invalid='측정 중 표시 품질 변경';
    });
  });
  await page.selectOption('#l-device',device);
  await page.fill('#l-fill','0');
}
export async function checkFirst(page){
  await page.waitForFunction(()=>window.trace?.reason!=null);
  await page.click('#l-pour');
  await page.waitForTimeout(6300);
  const trace=await page.evaluate(()=>window.trace);
  if(trace.mode!=='realtime'||trace.fill!==0||trace.rate!==50||trace.mm!==5||!trace.clickAtMs)
    throw Error('최초 설정 또는 급수 클릭 누락');
  const click=validateSupply({...trace,start:{...trace.start,appliedAtMs:trace.clickAtMs}});
  const applied=validateSupply(trace);
  const shown=trace.frames.find(f=>f.step>=trace.approvals.find(a=>a.created>0)?.step);
  console.log(JSON.stringify({backend:trace.backend,reason:trace.reason,click,applied,
    firstDisplayMs:shown?shown.completedAtMs-trace.clickAtMs:null}));
  return click.pass&&applied.pass;
}
export async function collectSupply(page,kind,profile=false,adaptive=true,device){
  await page.evaluate(plan=>{window.trace=null;window.plan=plan;},{kind,profile:profile&&process.argv.includes("--profile-batch")?"batch":profile,adaptive,device,
    partialRows:process.argv.includes("--partial-rows"),maxBatchSteps:Number(process.argv.find(x=>x.startsWith("--batch="))?.split("=")[1])||undefined,stableCells:process.argv.includes('--stable-cells'),
    indirect:process.argv.includes('--indirect'),reuseSteps:!process.argv.includes('--single-list')});
  await page.click('#l-apply');
  await page.waitForFunction(()=>window.trace?.invalid||window.trace?.reason!=null);
  if(!await page.evaluate(()=>!!trace.invalid)){
    // 앞 실험이 수치 오류로 정지했더라도 다음 독립 시험은 재생 상태에서 시작한다.
    if(await page.textContent('#l-play')==='재생')await page.click('#l-play');
    await page.click('#l-pour');
    await page.waitForFunction(()=>{
      const t=window.trace;
      if(t.invalid)return true;
      const now=performance.timeOrigin+performance.now();
      if(!t.start)return now-t.sentAtMs>6500;
      if(document.querySelector('#l-play').textContent==='재생'){
        t.invalid='급수 중 재생 정지';return true;
      }
      if(t.backend==='CPU'&&t.kind!=='real')return true;
      const elapsed=now-t.start.appliedAtMs;
      if(t.kind==='real')return elapsed>=6200;
      const last=t.approvals.at(-1);
      const target=['audit','sweep'].includes(t.kind)?.25:6;
      return elapsed>120000||last&&(last.block||last.time-t.start.time>=target-.0000005);
    },null,{polling:50,timeout:125000});
  }
  return page.evaluate(()=>window.trace);
}

export function printProfile(trace){
  const {approvals,samples,frames,start,backend,reason,profile,invalid}=trace;
  const begin=start?.appliedAtMs??trace.sentAtMs;
  const costs=samples.map(s=>s.ms).filter(Number.isFinite).sort((a,b)=>a-b);
  const stats={backend,reason,invalid,rejections:trace.rejections,measured:!!start,approvals:approvals.length,
    first:samples[0],last:samples.at(-1),hostMedianMs:costs[Math.floor(costs.length/2)]??null,
    display:displayStats(frames,begin,6000,approvals),profile:profile??null};
  console.log(JSON.stringify(stats));
}

export function seriesSummary(rows,runs,metric,high=true){
  if(rows.length!==runs||rows.some(r=>!r.safe))return null;
  const values=rows.map(metric);
  if(!values.length||values.some(v=>!Number.isFinite(v)))return null;
  values.sort((a,b)=>a-b);
  const n=values.length;
  return {median:(values[(n-1)>>1]+values[n>>1])/2,worst:values[high?0:n-1]};
}

export async function checkSupply(page,{mode,runs,kind,device}){
  await prepareSupply(page,mode,device);
  async function run(k,index,adaptive=true){
    const trace=await collectSupply(page,k,false,adaptive,device);
    const {mm,backend,reason,samples,fill,height,rate,nozzle}=trace;
    if(trace.mode!==mode||fill!==0||height!==.17||rate!==50||nozzle!==-.08)trace.invalid='실험 조건 불일치';
    if(!backend?.startsWith('WebGPU'))trace.invalid=reason||'WebGPU 미지원';
    const row=validateSupply(trace);
    row.batchCaps=[...new Set(samples.map(r=>r.batchCap).filter(Number.isInteger))];
    const sample=samples.findLast(s=>s.step<=trace.start?.step+row.steps);
    const request={device,worker:trace.worker,fill,height,rate,nozzle,seed:17,capacity:trace.capacity,
      stableCells:process.argv.includes('--stable-cells'),reuseSteps:!process.argv.includes('--single-list'),
      indirect:process.argv.includes('--indirect')};
    console.log(JSON.stringify({mode,mm,backend,reason,index,adaptive,kind:k,request,rejections:trace.rejections,...row,lastSampleA:sample?.a,lastSampleStep:sample?.step}));
    return {...row,backend,worker:trace.worker};
  }
  if(['audit6','sweep'].includes(kind))return run(kind,1);
  const real=[],sim=[],warmups=[];
  for(const k of ['real','sim']){
    if(kind&&kind!==k)continue;
    const list=k==='real'?real:sim;
    for(let i=runs===5?0:1;i<=runs;i++){
      const row=await run(k,i);
      if(i)list.push(row);
      else warmups.push(row);
      // 실패한 작업은 중단하되 새 실험으로 다음 독립 회차도 측정한다.
    }
  }
  let audit;
  if(!kind||kind==='audit'){
    const a=await run('audit',1),reference=await run('audit',1,false);
    const levelError=Math.abs(a.level-reference.level),peakIncrease=a.peak-reference.peak;
    const pass=a.worker===reference.worker&&(!real.length||a.worker===real[0].worker)&&a.pass&&reference.pass&&Number.isFinite(a.level)&&Number.isFinite(reference.level)&&
      levelError<=(mode==='realtime'?.0025:.002)&&peakIncrease<=.005;
    audit={pass,levelError,peakIncrease};
  }
  const results={mode,device,realCount:real.length,simCount:sim.length,
    realMl:seriesSummary(real,runs,r=>r.ml),progress:seriesSummary(real,runs,r=>r.progress),
    fps:seriesSummary(real,runs,r=>r.display?.fps),p95:seriesSummary(real,runs,r=>r.display?.p95,false),
    simMs:seriesSummary(sim,runs,r=>r.elapsedMs,false),audit,...qualifySeries(real,sim,audit)};
  if(warmups.some(row=>!row.safe)){
    results.safe=false;
    results.pass=false;
    results.warmupErrors=warmups.filter(row=>!row.safe).map(row=>row.errors);
  }
  console.log('급수·표시·단기 관통 및 수치 대조',JSON.stringify(results));
  return results;
}
