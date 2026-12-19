// 실제 상주 Worker에 손실을 주입해 승인 수량과 CPU 재개를 검증한다.
import assert from 'node:assert/strict';

export async function checkRecovery(page,mode){
  await page.evaluate(()=>{
    window.Worker=class extends Worker{
      postMessage(m,...rest){
        if(m?.spec?.device==='resident'){
          window.lose=()=>this.postMessage({type:'lose',jobId:m.jobId});
          window.samples=[];window.failures=[];
          this.addEventListener('message',({data:r})=>{
            if(r.type==='sample')samples.push([r.step,r.created,r.totals.residual,r.epoch,r.backend,r.time]);
            if(r.type==='error')failures.push(r.reason);
          });
        }
        return super.postMessage(m,...rest);
      }
    };
  });
  const click=id=>page.click('#l-'+id);
  await page.locator('#l-options summary').click();
  await page.selectOption('#l-mode',mode);
  await page.selectOption('#l-device','resident');
  await page.fill('#l-fill','0');
  await click('apply');
  await page.waitForFunction(()=>window.samples?.length>0);
  assert.match(await page.evaluate(()=>samples.at(-1)[4]),/WebGPU/);
  await click('pour');
  await page.waitForFunction(()=>samples.at(-1)[1]>90||failures.length);
  await click('play');
  await page.waitForTimeout(250);
  const before=await page.evaluate(()=>samples.at(-1));
  await page.evaluate(()=>lose());
  await page.waitForFunction(()=>failures.length||samples.at(-1)[4]==='CPU');
  assert.deepEqual(await page.evaluate(()=>failures),[]);
  const after=await page.evaluate(()=>samples.at(-1));
  assert.deepEqual(after.slice(0,3),before.slice(0,3));
  assert.equal(after[3],before[3]+1);assert.equal(after[5],before[5]);
  assert.equal(await page.locator('#liquid-view canvas').count(),1);
  await click('play');
  await page.waitForFunction(n=>samples.at(-1)[1]>n||failures.length,before[1]+10);
  await click('play');
  const resumed=await page.evaluate(()=>samples.at(-1));
  assert.deepEqual(await page.evaluate(()=>failures),[]);
  assert.equal(resumed[2],0);
  console.log('승인·복구·재개',JSON.stringify({before,after,resumed}));
}
