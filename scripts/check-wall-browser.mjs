// 배포된 벽면 연구와 검증 화면을 Chrome에서 실행하고 내려받은 수치 기록을 대조한다.
import {createRequire} from 'node:module';
import {readFile,readdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {preview} from 'vite';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const outDir=process.env.FLOW_BENCH_DIST??'dist';
const server=await preview({build:{outDir},preview:{port:0,host:'127.0.0.1',open:false}});
let browser;
try{
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:950}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  const wait=n=>page.waitForTimeout(n),click=id=>page.click('#'+id);
  const sel=(id,v)=>page.selectOption('#'+id,v),get=id=>page.textContent('#'+id);
  await page.goto(server.resolvedUrls.local[0],{waitUntil:'networkidle'});
  await click('flow-tab');
  await sel('model','car');
  await sel('geometry','detail');
  await sel('backend','webgpu');
  await sel('surface-mode','wall');
  await page.locator('#wall-study summary').click();
  await sel('wall-levels','128');
  await sel('wall-collision','trt');
  await click('wall-shift');
  await click('wall-refine');
  await page.fill('#degrees','45');
  await page.press('#degrees','Enter');
  await click('wall-run');
  await page.waitForFunction(()=>!document.querySelector('#save-flow').hidden||document.querySelector('#flow-status').textContent.includes('실패'),null,{timeout:480000});
  console.log('status',await get('flow-status'),(await get('grid-evidence')).slice(0,400));
  if(await page.isHidden('#save-flow'))throw Error(await get('flow-status'));
  const [download]=await Promise.all([page.waitForEvent('download'),click('save-flow')]);
  const report=JSON.parse(await readFile(await download.path(),'utf8'));
  const {applied,surfaceStudy:s,pressureRefinement}=report.diagnostics;
  assert.equal(report.schemaVersion,'4.0');
  assert.equal(report.angle,45);
  const row=report.diagnostics.rows.at(-1);
  assert.equal(row.wallStatus,s.status);
  assert.equal(row.mae,s.mae);
  assert.equal(row.levelAreas[0].d,128);
  assert.equal(row.window.state,'stable');
  assert.ok((await get('grid-evidence')).includes('Cd '+row.Cd.toFixed(5)));
  assert.equal(applied.population,'shifted');
  assert.equal(applied.collision,'trt');
  assert.ok(pressureRefinement);
  assert.equal(s.gpu.used,true,s.gpu.reason);
  assert.equal(s.gpu.searchMismatch,0);
  assert.ok(s.gpu.searchChecked>0&&s.gpu.qrRows>0&&s.gpu.maxCpError<=1e-4);
  assert.equal(s.gpu.partial?.matches,true,JSON.stringify(s.gpu));
  assert.equal(s.gpu.checked,s.valid);
  const contributors=Object.entries(s.byPart).map(([id,p])=>({id,mae:p.mae,contribution:p.contribution}))
    .sort((a,b)=>b.contribution-a.contribution).slice(0,5);
  console.log(JSON.stringify({mae:s.mae,coverage:s.coverage,status:s.status,gpu:s.gpu,quality:s.quality,contributors}));
  assert.ok(await page.isVisible('#wall-map'));
  await sel('wall-map-mode','signed');
  await sel('wall-part','car0');
  assert.ok((await get('wall-detail')).includes(s.byPart.car0.mae.toFixed(5)));
  await sel('wall-map-mode','absolute');
  assert.match(await get('flow-legend'),/절대 차이/);
  await click('pipe-tab');
  await click('flow-tab');
  assert.equal(await page.inputValue('#wall-part'),'car0');
  await page.setViewportSize({width:390,height:844});
  await wait(300);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.setViewportSize({width:1440,height:950});
  await page.locator('#validation-panel summary').first().click();
  for(const id of ['ahmed25','naca0012']){
    await sel('case-id',id);
    await click('validate');
    await page.waitForFunction(()=>document.querySelector('#stop-validation').hidden);
    assert.match(await get('validation-results'),/형상 통과 · 물리 판정 비교 불가/);
  }
  await sel('case-id','dfg');
  await sel('dfg-profile','target');
  await sel('dfg-lattice','D2Q9');
  await page.locator('#dfg-options summary').click();
  await sel('dfg-wall','bfl2');
  await sel('dfg-lattice','D3Q19');
  assert.equal(await page.inputValue('#dfg-wall'),'bfl');
  await sel('dfg-lattice','D2Q9');
  await sel('dfg-wall','bfl2');
  await sel('dfg-probe','both');
  await sel('dfg-speed','0.01');
  await click('validate');
  await wait(800);
  await click('stop-validation');
  assert.match(await get('validation-state'),/중단/);
  // 배포된 Worker에서 WebGPU 미지원과 고정 실행 거절을 같은 입력으로 재현한다.
  const worker=(await readdir(outDir+'/assets')).find(p=>/^flow\.worker-.*\.js$/.test(p));
  assert.ok(worker);
  const [fallback,fixed]=await page.evaluate(async worker=>{
    const url=new URL('/assets/'+worker,location.href);
    const script="Object.defineProperty(navigator,'gpu',{value:undefined});await import("+
      JSON.stringify(url.href)+");postMessage({type:'ready'});";
    const local=URL.createObjectURL(new Blob([script],{type:'text/javascript'}));
    try{
      return await Promise.all([false,true].map(benchmark=>new Promise((resolve,reject)=>{
        const w=new Worker(local,{type:'module'});
        const timer=setTimeout(()=>{w.terminate();reject(Error('CPU 복귀 시간 초과'));},30000);
        w.onerror=e=>{clearTimeout(timer);w.terminate();reject(Error(e.message));};
        w.onmessage=({data:r})=>{
          if(r.type==='ready')w.postMessage({type:'start',jobId:2,schemaVersion:'4.0',modelId:'car',
            enabledParts:['mirror','spoiler'],airFromDeg:45,visible:true,requestedBackend:'webgpu',
            requestedGrid:'local',requestedQuality:'high',requestedGeometry:'detail',gridPolicy:'adaptive',
            surfaceMode:'wall',maxD:128,population:'shifted',study:{levels:[64,128],collision:'trt'},
            blockMode:'tiles',sparse:true,benchmarkSteps:benchmark?2128:undefined});
          if(r.type==='selected'||r.type==='error'){
            clearTimeout(timer);w.terminate();
            resolve({backend:r.backend,applied:r.applied,reason:r.reason??r.message});
          }
        };
      })));
    }finally{URL.revokeObjectURL(local);}
  },worker);
  assert.equal(fallback.backend,'cpu');
  assert.equal(fallback.applied.surfaceMode,'vertex');
  assert.equal(fallback.applied.population,'raw');
  assert.equal(fallback.applied.study,undefined);
  assert.match(fallback.reason,/CPU/);
  assert.match(fixed.reason,/비교 불가/);
  assert.deepEqual(errors,[]);
  console.log('벽면 연구·차이 지도·형상 검증·원통 중단 통과');
}finally{
  await browser?.close();
  await server.close();
}
