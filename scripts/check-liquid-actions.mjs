// 크롬에서 급수와 양방향 이송 조작의 승인 수량과 복귀를 확인한다.
import {createRequire} from 'node:module';
import {preview} from 'vite';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const browser=await chromium.launch({channel:'chrome',headless:true});
const server=await preview({preview:{host:'127.0.0.1',open:false}});
try{
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.addInitScript(()=>{
    const WorkerBase=window.Worker;
    window.historySamples=[];
    window.Worker=class extends WorkerBase{
      constructor(...args){
        super(...args);
        this.addEventListener('message',({data:s})=>{
          if(s.type==='error')window.failure=s.reason;
          if(s.type==='sample'&&s.totals){
            const {step,jobId,time,active,created,block,backend,pour,lastSeq,totals:{a,b,air,tray,error,leaks}}=s;
            window.historySamples.push({review:s.reviewNote,angle:s.cups[0].a,zB:s.cups[1].z,nozzleZ:s.nozzleZ,jobId,step,time,active,created,block,backend,pour,lastSeq,a,b,air,tray,error,leaks});
          }
        });
      }
    };
  });
  await page.goto(process.argv.includes('--pages')?'https://nowjdev.github.io/pipe-flow-lab/':server.resolvedUrls.local[0]);
  await page.click('#liquid-tab');
  const click=id=>page.click('#l-'+id);
  const last=()=>page.evaluate(()=>window.historySamples.at(-1));
  const log=async()=>console.log(await last(),await page.locator('#l-status').innerText(),await page.locator('#l-reason').textContent());
  try{
    await page.waitForFunction(()=>window.historySamples.length);
    await log();
    if(process.argv.includes('--cpu')){
      await page.locator('#l-options summary').click();
      await page.selectOption('#l-device','cpu');
      await page.selectOption('#l-quality','2');
      await page.check('#l-review');
      await page.locator('#l-rate').evaluate(el=>{el.value='10';el.dispatchEvent(new Event('input'));});
      await click('apply');
      await page.waitForFunction(()=>window.historySamples.at(-1)?.jobId>1);
    }
    if(process.argv.includes('--edges')){
      await page.getByText('용기와 수도꼭지',{exact:true}).click();
      await page.selectOption('#l-cup','1');
      await click('play');
      await page.fill('#l-z','90');await click('move');
      await click('pour');
      await page.waitForFunction(()=>window.historySamples.at(-1).created>=30);
      await click('pour');
      await page.waitForFunction(()=>{
        const s=window.historySamples.at(-1);
        return !s.pour&&!s.air;
      });
      const result=await last();
      assert.equal(result.nozzleZ,.09);
      assert.equal(result.tray,0);
      assert.ok(Math.abs(result.b-result.created*.125)<1e-7);
      await click('play');
      await page.fill('#l-z','-90');await click('move');
      await page.evaluate(()=>{
        const press=id=>document.getElementById('l-'+id).click();
        press('pour');press('pour');
      });
      await page.waitForFunction(()=>window.historySamples.at(-1).zB===-.09);
      assert.equal((await last()).created,result.created);
      await page.selectOption('#l-cup','0');
      const job=(await last()).jobId;
      await click('reset');
      await page.waitForFunction(id=>window.historySamples.at(-1).jobId>id,job);
      await page.evaluate(()=>{
        const el=id=>document.getElementById('l-'+id);
        el('rate').value='5';el('rate').dispatchEvent(new Event('input'));
        el('pour').click();el('transfer').click();
      });
      await page.waitForFunction(()=>window.historySamples.at(-1).a>=1);
      assert.doesNotMatch(await page.locator('#l-note').innerText(),/비어/);
      assert.ok(!(await last()).block);
      assert.equal((await last()).pour,true);
      await click('pour');
      await page.selectOption('#l-cup','0');
      await page.getByText('용기와 수도꼭지',{exact:true}).click();
      await page.locator('#l-rate').evaluate(el=>{el.value='50';el.dispatchEvent(new Event('input'));});
      const end=(await last()).jobId;
      await click('reset');
      await page.waitForFunction(id=>window.historySamples.at(-1).jobId>id,end);
      console.log('이동 중 급수·취소, 첫 입자 도착 전 이송 거부 후 안내 해제 통과',result.backend,result.b);
    }
    await click('back');
    await page.waitForFunction(()=>window.historySamples.at(-1)?.block?.includes('비어'));
    await click('play');
    await click('pour');
    const minimum=process.argv.includes('--large')?150:process.argv.includes('--cpu')?2:50;
    await page.waitForFunction(min=>window.historySamples.at(-1)?.a>=min,minimum);
    await click('pour');
    await page.waitForFunction(()=>!window.historySamples.at(-1).pour);
    await log();
    const count=(await last()).created;
    for(const button of ['transfer','back']){
      await click(button);
      await page.waitForFunction(()=>window.historySamples.at(-1).active!=null);
      await page.waitForFunction(()=>window.historySamples.at(-1).active==null,null,{timeout:90000});
      const state=await last();
      assert.equal(state.created,count);
      assert.equal(state.leaks,0);
      assert.ok(Math.abs(state.a+state.b+state.air+state.tray-count*.125)<1e-6);
      assert.ok(Math.abs(state.angle)<1e-6);
      assert.equal(state.error,0);assert.equal(state.pour,false);
      assert.ok(state[button==='transfer'?'b':'a']>0);
      await log();
    }
    await click('transfer');
    await page.waitForFunction(()=>window.historySamples.at(-1).active!=null);
    await click('empty');
    await page.waitForFunction(()=>window.historySamples.at(-1).active==null);
    await click('reset');
    await page.waitForFunction(()=>window.historySamples.at(-1).created===0);
    await page.selectOption('#l-cup','1');
    await page.getByText('용기와 수도꼭지',{exact:true}).click();
    await page.fill('#l-z','64');await click('move');
    await page.waitForFunction(()=>Math.abs(window.historySamples.at(-1).zB-.064)<1e-6);
    await click('pour');
    await page.waitForFunction(()=>window.historySamples.at(-1).b>0);
    assert.equal((await last()).nozzleZ,.064);
    await page.click('#pipe-tab');await page.click('#liquid-tab');
    await click('pour');
    await page.waitForFunction(()=>!window.historySamples.at(-1).pour);
    assert.equal((await last()).a,0);
    await click('pour');
    const job=(await last()).jobId;
    await page.selectOption('#l-type','mug');
    await page.waitForFunction(job=>window.historySamples.at(-1).jobId>job,job);
    const fresh=await last();
    assert.equal(fresh.created,0);
    assert.equal(fresh.pour,false);
    assert.equal(await page.evaluate(()=>window.failure),undefined);
    assert.deepEqual(errors,[]);
    console.log('빈 컵 · 정지 중 급수 · 왕복 · 동작 중지 · B 급수 · 탭 이동 · 급수 중 교체 통과');
  }catch(e){await log();console.error(errors);throw e;}
}finally{await browser.close();await server.close();}
