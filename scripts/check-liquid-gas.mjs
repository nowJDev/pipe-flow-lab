// 같은 두 상의 승인 배치에서 WebGPU 라벨과 CPU의 질량·대기 연결을 비교한다.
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
  await page.route('**/gas-check',route=>route.fulfill({contentType:'text/html',
    body:'<!doctype html><link rel="icon" href="data:,"><title>기체 연결 시험</title>'}));
  await page.goto(server.resolvedUrls.local[0]+'gas-check');
  const results=await page.evaluate(async()=>{
    const {particles}=await import('/src/simulation/liquid/particles.js');
    const {tank,stepTwo,phaseStep,pocketSpacing,pocketCases}=await import('/src/simulation/liquid/phases.js');
    const {pairs}=await import('/src/simulation/liquid/neighbors.js');
    const {compareGasGPU}=await import('/src/simulation/liquid/pockets.js');
    const adapter=await navigator.gpu?.requestAdapter();
    if(!adapter)throw Error('WebGPU 어댑터 없음');
    const device=await adapter.requestDevice(),rows=[];
    try{
      device.pushErrorScope('validation');
      for(const scenario of Object.keys(pocketCases)){
        const s=particles(180000,pocketSpacing(scenario)/1000);
        Object.assign(s,{model:'pockets',scenario,ratio:10});
        tank(s);stepTwo(s,phaseStep(s));
        const {agrees,components,passes}=await compareGasGPU(device,s,pairs(s));
        const massG=components.reduce((sum,p)=>sum+p.massG,0),expected=s.mass0[1]*s.unit*s.ref[1]/1000;
        rows.push({scenario,agrees,passes,components:components.length,outer:components.filter(c=>c.outer).length,
          massG,errorG:Math.abs(massG-expected)});
      }
      const error=await device.popErrorScope();
      if(error)throw Error(error.message);
      return rows;
    }finally{device.destroy();}
  });
  console.log(JSON.stringify({chrome:browser.version(),results}));
  assert.equal(results.length,10);
  for(const row of results)assert.ok(row.agrees&&row.errorG<1e-6,row.scenario);
  assert.deepEqual(errors,[]);
}finally{await browser.close();await server?.close();}
