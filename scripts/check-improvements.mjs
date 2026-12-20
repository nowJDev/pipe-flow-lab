// 세 탭을 실제 Chrome에서 조작하고 자동 표시 전환과 해석 작업의 독립성을 확인한다.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {preview} from 'vite';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const server=await preview({preview:{port:0,host:'127.0.0.1',open:false}});
let browser;
try{
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:980}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.addInitScript(()=>{
    // 실제 저사양 장치 결과와 구별하는 프레임 지연 주입이다.
    const request=window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame=fn=>request(t=>{
      if(window.slow) {
        const start=performance.now();
        while(performance.now()-start<38){/* 한 프레임 지연 */}
      }
      fn(t);
    });
    window.jobs=[];
    window.Worker=class extends Worker{
      postMessage(message,...rest){
        if(message.type==='start')jobs.push(message.jobId);
        return super.postMessage(message,...rest);
      }
    };
  });
  const get=id=>page.textContent('#'+id),click=id=>page.click('#'+id);
  const sel=(id,v)=>page.selectOption('#'+id,v);
  const until=(id,part)=>page.waitForFunction(([id,part])=>
    document.getElementById(id)?.textContent.includes(part),[id,part],{timeout:30000});
  await page.goto(server.resolvedUrls.local[0],{waitUntil:'networkidle'});
  await page.locator('#pipe-confidence summary').click();
  for(const preset of ['straight','elbow','coil']){
    await sel('preset',preset);
    for(const metric of ['temperature','pressureDemo'])for(const mode of ['full','local']){
      await page.click('[data-metric="'+metric+'"]');
      await sel('diffusion',mode);
      await page.click('#coordinates button');
      await until('pipe-confidence',metric==='temperature'?'°C':'bar');
      await until('pipe-confidence','계산 범위 통과');
      assert(!/NaN|Infinity/.test(await get('pipe-confidence')));
    }
  }
  await sel('pipe-quality','0');
  await until('pipe-quality-note','수동 · 절약');
  console.log('배관 12건과 해상도 선택 확인');
  await click('flow-tab');
  await sel('backend','cpu');
  await sel('model','car');
  await until('flow-status','수렴');
  await until('flow-confidence','유효 정점');
  const before=await page.evaluate(()=>jobs);
  assert(before.length);
  await sel('flow-quality','1');
  await sel('arrow-density','600');
  await until('arrow-note','유선 100개');
  await sel('arrow-density','auto');
  await until('arrow-note','유선 64개');
  await sel('flow-quality','auto');
  await page.evaluate(()=>{window.slow=true;});
  await until('flow-quality-note','자동 · 일반');
  await until('arrow-note','유선 36개');
  console.log('인위적 지연',await get('flow-quality-note'),await get('arrow-note'));
  await page.evaluate(()=>{window.slow=false;});
  await click('flow-play');
  await sel('arrow-density','600');
  await until('arrow-note','유선 100개');
  await click('pipe-tab');
  assert.equal(await page.inputValue('#pipe-quality'),'0');
  await page.press('#pipe-tab','ArrowRight');
  await until('arrow-note','유선 100개');
  assert.deepEqual(await page.evaluate(()=>jobs),before);
  assert.equal(await get('guide-confidence'),await page.getAttribute('#flow-confidence summary','title'));
  console.log('자동 조절, 수동 600개, 키보드 탭 왕복 전후 작업 동일',before.at(-1));
  await click('liquid-tab');
  await page.locator('#l-options summary').click();
  await sel('l-mode','realtime');
  await sel('l-device','resident');
  await page.fill('#l-fill','0');
  await click('l-apply');
  await until('l-status','WebGPU 상주');
  await click('l-pour');
  await until('l-reason','첫 물 표시');
  await click('l-play');
  await page.locator('#liquid-confidence summary').click();
  await until('liquid-confidence','벽 관통 미측정');
  await sel('l-quality','2');
  await until('l-reason','수동 · 고급');
  console.log('상주 급수와 일시정지',await get('l-status'));
  await page.setViewportSize({width:390,height:844});
  for(const key of ['liquid','pipe','flow']){
    await click(key+'-tab');
    await page.waitForTimeout(250);
    assert(await page.isVisible('#'+key+'-confidence'));
    const width=await page.evaluate(()=>document.documentElement.scrollWidth);
    assert(width<=390,key+' 가로 넘침 '+width);
  }
  assert.deepEqual(errors,[]);
  console.log('390px 세 탭 및 콘솔 확인');
}finally{
  await browser?.close();
  await server.close();
}
