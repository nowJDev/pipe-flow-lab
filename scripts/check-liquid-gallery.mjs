// 배포본에서 28종 용기와 두 입자 간격의 전환·주입·기울임·배수 동작을 검사한다.
import {pathToFileURL} from 'node:url';
import {experiment} from '../src/simulation/liquid/engine.js';
import {trial,search} from '../src/simulation/liquid/transfer.js';
import {sweepAudit} from '../src/simulation/liquid/boundaries.js';
import {Worker,workerData,parentPort} from 'node:worker_threads';
import {model} from '../src/simulation/liquid/geometry/compile.js';

import {planSelection} from '../src/simulation/liquid/gallery.js';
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
          window.liquidStarts=(window.liquidStarts||0)+1;
          const t=window.liquidCase={jobId:m.jobId};
          this.addEventListener('message',({data:s})=>{
            if(s.type==='error')t.error=s.reason;
            if(s.type==='sample'){
              const {step,lastSeq,created,initial,backend,d,capacity,block,totals}=s;
              t.sample={step,lastSeq,active:s.active,created,initial,backend,d,capacity,block,totals,angle:s.cups[0].a,type:s.cups[0].type};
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
        assert.equal(await page.isVisible('#l-choice'),true);
        await page.click('#l-keep');
        assert.deepEqual(await page.evaluate(()=>[liquidCase.jobId,document.querySelector('#l-type').value]),before);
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
    assert.deepEqual([supported.length,rejected.length],mode==='realtime'?[16,12]:[23,5]);
    console.log(JSON.stringify({mode,supported,rejected,pairs:report.pairs}));
    await select('type','glass');await sample();
    for(const id of rejected){
      const count=await page.evaluate(()=>window.liquidStarts);
      await select('type',id==='wateringCan'?'hourglass':'wateringCan');
      await select('type',id);
      await page.click('#l-use-auto');
      const accepted=await sample();
      const expected=spacingPlan(homes([id,'beaker']),0).mm;
      assert.deepEqual([accepted.type,accepted.d,accepted.initial],[id,expected/1000,0]);
      assert.equal(await page.evaluate(()=>window.liquidStarts),count+1);
      assert.equal(await page.inputValue('#l-mode'),mode);
      assert.match(await page.textContent('#l-supply'),/기존 설정/);
      await select('type','glass');
      const restored=await sample();
      assert.deepEqual([restored.type,restored.d,restored.capacity],['glass',d,capacity]);
      await select('mode',mode);
      await page.evaluate(()=>{window.liquidCase=null;document.querySelector('#l-apply').click();});
      assert.equal((await sample()).capacity,capacity);
    }
  }
  await select('mode','legacy');
  await page.evaluate(()=>{window.liquidCase=null;document.querySelector('#l-apply').click();});
  await sample();
  for(const id of Object.keys(allNames)){
    await select('type',id);
    const first=await sample();
    assert.deepEqual([first.type,first.initial,first.created],[id,0,0]);
    await page.evaluate(()=>document.querySelector('#l-pour').click());
    await page.waitForFunction(()=>liquidCase.error||liquidCase.sample.created>0,null,{timeout:10000});
    assert.ok((await sample()).created>0);
    await page.evaluate(()=>{
      const pour=document.querySelector('#l-pour');
      if(pour.getAttribute('aria-pressed')==='true')pour.click();
      const input=document.querySelector('#l-angle');
      input.value='10';input.dispatchEvent(new Event('input'));
    });
    await page.waitForFunction(()=>liquidCase.error||liquidCase.sample.angle>0,null,{timeout:10000});
    await sample();
    await page.evaluate(()=>document.querySelector('#l-reset').click());
    assert.equal((await sample()).created,0,id);
  }
  await select('type','glass');await sample();
  await page.fill('#l-fill','10');
  await page.evaluate(()=>{window.liquidCase=null;document.querySelector('#l-apply').click();});
  assert.equal((await sample()).initial,80);
  for(const [button,to] of [['transfer','b'],['back','a']]){
    await page.click('#l-'+button);
    await page.waitForFunction(()=>liquidCase.error||liquidCase.sample.active!=null,null,{timeout:10000});
    await page.waitForFunction(()=>liquidCase.error||liquidCase.sample.active==null,null,{timeout:90000});
    const end=await sample();
    assert.ok(end.totals[to]>0,'용기 '+to+' 내부 전달량');
  }
  console.log('자동 전환 수락·취소 17건 및 자동 간격 28종 급수·기울기·초기화, 비커 왕복 확인');
}

// 브라우저의 정적 784쌍 검사와 독립적으로 동일한 자동 따르기를 CPU에서 실제 적분한다.
export function transferMatrix({mm=5,fill=10,limit=0,offset=0,policy="baseline",simulate=transferTrial}={}){
  if(![4,5].includes(mm)||!Number.isFinite(fill)||fill<=0||fill>400||
     !Number.isInteger(limit)||limit<0||!Number.isInteger(offset)||offset<0)throw RangeError('검사 범위 오류');
  const rows=[],counts={unavailable:0,rejected:0,untested:0,failed:0,passed:0};
  const keys=Object.keys(allNames),mode=mm===5?'realtime':'precision';
  let done=0;
  for(const a of keys)for(const b of keys){
    const cups=homes([a,b]),id=rows.length;
    const row={caseKey:["v1",a,b,mm,fill,policy,17,"cpu"].join("/"),id,a,b,initialMl:null,receivedMl:null,transferMl:null,netMl:null,remainingMl:null,airMl:null,trayMl:null,returned:null,leaks:null,residual:null,reason:null,eta:null,continuous:null};
    const spacing=spacingPlan(cups,mm);
    row.qualitative=spacing.cells<8;
    const closed=cups.some(c=>c.shape&&!model(c.type).ports.some(p=>p.to==='outside'));
    if(closed||a==='funnel')Object.assign(row,{status:'unavailable',reason:closed?'닫힌 용기':'초기 충전 불가'});
    else if(!spacing.ok)Object.assign(row,{status:'rejected',reason:spacing.reason});
    else{
      const plan=planSelection({mode,fill,device:'cpu'},cups);
      if(plan.kind!=='apply')Object.assign(row,{status:'rejected',reason:plan.reason});
      else if(id<offset||done>=limit)Object.assign(row,{status:'untested',reason:'실행 범위 밖'});
      else{
        done++;
        try{
          const data=simulate({cups,capacity:plan.capacity,d:mm/1000,fill,model:'pbf',mode});
          Object.assign(row,data,{status:data.passed?'passed':'failed'});
          if(row.initialMl>0&&Number.isFinite(row.receivedMl))row.eta=row.receivedMl/row.initialMl;
        }catch(error){Object.assign(row,{status:'failed',reason:error.message});}
      }
    }
    counts[row.status]++;rows.push(row);
  }
  assert.equal(Object.values(counts).reduce((a,b)=>a+b,0),784);
  const values=rows.map(r=>r.eta).filter(Number.isFinite).sort((a,b)=>a-b);
  const n=values.length,eligible=counts.passed+counts.failed+counts.untested;
  const efficiency={n,min:values[0]??null,p05:values[Math.ceil(.05*n)-1]??null,
    median:n?(values[(n-1)>>1]+values[n>>1])/2:null};
  const targetMet=counts.untested||!eligible?null:counts.passed>=Math.ceil(.95*eligible);
  const tested=rows.filter(r=>['passed','failed'].includes(r.status));
  const purposePassed=tested.filter(r=>r.purpose?.status==='pass').length;
  const complete=eligible>0&&!counts.untested&&tested.every(r=>['pass','fail'].includes(r.purpose?.status));
  const purposeMet=complete?purposePassed>=Math.ceil(.95*eligible):null;
  return {mm,fill,offset,limit,policy,counts,eligible,efficiency,targetMet,purposePassed,purposeMet,rows};
}
function transferTrial(spec){
  return trial(experiment(spec));
}
export function assessAudit(result,stats){
  const complete=stats.target>0&&stats.checked===stats.target&&stats.unresolved===0;
  const passed=stats.penetrations>0?false:complete?true:null;
  return {...result,continuous:{...stats,passed},auditPassed:!result.passed?false:passed};
}
async function run(spec,mode){
  const candidate=mode==='candidate';
  const s=experiment({...spec,recordPorts:mode!=='search'});
  const check=mode==='audit'||mode==='baseline'||candidate?sweepAudit():null;
  const plan=mode==='search'||candidate?await search(s,{certify:candidate}):null;
  if(plan?.reason)return {passed:false,reason:plan.reason,initialMl:s.initial*s.unit,remainingMl:s.initial*s.unit,
    receivedMl:0,airMl:0,trayMl:0,transferMl:0,netMl:0,returned:false};
  const result=trial(s,plan?.action,9,check);
  if(plan)result.candidate=plan.selected.id;
  if(check)return assessAudit(result,check.stats);
  return result;
}
if(workerData?.gallery){
  parentPort.on('message',async spec=>{
    try{parentPort.postMessage(await run(spec,workerData.mode));}
    catch(error){parentPort.postMessage({passed:false,reason:error.message});}
  });
}else if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [mm=5,limit=0,offset=0,fill=10]=process.argv.slice(2,6).map(Number);
  const mode=process.argv[6]??'baseline';
  if(!['baseline','ports','audit','search','candidate'].includes(mode))throw Error('검사 모드 오류');
  const options={mm,limit,offset,fill,policy:mode},queue=[],results=[];
  transferMatrix({...options,simulate:spec=>{queue.push(spec);return {};}});
  let cursor=0;
  async function processQueue(){
    const worker=new Worker(new URL(import.meta.url),{workerData:{gallery:true,mode}});
    try{
      while(cursor<queue.length){
        const index=cursor++;
        results[index]=await new Promise((resolve,reject)=>{
          worker.once('error',reject);
          worker.once('message',result=>{worker.off('error',reject);resolve(result);});
          worker.postMessage(queue[index]);
        });
      }
    }finally{await worker.terminate();}
  }
  await Promise.all(Array.from({length:Math.min(6,queue.length)},processQueue));
  let index=0;
  console.log(JSON.stringify({mode,...transferMatrix({...options,simulate:()=>results[index++]})}));
}
