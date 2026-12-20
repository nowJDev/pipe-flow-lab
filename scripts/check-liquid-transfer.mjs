// 실제 Chrome에서 출구별 낙하 비용을 CPU와 대조하고 취소 이후의 후보 폐기를 확인한다.
import {createRequire} from 'node:module';
import {createServer} from 'vite';
import assert from 'node:assert/strict';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const browser=await chromium.launch({channel:'chrome',headless:true});
let server;
try{
  server=await createServer({base:'/',server:{host:'127.0.0.1',port:0,open:false,hmr:false}});
  await server.listen();
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.route('**/flight-check',route=>route.fulfill({contentType:'text/html',
    body:'<!doctype html><link rel="icon" href="data:,"><title>낙하 시험</title>'}));
  await page.goto(server.resolvedUrls.local[0]+'flight-check');
  const results=await page.evaluate(async()=>{
    const {evaluatePlans,agreeFlights,search}=await import('/src/simulation/liquid/transfer.js');
    const {experiment,control}=await import('/src/simulation/liquid/engine.js');
    const {vessel}=await import('/src/simulation/liquid/vessels.js');
    const adapter=await navigator.gpu?.requestAdapter();
    if(!adapter)throw Error('WebGPU 어댑터 없음');
    const device=await adapter.requestDevice(),rows=[];
    try{
      device.pushErrorScope('validation');
      const setup=(a,b)=>experiment({cups:[vessel(a,-.1),vessel(b,.1)],d:.005,capacity:16,fill:0});
      for(const [a,b] of [['glass','glass'],['banana','glass'],['heart','glass'],['boot','glass'],
        ['wateringCan','glass'],['glass','teapot'],['glass','honeycomb']])for(const from of [0,1]){
        const s=from?setup(b,a):setup(a,b);
        const cpu=await evaluatePlans(s,{from});
        const gpu=await evaluatePlans(s,{from,device,gpuBatch:3});
        rows.push({a,b,from,backend:gpu.backend,reason:gpu.fallback,count:cpu.scores.length,
          agrees:agreeFlights(cpu.scores,gpu.scores)&&JSON.stringify(cpu.plans)===JSON.stringify(gpu.plans)});
      }
      const s=setup('glass','glass');
      const pending=search(s,{device});
      control(s,{seq:1,id:0,pose:{...s.cups[0],a:.3}});
      const manual=(await pending).reason;
      const replacement=search(s,{device});
      s.cups=[vessel('tall',-.1),vessel('glass',.1)];
      const replaced=(await replacement).reason;
      const controller=new AbortController();
      const cancelled=search(s,{device,signal:controller.signal});
      controller.abort();
      const aborted=(await cancelled).reason;
      const {simulatePlans}=await import('/src/simulation/liquid/gpu/transfer.js');
      const trial=experiment({cups:[vessel('glass',-.1),vessel('glass',.1)],model:'pbf',mode:'realtime',
        capacity:16,d:.005,fill:1,rate:50,height:.17,nozzle:-.1});
      const action={from:0,start:0,home:null,points:[{...trial.cups[0],y:.006}],duration:0};
      const candidates=await simulatePlans(device,trial,[action,structuredClone(action)]);
      if(candidates.some(r=>r.backend!=='gpu'||r.steps<1||r.reason)||trial.step!==0||trial.n!==8)
        throw Error(JSON.stringify(candidates));
      const error=await device.popErrorScope();
      if(error)throw Error(error.message);
      return {rows,candidates,manual,replaced,aborted,time:s.time,angle:s.targets[0].a};
    }finally{device.destroy();}
  });
  console.log(JSON.stringify({chrome:browser.version(),...results}));
  assert.equal(results.rows.length,14);
  for(const row of results.rows)assert.ok(row.agrees&&row.backend==='gpu'&&row.count>0,JSON.stringify(row));
  for(const key of ['manual','replaced','aborted'])assert.equal(results[key],'cancelled');
  assert.equal(results.time,0);assert.equal(results.angle,.3);
  assert.deepEqual(errors,[]);
}finally{await browser.close();await server?.close();}
