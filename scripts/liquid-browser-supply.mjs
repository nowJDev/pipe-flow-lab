// 실제 배포본의 Worker 적용·승인·표시 시각을 원래 메시지에서 수집한다.
import {displayStats} from '../src/simulation/liquid/validation.js';
import {validateSupply,qualifySeries} from '../src/simulation/liquid/qualification.js';

function instrument(){
  const stamp=()=>performance.timeOrigin+performance.now();
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden&&window.trace)window.trace.invalid='탭 숨김';
  });
  window.Worker=class extends window.Worker{
    postMessage(m,...rest){
      if(window.plan&&m.type==='init'&&m.spec?.device==='resident'){
        const {kind,profile,adaptive}=window.plan;
        window.plan=null;
        m={...m,spec:{...m.spec,validation:kind,profile,adaptive,seed:17}};
        const {mode,mm,capacity,fill,height,rate,nozzle}=m.spec;
        const trace=this.trace=window.trace={mode,mm,capacity,fill,height,rate,nozzle,jobId:m.jobId,kind,
          approvals:[],frames:[],samples:[]};
        this.addEventListener('message',({data:s})=>{
          if(trace!==window.trace||s.jobId!==trace.jobId)return;
          const receivedAtMs=stamp();
          switch(s.type){
            case 'ready':trace.backend=s.backend;break;
            case 'startSupply':trace.start=s;break;
            case 'approved':
              if(trace.start)trace.approvals.push({...s,receivedAtMs});
              break;
            case 'frame':
              if(trace.start&&s.step>trace.start.step)trace.frames.push({...s,receivedAtMs});
              break;
            case 'profile':trace.profile=s.profile;break;
            case 'sample':
              if(trace.backend&&trace.backend!==s.backend)trace.invalid='계산 장치 변경';
              trace.reason=s.reason;
              if(trace.sentAtMs)trace.samples.push({receivedAtMs,step:s.step,time:s.time,ms:s.ms,a:s.totals.a,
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

export async function prepareSupply(page,mode){
  await page.evaluate(instrument);
  await page.locator('#l-options summary').click();
  await page.selectOption('#l-mode',mode);
  await page.selectOption('#l-quality','1');
  await page.evaluate(()=>{
    document.getElementById('l-quality').addEventListener('change',()=>{
      if(window.trace)window.trace.invalid='측정 중 표시 품질 변경';
    });
  });
  await page.selectOption('#l-device','resident');
  await page.fill('#l-fill','0');
}
export async function collectSupply(page,kind,profile=false,adaptive=true){
  await page.evaluate(plan=>{window.trace=null;window.plan=plan;},{kind,profile,adaptive});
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
      const target=t.kind==='audit'?.25:6;
      return elapsed>120000||last&&(last.block||last.time-t.start.time>=target-.0000005);
    },null,{polling:50,timeout:125000});
  }
  return page.evaluate(()=>window.trace);
}

export function printProfile(trace){
  const {approvals,samples,frames,start,backend,reason,profile,invalid}=trace;
  const begin=start?.appliedAtMs??trace.sentAtMs;
  const costs=samples.map(s=>s.ms).filter(Number.isFinite).sort((a,b)=>a-b);
  const stats={backend,reason,invalid,measured:!!start,approvals:approvals.length,
    first:samples[0],last:samples.at(-1),hostMedianMs:costs[Math.floor(costs.length/2)]??null,
    display:displayStats(frames,begin,6000,approvals),profile:profile??null};
  console.log(JSON.stringify(stats));
}

function summary(values,high=true){
  if(!values.length||values.some(v=>!Number.isFinite(v)))return null;
  values.sort((a,b)=>a-b);
  const n=values.length;
  return {median:(values[(n-1)>>1]+values[n>>1])/2,worst:values[high?0:n-1]};
}

export async function checkSupply(page,{mode,runs,kind}){
  await prepareSupply(page,mode);
  async function run(k,index,adaptive=true){
    const trace=await collectSupply(page,k,false,adaptive);
    const {mm,backend,reason,samples,fill,height,rate,nozzle}=trace;
    if(trace.mode!==mode||fill!==0||height!==.17||rate!==50||nozzle!==-.08)trace.invalid='실험 조건 불일치';
    if(!backend?.startsWith('WebGPU'))trace.invalid=reason||'WebGPU 미지원';
    const row=validateSupply(trace);
    const sample=samples.findLast(s=>s.step<=trace.start?.step+row.steps);
    console.log(JSON.stringify({mode,mm,backend,reason,index,adaptive,kind:k,...row,lastSampleA:sample?.a,lastSampleStep:sample?.step}));
    return row;
  }
  const real=[],sim=[];
  for(const k of ['real','sim']){
    if(kind&&kind!==k)continue;
    const list=k==='real'?real:sim;
    for(let i=runs===5?0:1;i<=runs;i++){
      const row=await run(k,i);
      if(i)list.push(row);
      if(!row.safe)break;
    }
  }
  let audit;
  if(!kind||kind==='audit'){
    const a=await run('audit',1),reference=await run('audit',1,false);
    const levelError=Math.abs(a.level-reference.level),peakIncrease=a.peak-reference.peak;
    const pass=a.pass&&reference.pass&&Number.isFinite(a.level)&&Number.isFinite(reference.level)&&
      levelError<=(mode==='realtime'?.0025:.002)&&peakIncrease<=.005;
    audit={pass,levelError,peakIncrease};
  }
  const results={mode,realMl:summary(real.map(r=>r.ml)),progress:summary(real.map(r=>r.progress)),
    fps:summary(real.map(r=>r.display?.fps)),p95:summary(real.map(r=>r.display?.p95),false),
    simMs:summary(sim.map(r=>r.elapsedMs),false),audit,...qualifySeries(real,sim,audit)};
  console.log('급수·표시·단기 관통 및 수치 대조',JSON.stringify(results));
  return results;
}
