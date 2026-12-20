// 공개 또는 로컬 경로에서 공유 메모리·장치 대체와 정지 메시의 실제 적용 상태를 확인한다.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {preview} from 'vite';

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
    await p.goto(url,{waitUntil:'networkidle'});
    await p.reload({waitUntil:'networkidle'});
    const isolated=await p.evaluate(()=>crossOriginIsolated);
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
