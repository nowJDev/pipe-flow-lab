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
      // 65번째 입자의 최대 압축이 비어 있는 마지막 레인에 가려지면 안 된다.
      const tail=mixed.mixedExperiment({cups:homes(['glass','honeycomb']),capacity:1024,model:'pbf',fill:8.125});
      tail.coarse.solid.fill(0);tail.coarse.solid[64]=1;
      const summary=await gpu.pressure(tail.levels,[],.001,.18);
      if(!(summary.peak>.1&&summary.groups===2&&summary.maxShift2>=0))
        throw Error('혼합 그룹 축약 누락');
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
      s.auditGpu=true;s.fullLayoutAudit=true;
      if(!mixed.splitFamily(s,0)||!mixed.splitFamily(s,0))throw Error('다중 분할 실패');
      await gpu.check(s);
      if(s.mixedStats.gpuFamilies!==2)throw Error('다중 분할 승인 실패');
      if(!mixed.mergeFamily(s,1)||!mixed.mergeFamily(s,2))throw Error('다중 병합 실패');
      await gpu.check(s);
      if(s.mixedStats.gpuMerges!==2||mixed.mixedTotals(s).residual)throw Error('GPU 병합 승인 실패');
      // 한 가족을 벌집 연결 영역 안으로 보내고 다시 빼서 이탈 8스텝 후에만 병합한다.
      const round=mixed.mixedExperiment({cups:homes(['glass','honeycomb']),capacity:64,model:'pbf',fill:.125});
      round.auditGpu=true;
      round.coarse.x[0]=round.cups[1].x;round.coarse.y[0]=.1;round.coarse.z[0]=0;
      round.coarse.inv.place[0]=0;round.coarse.inv.counts=[1,0,0,0];
      round.inv.counts=[8,0,0,0];
      round.coarse.v[0]=1.;
      for(let i=0;i<100&&!round.mixedStats.gpuMerges;i++)await mixed.mixedAdvanceGpu(round,.001,gpu,false);
      if(round.mixedStats.gpuFamilies!==1||round.mixedStats.gpuMerges!==1||round.n!==1||
        round.mixedStats.layoutReadBytes!==32||mixed.mixedTotals(round).residual)
        throw Error('GPU 분할·병합 왕복 실패 · '+JSON.stringify(round.mixedStats));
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
