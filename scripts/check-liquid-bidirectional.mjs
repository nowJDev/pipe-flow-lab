// 실제 Chrome에서 좌우 용기를 교체하고 급수 직후 물이 가라앉은 다음 양방향 이송 결과를 비교한다.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {attemptWindow} from '../src/simulation/liquid/gpu/profile.js';
import {observation} from '../src/simulation/liquid/stability.js';
import {preview} from 'vite';

const browser=await chromium.launch({channel:'chrome',headless:true});
const server=await preview({build:{outDir:process.env.LIQUID_DIST||'dist'},preview:{port:0,host:'127.0.0.1',open:false}});
try{
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  page.setDefaultTimeout(120000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    window.Worker=class extends Worker{
      constructor(...args){
        super(...args);
        this.addEventListener('message',({data:s})=>{
          if(s.type==='error'&&s.jobId!=null){window.fault=s.reason;window.failure=s.failure;}
          if(s.type!=='sample'||!s.totals||!s.cups?.length||s.jobId<window.sample?.jobId)return;
          window.sample=s;
        });
      }
    };
  });
  const url=new URL(server.resolvedUrls.local[0]);
  for(const name of ['predict','midpoint'])if(process.argv.includes('--'+name))url.searchParams.set(name,'1');
  await page.goto(url.href);
  await page.click('#liquid-tab');
  await page.waitForFunction(()=>window.sample);
  if(process.argv.includes('--resident')){
    const first=await page.evaluate(()=>sample.jobId);
    await page.evaluate(()=>{
      document.querySelector('#l-device').value='resident';
      document.querySelector('#l-apply').click();
    });
    await page.waitForFunction(id=>sample.jobId>id,first);
  }
  const select=async(id,type)=>{
    await page.selectOption('#l-cup',String(id));
    if(await page.inputValue('#l-type')===type)return;
    const job=await page.evaluate(()=>sample.jobId);
    await page.selectOption('#l-type',type);
    await page.waitForFunction(job=>sample.jobId>job||document.querySelector('#l-use-auto').offsetWidth,job);
    if(await page.isVisible('#l-use-auto'))await page.click('#l-use-auto');
    await page.waitForFunction(([id,type,job])=>sample.jobId>job&&sample.cups[id].type===type&&sample.created===0,[id,type,job]);
  };
  const state=()=>page.evaluate(()=>{
    if(window.fault)throw Error(window.fault);
    const {a,b,tray,air,residual,leaks}=sample.totals;
    return {a,b,bridgeSteps:sample.bridgeSteps,attempts:sample.attempts,approvedAtMs:sample.approvedAtMs,jobId:sample.jobId,epoch:sample.epoch,time:sample.time,tray,air,residual,leaks:sample.resident?null:leaks,backend:sample.backend,block:sample.block,
      poses:sample.cups.map(c=>[c.x,c.y,c.z,c.rx||0,c.ry||0,c.a])};
  });
  const trials=[
    ['beaker','mug',1,2],['mug','bottle',1,5],
    ['teapot','glass',1,10],['teapot','beaker',1,2],['teapot','paper',1,5],
    ['glass','bottle',0,20],['glass','honeycomb',0,5],['honeycomb','glass',1,5],
    ['glass','beaker',0,50]
  ];
  const failures=[];
  if(process.argv.includes('--only-large'))trials.length=0;
  if(process.argv.includes('--large')||process.argv.includes('--only-large'))for(const ml of [20,40,65,85])for(const id of [0,1])trials.push(['glass','honeycomb',id,ml]);
  const settling=process.argv.includes('--settle');
  if(settling)trials.splice(0,trials.length,['glass','beaker',0,100],['glass','beaker',0,200],
    ['glass','honeycomb',0,300],['beaker','honeycomb',0,300]);
  if(process.argv.includes('--smoke'))trials.splice(0,trials.length,['mug','bottle',1,5],['glass','honeycomb',0,5],['glass','honeycomb',1,5]);
  if(process.argv.includes('--stress'))trials.splice(0,trials.length,...[65,85].flatMap(ml=>[0,1].map(id=>['glass','honeycomb',id,ml])));
  if(process.argv.includes('--high'))trials.splice(0,trials.length,...[0,1].map(id=>['glass','honeycomb',id,85]));
  for(const [a,b,id,ml] of trials){
    try{
      await select(0,id?b:a);
      await select(1,id?a:b);
      // 같은 배치에서 방향만 바꿀 때도 빈 컵부터 다시 시작한다.
      const job=await page.evaluate(()=>sample.jobId);
      await page.click('#l-reset');
      await page.waitForFunction(job=>sample.jobId>job&&!sample.created,job);
      await page.selectOption('#l-cup',String(id));
      await page.fill('#l-dose',String(ml));
      const tap=performance.now();
      await page.click('#l-pour');
      await page.waitForFunction(()=>window.fault||sample.supply.dose&&!sample.pour);
      const stopped=await page.evaluate(()=>({time:sample.time,remaining:sample.supply.dose?.left,supply:sample.supply}));
      const supplyMs=performance.now()-tap;
      assert.equal(stopped.remaining,0);
      assert.ok(Math.abs(stopped.supply.requestedMl-ml)<1e-7);
      assert.ok(Math.abs(stopped.supply.createdMl+stopped.supply.remainderMl+stopped.supply.unsentMl-ml)<1e-7);
      assert.equal(stopped.supply.unsentMl,0);
      if(settling){
        const start=await state();
        await page.waitForFunction(time=>window.fault||sample.time>=time+1.2,start.time);
        const after=await state(),windowStats=attemptWindow(start,after);
        const result={a,b,id,ml,backend:after.backend,supplyMs,settleMs:windowStats?.ms,
          rejected:windowStats?.rejected,count:windowStats?.count,residual:after.residual,air:after.air,tray:after.tray,
          status:observation(start,after,1.2)};
        console.log(JSON.stringify(result));
        if(result.status!=='complete'||after.block)failures.push([a,b,id,ml]);
        continue;
      }
      await page.waitForFunction(time=>window.fault||sample.time>=time+.58,stopped.time);
      const before=await state();
      const source=id?'b':'a',target=id?'a':'b';
      assert.ok(before[source]>0&&!before[target]);
      const tilt=performance.now();
      await page.click(id?'#l-back':'#l-transfer');
      await page.waitForFunction(id=>window.fault||sample.active===id,id);
      await page.waitForFunction(()=>window.fault||sample.active==null);
      const transferMs=performance.now()-tilt;
      const end=await page.evaluate(()=>sample.time);
      const atReturn=await state();
      await page.waitForFunction(time=>window.fault||sample.time>=time+1.5,end);
      const after=await state();
      const received=after[target]-before[target],ratio=received/before[source];
      const home=after.poses[id].every((v,i)=>Math.abs(v-before.poses[id][i])<1e-6);
      const follow=observation(atReturn,after,1.5);
      const stats=attemptWindow(before,atReturn);
      const recovered=Object.values(stats?.bins||{}).reduce((sum,x)=>sum+(x.recoveredSteps||0),0);
      const result={a,b,id,ml,supplyMs,transferMs,follow,bridgeSteps:after.bridgeSteps,recovered,rejectRate:stats?.rejectRate,atReturn:atReturn[target],beforeAir:before.air,backend:before.backend,initial:before[source],received,remaining:after[source],
        tray:after.tray,air:after.air,ratio,home,leaks:after.leaks,residual:after.residual,block:after.block};
      console.log(JSON.stringify(result));
      if(follow!=='complete'||before.jobId!==after.jobId||before.epoch!==after.epoch||!home||after.leaks||after.residual||after.block||ratio<.99||ratio>1+1e-7||before.tray)failures.push([a,b,id,ml]);
    }catch(error){
      const reason=await page.evaluate(()=>({fault:window.fault,failure:window.failure,backend:sample?.backend,reason:sample?.reason,step:sample?.step,time:sample?.time}));
      console.error(JSON.stringify({a,b,id,ml,...reason,error:error.message}));
      failures.push([a,b,id,ml,error.message]);
      await page.evaluate(()=>{window.fault=null;window.failure=null;});
    }
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(failures,[]);
}finally{
  await browser.close();
  await server.close();
}
