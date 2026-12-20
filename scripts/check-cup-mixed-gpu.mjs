// Chrome에서 동일한 혼합 배열의 GPU 압력·위치·속도 보정과 CPU 결과를 대조한다.
import {createServer} from 'vite';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const server=await createServer({server:{port:0,host:'127.0.0.1',hmr:false}});
let browser;
try{
  await server.listen();
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage();
  page.on('console',m=>{if(m.type()==='error')console.error(m.text());});
  await page.goto(server.resolvedUrls.local[0]+'@vite/client');
  const rows=await page.evaluate(async()=>{
    const liquid='/src/simulation/liquid/';
    const {homes}=await import(liquid+'controls.js');
    const {mixedGpuProbe}=await import(liquid+'mixed-gpu.js');
    const mixed=await import(liquid+'mixed.js');
    const gpu=await mixedGpuProbe();
    if(!gpu)throw Error('WebGPU 미지원');
    if(!mixed.mixedAdvanceGpu||!gpu.pressure)throw Error('혼합 GPU 압력 경로 누락');
    try{
      const rows=[];
      for(const kind of ['coarse','fine','interface']){
        const a=mixed.mixedExperiment({cups:homes(['glass','honeycomb']),capacity:20000,model:'pbf',
          fill:kind==='interface'?.25:20,uniformFine:kind==='fine'});
        if(kind==='interface'){
          const c=a.coarse;
          c.x[0]=0;c.x[1]=.0055;c.y[0]=c.y[1]=.2;c.z[0]=c.z[1]=0;
          c.inv.place.fill(0);c.inv.counts=[2,0,0,0];
          if(!mixed.splitFamily(a,0))throw Error('경계 분할 실패');
          c.u[0]=-.1;
        }
        const b=mixed.restoreMixed(mixed.mixedCheckpoint(a));
        const dt=mixed.mixedAdvance(a);
        const gpuDt=await mixed.mixedAdvanceGpu(b,Infinity,gpu);
        if(dt!==gpuDt)throw Error('같은 입력의 스텝 불일치');
        let dx=0,dv=0,rho=0;
        a.levels.forEach((c,k)=>{
          const d=b.levels[k];
          for(let i=0;i<c.n;i++){
            for(const key of ['x','y','z'])dx=Math.max(dx,Math.abs(c[key][i]-d[key][i]));
            for(const key of ['u','v','w'])dv=Math.max(dv,Math.abs(c[key][i]-d[key][i]));
            rho=Math.max(rho,Math.abs(c.rho[i]-d.rho[i]));
          }
        });
        rows.push({kind,dx,dv,rho,passes:b.mixedStats.gpuPressure,compression:b.compression});
      }
      const s=mixed.mixedExperiment({cups:homes(['glass','honeycomb']),capacity:64,model:'pbf',fill:.25});
      const c=s.coarse;
      c.x[0]=0;c.x[1]=.02;c.y[0]=c.y[1]=.21;c.z[0]=c.z[1]=0;
      c.inv.place.fill(0);c.inv.counts=[2,0,0,0];
      s.auditGpu=true;
      if(!mixed.splitFamily(s,0)||!mixed.splitFamily(s,0))throw Error('다중 분할 실패');
      await gpu.check(s);
      if(s.mixedStats.gpuFamilies!==2)throw Error('다중 분할 승인 실패');
      if(!mixed.mergeFamily(s,1)||!mixed.mergeFamily(s,2))throw Error('다중 병합 실패');
      await gpu.check(s);
      if(s.mixedStats.gpuMerges!==2||mixed.mixedTotals(s).residual)throw Error('GPU 병합 승인 실패');
      const worker=new Worker(liquid+'mixed.worker.js',{type:'module'});
      try{
        const result=await new Promise((resolve,reject)=>{
          const send=event=>worker.postMessage({...event,jobId:7});
          const timeout=setTimeout(()=>reject(Error('혼합 Worker 응답 지연')),20000);
          worker.onerror=e=>reject(Error(e.message));
          worker.onmessage=({data:r})=>{
            if(r.type==='error')reject(Error(r.reason));
            else if(r.step){
              clearTimeout(timeout);resolve(r);
            }else send({type:'run',visible:true,playing:true,speed:1});
          };
          send({type:'init',spec:{model:'pbf',device:'auto',cups:homes(['honeycomb','glass']),fill:20,capacity:20000}});
        });
        if(!result.mixedStats.gpuPressure||result.totals.expected!==20||result.totals.residual||
          !(Math.abs(result.time-result.clock.acceptedS)<1e-9))throw Error('Worker GPU 승인 불일치 · '+result.reason);
      }finally{worker.terminate();}
      return rows;
    }finally{gpu.dispose();}
  });
  console.log(JSON.stringify(rows));
  for(const r of rows){
    assert.ok(r.passes>0&&r.compression<=.02);
    assert.ok(r.dx<=1e-7&&r.dv<=1e-4&&r.rho<=1e-5);
  }
}finally{await browser?.close();await server.close();}
