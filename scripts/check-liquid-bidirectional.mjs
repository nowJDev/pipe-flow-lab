// 실제 Chrome에서 좌우 용기를 교체하고 급수 직후 물이 가라앉은 다음 양방향 이송 결과를 비교한다.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {preview} from 'vite';

const browser=await chromium.launch({channel:'chrome',headless:true});
const server=await preview({preview:{port:0,host:'127.0.0.1',open:false}});
try{
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  page.setDefaultTimeout(120000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    window.Worker=class extends Worker{
      constructor(...args){
        super(...args);
        this.addEventListener('message',({data:s})=>{
          if(s.type==='error'&&s.jobId!=null)window.fault=s.reason;
          if(s.type!=='sample'||!s.totals||!s.cups?.length||s.jobId<window.sample?.jobId)return;
          window.sample=s;
          if(window.goal&&s.pour&&s.supply.createdMl>=window.goal){
            window.goal=0;
            document.querySelector('#l-pour').click();
          }
        });
      }
    };
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page.click('#liquid-tab');
  await page.waitForFunction(()=>window.sample);
  const select=async(id,type)=>{
    await page.selectOption('#l-cup',String(id));
    if(await page.inputValue('#l-type')===type)return;
    const job=await page.evaluate(()=>sample.jobId);
    await page.selectOption('#l-type',type);
    await page.waitForFunction(job=>sample.jobId>job||document.querySelector('#l-use-auto').offsetWidth,job);
    if(await page.isVisible('#l-use-auto'))await page.click('#l-use-auto');
    await page.waitForFunction(([id,type,job])=>sample.jobId>job&&sample.cups[id].type===type&&sample.created===0,[id,type,job]);
  };
  const state=()=>page.evaluate(()=>{
    if(window.fault)throw Error(window.fault);
    const {a,b,tray,air,residual,leaks}=sample.totals;
    return {a,b,tray,air,residual,leaks:sample.resident?null:leaks,backend:sample.backend,block:sample.block,
      poses:sample.cups.map(c=>[c.x,c.y,c.z,c.rx||0,c.ry||0,c.a])};
  });
  const trials=[
    ['beaker','mug',1,2],['mug','bottle',1,5],
    ['teapot','glass',1,10],['teapot','beaker',1,2],['teapot','paper',1,5],
    ['glass','bottle',0,20],['glass','honeycomb',0,5],['honeycomb','glass',1,5],
    ['glass','beaker',0,50]
  ];
  const failures=[];
  for(const [a,b,id,ml] of trials){
    await select(0,id?b:a);
    await select(1,id?a:b);
    // 같은 배치에서 방향만 바꿀 때도 빈 컵부터 다시 시작한다.
    const job=await page.evaluate(()=>sample.jobId);
    await page.click('#l-reset');
    await page.waitForFunction(job=>sample.jobId>job&&!sample.created,job);
    await page.selectOption('#l-cup',String(id));
    await page.evaluate(ml=>{window.goal=ml;document.querySelector('#l-pour').click();},ml);
    await page.waitForFunction(()=>window.fault||!goal&&!sample.pour&&!sample.totals.air);
    const before=await state();
    const source=id?'b':'a',target=id?'a':'b';
    assert.ok(before[source]>0&&!before[target]);
    await page.click(id?'#l-back':'#l-transfer');
    await page.waitForFunction(id=>window.fault||sample.active===id,id);
    await page.waitForFunction(()=>window.fault||sample.active==null);
    const after=await state();
    const received=after[target]-before[target],ratio=received/before[source];
    const home=after.poses[id].every((v,i)=>Math.abs(v-before.poses[id][i])<1e-6);
    const result={a,b,id,ml,backend:before.backend,initial:before[source],received,remaining:after[source],
      tray:after.tray,air:after.air,ratio,home,leaks:after.leaks,residual:after.residual,block:after.block};
    console.log(JSON.stringify(result));
    if(!home||after.leaks||after.residual||after.block||ratio<.99||ratio>1+1e-7||before.tray)failures.push(a+'/'+b);
  }
  assert.deepEqual(errors,[]);
  assert.deepEqual(failures,[]);
}finally{
  await browser.close();
  await server.close();
}
