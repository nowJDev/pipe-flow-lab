// Chrome에서 수동 충돌 뒤 회전과 계산 오류 후 초기화·급수 재개를 검증한다.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {preview} from 'vite';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const browser=await chromium.launch({channel:'chrome',headless:true});
const server=await preview({build:{outDir:process.argv[2]??'dist'},preview:{port:0,host:'127.0.0.1',open:false}});
try{
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    window.Worker=class extends Worker{
      constructor(...args){
        super(...args);
        this.addEventListener('message',({data:s})=>{
          if(s.type!=='sample'||!s.totals||!s.cups?.length||s.jobId<window.sample?.jobId)return;
          window.sample=s;
          window.breakWorker=()=>{
            this.terminate();
            this.dispatchEvent(new MessageEvent('message',{data:{type:'error',jobId:s.jobId,reason:'시험용 오류',step:s.step}}));
          };
        });
      }
    };
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page.click('#liquid-tab');
  await page.waitForFunction(()=>window.sample);
  const click=id=>page.click('#l-'+id);
  await page.locator('#l-options summary').click();
  await page.selectOption('#l-device','cpu');
  await click('apply');
  await page.waitForFunction(()=>sample.jobId>1&&sample.backend==='CPU');
  await page.locator('#l-options summary').click();
  await page.getByText('용기와 수도꼭지',{exact:true}).click();
  await page.fill('#l-x','80');
  await click('move');
  await page.waitForFunction(()=>sample.obstacle&&!sample.moving[0]);
  const stopped=await page.evaluate(()=>sample.cups[0].x);
  assert.ok(stopped<0&&stopped>-.08);
  const shown=await page.inputValue('#l-x');
  await page.locator('#l-angle').evaluate(el=>{el.value='-45';el.dispatchEvent(new Event('input'));});
  await page.waitForFunction(start=>sample.time>start+1,await page.evaluate(()=>sample.time));
  const actual=await page.evaluate(()=>sample.cups[0].a);
  await click('pour');
  await page.waitForFunction(()=>sample.created>0);
  const job=await page.evaluate(()=>{window.breakWorker();return sample.jobId;});
  await page.evaluate(()=>{
    for(const id of ['play','pour','transfer'])document.getElementById('l-'+id).click();
  });
  await page.selectOption('#l-cup','1');
  const locked=await page.evaluate(()=>['play','pour','transfer','back','empty','drain','move','angle'].every(
    id=>document.getElementById('l-'+id).disabled));
  const status=await page.textContent('#l-status');
  const pressed=await page.getAttribute('#l-pour','aria-pressed');
  await click('reset');
  await page.waitForFunction(job=>sample.jobId>job&&!sample.created,job);
  await click('pour');
  await page.waitForFunction(()=>sample.totals.b>0);
  await click('pour');
  await page.waitForFunction(()=>!sample.pour);
  console.log({stopped,shown,actual,locked,status,pressed});
  assert.equal(Number(shown),Math.round(stopped*1000));
  assert.ok(Math.abs(actual+Math.PI/4)<1e-7);
  assert.ok(locked);
  assert.match(status,/시험용 오류/);
  assert.equal(pressed,'false');
  assert.deepEqual(errors,[]);
}finally{await browser.close();await server.close();}
