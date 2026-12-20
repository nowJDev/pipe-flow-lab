// 실제 상주 Worker에 손실을 주입해 승인 수량과 CPU 재개를 검증한다.
import assert from 'node:assert/strict';

export async function checkRecovery(page,mode){
  await page.evaluate(()=>{
    window.boundaries=[];
    window.Worker=class extends Worker{
      postMessage(m,...rest){
        if(m?.spec?.device==='resident'){
          if(window.phase)m={...m,spec:{...m.spec,lossBoundary:window.phase}};
          window.lose=()=>this.postMessage({type:'lose',jobId:m.jobId});
          window.activeLossJob=m.jobId;
          window.samples=[];window.failures=[];
          this.addEventListener('message',({data:r})=>{
            if(r.jobId!==window.activeLossJob)return;
            if(r.type==='lossBoundary')boundaries.push(r);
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
  for(const phase of ['checked','before','after']){
    await page.evaluate(phase=>{window.phase=phase;window.boundaries=[];window.samples=[];},phase);
    await click('apply');
    await page.waitForFunction(()=>samples.length&&samples.at(-1)[4].startsWith('WebGPU')&&
      document.querySelector('#l-status').textContent.includes('WebGPU'));
    if(await page.textContent('#l-play')==='재생')await click('play');
    await click('pour');
    await page.waitForFunction(()=>failures.length||samples.some(row=>row[4]==='CPU'));
    const result=await page.evaluate(()=>({failures,boundaries,first:samples.find(row=>row[4]==='CPU')}));
    assert.deepEqual(result.failures,[]);
    const last=result.boundaries.at(-1);
    assert.equal(last.phase,phase==='after'?'confirmed':phase);
    assert.deepEqual(result.first.slice(0,3),[last.step,last.created,0]);
    assert.equal(Math.round(result.first[5]*1e6),Math.round(last.time*1e6));
    if(phase==='after')assert.ok(last.step>result.boundaries[0].step);
    console.log(phase,JSON.stringify(result));
  }
}
