// 공개 또는 로컬 경로에서 공유 메모리·장치 대체와 정지 메시의 실제 적용 상태를 확인한다.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {preview} from 'vite';
import {probeDevice} from '../src/runtime-support.js';
import {percentile95} from '../src/display-quality.js';

const hardware=process.argv.find(x=>x.startsWith('--hardware='))?.split('=')[1]??'unclassified';
if(!['integrated','discrete','unclassified'].includes(hardware))throw Error('실기기 분류 오류');
const soak=process.argv.includes('--soak');
const output=[];
function monitorLiquid(){
  const Base=window.Worker;
  window.Worker=class extends Base{
    postMessage(message,...rest){
      if(message.type==='init'&&message.spec?.model==='pbf'){
        const t=window.runtimeTrial={start:performance.now(),times:[],losses:0,recoveries:0,
          requestedDevice:message.spec.device,mode:message.spec.mode,interrupted:false};
        this.addEventListener('message',({data:r})=>{
          if(t!==window.runtimeTrial||message.jobId!==r.jobId)return;
          if(r.type==='error')t.error=r.reason;
          if(r.type!=='sample')return;
          if(document.hidden)t.interrupted=true;
          if(t.epoch!=null&&t.epoch!==r.epoch)t.recoveries++;
          if(t.gpu&&!r.resident)t.losses++;
          t.gpu=r.resident;t.epoch=r.epoch;
          const now=performance.now();
          if(t.lastStep!==r.step)t.times.push(now);
          t.first??=now;t.lastStep=r.step;t.last=now;t.simulationS=r.time;
          t.appliedDevice=r.backend;t.mm=r.d*1000;t.residual=r.totals?.residual;
          t.approvedAtMs=r.approvedAtMs;
        });
      }
      return super.postMessage(message,...rest);
    }
  };
}

const {chromium}=createRequire(import.meta.url)('playwright-core');
const pages=process.argv.includes('--pages');
const server=pages?null:await preview({preview:{host:'127.0.0.1',port:4193,open:false}});
const url=pages?'https://nowjdev.github.io/pipe-flow-lab/':server.resolvedUrls.local[0];
let browser;
try{
  browser=await chromium.launch({channel:'chrome',headless:true});
  for(const strip of pages?[false]:[false,true])for(const disable of [false,true]){
    const p=await browser.newPage({viewport:{width:1440,height:980}});
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    if(strip)await p.route('**/*',async route=>{
      if(route.request().resourceType()!=='document')return route.continue();
      const response=await route.fetch(),headers=response.headers();
      delete headers['cross-origin-opener-policy'];
      delete headers['cross-origin-embedder-policy'];
      await route.fulfill({response,headers});
    });
    if(disable)await p.addInitScript(()=>Object.defineProperty(navigator,'gpu',{value:undefined}));
    await p.addInitScript(monitorLiquid);
    await p.goto(url,{waitUntil:'networkidle'});
    await p.reload({waitUntil:'networkidle'});
    const isolated=await p.evaluate(()=>crossOriginIsolated);
    const probe=await p.evaluate(probeDevice);
    if(disable)assert.equal(probe.status,'unavailable');
    if(strip)assert.equal(isolated,false);
    const get=id=>p.textContent('#l-'+id);
    const has=(id,part)=>p.waitForFunction(([id,part])=>document.querySelector('#l-'+id)?.textContent.includes(part),[id,part]);
    const select=(id,value)=>p.selectOption('#l-'+id,value);
    await p.click('#liquid-tab');
    await has('status','입자');
    console.log(disable?'GPU API 숨김':'기본',await p.textContent('#runtime-support p'),await get('status'));
    const support=await p.textContent('#runtime-support p');
    if(!isolated)assert.match(support,/공유 메모리 미지원/);
    if(disable)assert.match(support,/WebGPU 미지원/);
    assert.equal(await p.inputValue('#l-fill'),'0');
    assert.equal(await p.inputValue('#l-mode'),'realtime');
    if(disable)assert.match(await get('status'),/CPU/);
    assert.equal(await p.locator('#l-type option').count(),28);
    await p.click('#l-options summary');
    for(const requested of disable?['auto']:['auto','cpu']){
      if(requested==='cpu'){
        await select('device','cpu');
        await p.click('#l-apply');
        await has('status','CPU');
      }
      await p.click('#l-pour');
      await has('reason','첫 물 표시');
      await p.waitForFunction(()=>window.runtimeTrial?.times.length>=5||window.runtimeTrial?.error);
      await p.click('#l-pour');
      assert.equal(await p.getAttribute('#l-pour','aria-pressed'),'false');
      if(soak&&!strip&&!disable&&requested==='auto')await p.waitForTimeout(30*60*1000);
      const {times,...trial}=await p.evaluate(()=>window.runtimeTrial);
      assert.ok(!trial.error,trial.error);
      assert.equal(trial.requestedDevice,requested);
      assert.equal(trial.mm,5);
      assert.equal(trial.residual,0);
      const durationMs=trial.last-trial.start;
      const row={...trial,environment:pages?'pages':'local',hardware,strip,probe,
        kind:disable?'hidden':requested==='cpu'?'cpu':hardware,initMs:trial.first-trial.start,
        durationMs,updates:times.length,p95:percentile95(times.slice(1).map((v,i)=>v-times[i])),
        throughput:durationMs>0?trial.simulationS*1000/durationMs:null};
      output.push(row);
      await p.click('#l-reset');
      await p.waitForFunction(()=>window.runtimeTrial?.lastStep!=null&&document.querySelector('#l-status').textContent.includes('0입자'));
    }
    if(!disable&&await p.evaluate(()=>Boolean(navigator.gpu))){
      await select('device','resident');
      await p.fill('#l-fill','100');
      await p.click('#l-apply');
      await has('status','800입자');
      if((await get('status')).includes('WebGPU')){
        // 복구본 저장과 화면 요청이 겹칠 수 있게 각 해상도에서 정지 직후 바로 전환한다.
        for(const n of [32,64,96]){
          if(n!==32)await p.click('#l-play');
          await p.click('#l-play');
          await select('display','mesh'+n);
          await has('note',n+'³ 적용');
          console.log(await get('note'));
          await select('display','surface');
        }
      }else console.log('GPU 정지 메시 미측정',await get('reason'));
    }
    await select('device','wasm');
    await p.click('#l-apply');
    await has('reason','시간 제어 모드 WASM 미지원');
    await select('mode','legacy');
    await select('spacing','5');
    await p.fill('#l-fill','100');
    await p.click('#l-apply');
    await p.waitForFunction(()=>/JS|스레드/.test(document.querySelector('#l-reason').textContent)&&
      !document.querySelector('#l-reason').textContent.includes('시간 제어')&&
      document.querySelector('#l-status').textContent.includes('800입자'));
    console.log('기존 병렬 요청', (await get('reason')).split('물리 Δt')[0]);
    if(!await p.evaluate(()=>crossOriginIsolated))assert.match(await get('reason'),/JS/);
    const panel=p.locator('#liquid-confidence');
    await panel.locator('summary').click();
    const download=p.waitForEvent('download');
    await panel.locator('button').click();
    const file=await download,parts=[];
    for await(const part of await file.createReadStream())parts.push(part);
    const record=JSON.parse(Buffer.concat(parts));
    assert.equal(record.schemaVersion,3);
    assert.equal(record.requestedDevice,'wasm');
    assert.ok(record.appliedDevice);
    const expected=process.argv.find(x=>x.startsWith('--revision='))?.split('=')[1];
    if(expected)assert.equal(record.codeVersion,expected);
    assert.ok((await panel.textContent()).includes(record.appliedDevice));
    console.log('근거 확인',record.codeVersion,record.requestedDevice,record.appliedDevice);
    for(const row of output.filter(r=>r.codeVersion===undefined)){
      row.codeVersion=record.codeVersion;
      console.log(JSON.stringify({P79:row}));
    }
    await p.click('#flow-tab');
    await p.selectOption('#arrow-density','600');
    assert.equal(await p.inputValue('#arrow-density'),'600');
    await p.click('#liquid-tab');
    await p.setViewportSize({width:390,height:844});
    await p.click('#flow-tab');await p.click('#pipe-tab');await p.click('#liquid-tab');
    assert.equal(await p.inputValue('#l-fill'),'100');
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.deepEqual(errors,[]);
    await p.close();
  }
}finally{
  await browser?.close();
  await server?.close();
}
