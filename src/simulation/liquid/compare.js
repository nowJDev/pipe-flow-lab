// 동일한 시드와 기울임 경로로 두 용기를 독립적으로 적분한다.
import {vessel,capacity} from './vessels.js';
import {quality} from './backend.js';
import {retryStep} from './checkpoint.js';
import {experiment,cpuStep,prepare} from './engine.js';
import {measure,totals} from './inventory.js';
import {spacingPlan} from './gallery.js';

export function compareInputs(spec,fraction){
  const {cups,fill}=spec,plan=spacingPlan(cups,spec.mm);
  if(!plan.ok)throw Error(plan.reason);
  if(cups.some(c=>['hourglass','funnel'].includes(c.type)))throw Error('밀폐 용기와 깔때기는 일반 따르기 비교에서 제외됩니다.');
  if(!fill)throw Error('초기량을 0 mL보다 크게 설정하세요.');
  const ratio=fill/capacity(cups[0]);
  return cups.map(c=>({...quality(plan.mm),cups:[vessel(c.type,0,.18)],model:'pbf',fluid:spec.fluid,
    fill:fraction?ratio*capacity(c):fill}));
}

export function bootInputs(){
  return [0,Math.PI/2,Math.PI].map((ry,i)=>({
    ...quality(5),cups:[{...vessel('boot',0,.14),ry}],fill:150,model:'pbf',
    direction:['아래','옆','위'][i],
  }));
}

export function runOne(input,end=1.05,notify=()=>{}){
  const start=performance.now(),s=experiment(input),points=[];
  const initial=s.initial*s.unit;
  if(Math.abs(input.fill-initial)>s.unit+1e-8)throw Error('초기량을 줄여 주세요. 이 용기의 실제 충전량은 '+initial.toFixed(1)+' mL입니다.');
  let peak=0,t;
  function sample(){
    t=totals(s);
    points.push({time:s.time,ml:t.a,rate:t.outA??0});
    notify(s.time/end);
  }
  sample();
  while(s.time<end){
    if(s.step>12000)throw Error('시간 간격이 너무 작아 비교를 중단했습니다.');
    s.targets[0].a=input.direction?Math.max(0,Math.min(1,(s.time-1)/3))*Math.PI/3:
      Math.min(Math.PI/2,Math.max(0,s.time-.1)*2);
    const dt=prepare(s);
    cpuStep(s,dt);measure(s);
    const rate=totals(s).outA;
    peak=Math.max(peak,rate);
    if(s.time-points.at(-1).time>=.04||s.time>=end)sample();
  }
  return {type:s.cups[0].type,direction:input.direction,points,initial,remaining:t.a,peak,leaks:t.leaks,error:t.error,
    angle:s.inv.first?s.inv.first.angle*180/Math.PI:null,ms:performance.now()-start};
}

export async function compareSolvers(spec,checkpointsS,notify=()=>{}){
  const rows=[],plan=spacingPlan(spec.cups,spec.mm||5);
  if(!plan.ok)throw Error(plan.reason);
  for(const model of ['pbf','dfsph']){
    const s=experiment({...structuredClone(spec),...quality(plan.mm),model,sigma:0});
    const start=performance.now();
    s.pour=!!spec.pour;
    let peak=0;
    for(const end of checkpointsS){
      if(!Number.isFinite(end)||end<=s.time)throw Error('비교 시각 순서를 확인하세요.');
      while(end-s.time>1e-10){
        if(spec.direction)s.targets[0].a=Math.min(1,Math.max(0,(s.time-1)/3))*Math.PI/3;
        await retryStep(s,(b,f=1)=>prepare(b,f*(spec.dtFactor??1),end-b.time),cpuStep);
        measure(s);peak=Math.max(peak,s.compression);
        if(s.step%16===0)notify(Math.floor(50*((model==='dfsph'?1:0)+s.time/checkpointsS.at(-1))));
      }
      const t=totals(s);
      let top=-Infinity;
      for(let i=0;i<s.n;i++)if(s.inv.place[i]===1)top=Math.max(top,s.y[i]-s.cups[0].y);
      rows.push({model,time:s.time,...t,df:s.df,peak,msPerS:(performance.now()-start)/end,
        angle:s.inv.first?s.inv.first.angle*180/Math.PI:null,level:Number.isFinite(top)?top+s.d/2:null});
    }
  }
  return rows;
}
