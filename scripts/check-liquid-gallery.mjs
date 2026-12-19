// 배포본에서 28종 용기와 두 입자 간격의 전환·주입·기울임·배수 동작을 검사한다.
import assert from 'node:assert/strict';
import {homes} from '../src/simulation/liquid/controls.js';
import {spacingPlan} from '../src/simulation/liquid/gallery.js';
import {allNames} from '../src/simulation/liquid/vessels.js';
import {resolveMode} from '../src/simulation/liquid/backend.js';
import {coverage} from '../src/simulation/liquid/qualification.js';

export async function checkGallery(page){
  const report=coverage();
  assert.deepEqual(report,{models:28,pairs:784,problems:[]});
  await page.evaluate(()=>{
    window.Worker=class extends window.Worker{
      postMessage(m,...rest){
        if(m.type==='init'&&m.spec?.device==='cpu'){
          const t=window.liquidCase={jobId:m.jobId};
          this.addEventListener('message',({data:s})=>{
            if(s.type==='error')t.error=s.reason;
            if(s.type==='sample'){
              const {step,lastSeq,created,initial,backend,d,capacity,block,totals}=s;
              t.sample={step,lastSeq,created,initial,backend,d,capacity,block,totals,angle:s.cups[0].a,type:s.cups[0].type};
            }
          });
        }
        if(m.type==='control'&&m.jobId===window.liquidCase?.jobId)window.liquidCase.seq=m.seq;
        return super.postMessage(m,...rest);
      }
    };
  });
  const select=(id,value)=>page.locator('#l-'+id).selectOption(value);
  async function sample(){
    await page.waitForFunction(()=>{
      const c=window.liquidCase;
      return c?.error||c?.sample&&c.sample.lastSeq>=(c.seq||0);
    },null,{timeout:5000});
    const {sample,error}=await page.evaluate(()=>window.liquidCase);
    assert.equal(error,undefined);
    assert.equal(sample.backend,'CPU');
    assert.equal(sample.totals.residual,0);
    assert.equal(sample.totals.leaks,0);
    return sample;
  }
  await page.locator('#l-options summary').click();
  await select('device','cpu');await page.fill('#l-fill','0');
  for(const mode of ['realtime','precision']){
    const {d,mm,capacity}=resolveMode(mode);
    await select('mode',mode);
    await page.evaluate(()=>{window.liquidCase=null;document.querySelector('#l-apply').click();});
    await sample();
    const supported=[],rejected=[];
    for(const id of Object.keys(allNames)){
      const before=await page.evaluate(()=>[window.liquidCase.jobId,document.querySelector('#l-type').value]);
      await select('type',id);
      const plan=spacingPlan(homes([id,'beaker']),mm);
      if(!plan.ok){
        assert.deepEqual(await page.evaluate(()=>[window.liquidCase.jobId,document.querySelector('#l-type').value]),before);
        assert.ok(await page.textContent('#l-constraint'));
        rejected.push(id);continue;
      }
      const first=await sample();
      assert.deepEqual([first.type,first.d,first.capacity,first.initial,first.created],[id,d,capacity,0,0]);
      await page.evaluate(()=>document.querySelector('#l-pour').click());
      await page.waitForFunction(()=>liquidCase.error||liquidCase.sample.created||liquidCase.sample.block,null,{timeout:5000});
      const active=await sample();
      assert.ok(active.created||active.block,id);
      await page.evaluate(()=>{
        const pour=document.querySelector('#l-pour');
        if(pour.getAttribute('aria-pressed')==='true')pour.click();
        const input=document.querySelector('#l-angle');
        input.value='10';input.dispatchEvent(new Event('input'));
        document.querySelector('#l-drain').click();
      });
      await page.waitForFunction(()=>liquidCase.error||liquidCase.sample.angle>0,null,{timeout:5000});
      await sample();
      await page.evaluate(()=>document.querySelector('#l-reset').click());
      assert.equal((await sample()).created,0,id);
      supported.push([id,active.block||'생성']);
    }
    assert.equal(supported.length+rejected.length,28);
    console.log(JSON.stringify({mode,supported,rejected,pairs:report.pairs}));
    await select('type','glass');await sample();
  }
}
