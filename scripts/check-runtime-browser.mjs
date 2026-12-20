// 공개 또는 로컬 경로에서 공유 메모리·장치 대체와 정지 메시의 실제 적용 상태를 확인한다.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {preview} from 'vite';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const pages=process.argv.includes('--pages');
const server=pages?null:await preview({preview:{host:'127.0.0.1',port:0,open:false}});
const url=pages?'https://nowjdev.github.io/pipe-flow-lab/':server.resolvedUrls.local[0];
let browser;
try{
  browser=await chromium.launch({channel:'chrome',headless:true});
  for(const disable of [false,true]){
    const p=await browser.newPage({viewport:{width:1440,height:980}});
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    if(disable)await p.addInitScript(()=>Object.defineProperty(navigator,'gpu',{value:undefined}));
    await p.goto(url,{waitUntil:'networkidle'});
    const get=id=>p.textContent('#l-'+id);
    const has=(id,part)=>p.waitForFunction(([id,part])=>document.querySelector('#l-'+id)?.textContent.includes(part),[id,part]);
    const select=(id,value)=>p.selectOption('#l-'+id,value);
    await p.click('#liquid-tab');
    await has('status','입자');
    console.log(disable?'GPU API 숨김':'기본',await p.textContent('#runtime-support p'),await get('status'));
    assert.equal(await p.inputValue('#l-fill'),'0');
    assert.equal(await p.inputValue('#l-mode'),'realtime');
    if(disable){
      assert.match(await get('status'),/CPU/);
      await p.click('#l-pour');
      await has('reason','첫 물 표시');
      await p.click('#l-pour');
    }
    await p.click('#l-options summary');
    if(!disable&&await p.evaluate(()=>Boolean(navigator.gpu))){
      await select('device','resident');
      await p.fill('#l-fill','100');
      await p.click('#l-apply');
      await has('status','800입자');
      if((await get('status')).includes('WebGPU')){
        await p.click('#l-play');
        for(const n of [32,64,96]){
          await select('display','mesh'+n);
          await has('note',n+'³ 적용');
          console.log(await get('note'));
        }
        await select('display','surface');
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
    await p.click('#flow-tab');await p.click('#pipe-tab');await p.click('#liquid-tab');
    assert.equal(await p.inputValue('#l-fill'),'100');
    assert.deepEqual(errors,[]);
    await p.close();
  }
}finally{
  await browser?.close();
  await server?.close();
}
