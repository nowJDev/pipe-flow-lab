// 같은 초기 상태에서 CPU와 혼합 및 상주 DFSPH의 밀도·발산·입자 오차를 대조한다.
import {createRequire} from 'node:module';
import {createServer} from 'vite';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const server=await createServer({server:{host:'127.0.0.1',port:0,open:false,hmr:false}});
let browser;
try{
  await server.listen();
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage();
  page.on('console',m=>{if(['error','warning'].includes(m.type()))console.error(m.text());});
  await page.goto(server.resolvedUrls.local[0]);
  const rows=await page.evaluate(async()=>{
    const base='/src/simulation/liquid/';
    const {runner}=await import(base+'runner.js');
    const {vessel}=await import(base+'vessels.js');
    const {createResidentDF}=await import(base+'gpu/dfsph-resident.js');
    const {particles,add}=await import(base+'particles.js');
    const rows=[];
    for(const mm of [5,4]){
      const spec={model:'dfsph',sigma:0,mm,fill:50,limit:50,cups:[vessel('glass'),vessel('glass',.16)]};
      const runs=[];
      try{
        for(const device of ['cpu','webgpu','resident'])runs.push(await runner(structuredClone({...spec,device})));
        const ref=runs[0].state;
        for(const dt of [.0005,.00025,.0005]){
          for(const [i,r] of runs.entries()){
            const state=r.state,start=performance.now();
            await r.advance(state,dt);
            const elapsedMs=performance.now()-start;
            const peak=keys=>Math.max(...keys.map(key=>state[key].subarray(0,state.n)
              .reduce((v,x,j)=>Math.max(v,Math.abs(x-ref[key][j])),0)));
            const {volume,divergence,failed,reused,resident}=state.df;
            const location=peak(['x','y','z']),velocity=peak(['u','v','w']),density=peak(['rho']);
            const pass=state.step===ref.step&&!failed&&volume.ok&&divergence.ok&&
              (i===0||state.backend==='WebGPU')&&(i!==2||resident&&(ref.step===1||reused))&&
              location<1e-6&&velocity<1e-4&&density<1e-4;
            rows.push({mm,dt,step:state.step,backend:state.backend,reason:state.reason,elapsedMs,
              volume,divergence,location,velocity,density,reused,pass});
          }
        }
      }finally{for(const run of runs)run.dispose();}
    }
    const isolated=particles(8,.005),gpu=await createResidentDF();
    try{
      add(isolated,0,.03,0);
      add(isolated,.01,.03,0);
      try{await gpu.solveStep(isolated,.001);}
      catch(e){rows.push({reason:e.message,pass:/분모/.test(e.message)&&isolated.step===0});}
      if(rows.length!==19)throw Error('분모 퇴화 미검출');
    }finally{gpu.dispose();}
    return rows;
  });
  for(const row of rows)console.log(JSON.stringify(row));
  if(!rows.every(r=>r.pass))process.exitCode=1;
}finally{
  await browser?.close();
  await server.close();
}
