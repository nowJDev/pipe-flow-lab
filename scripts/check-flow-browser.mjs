// 배포본의 원통 판정과 다운로드, 중단 후 재실행 및 모바일 표 너비를 실제 Chrome에서 검증한다.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {preview} from 'vite';
import {gradeDfg,aggregate} from '../src/simulation/flow/validation.js';
import {dfg} from '../src/simulation/flow/benchmarks.js';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const browser=await chromium.launch({channel:'chrome',headless:true});
let server;
try{
  server=await preview({preview:{port:0,host:'127.0.0.1',open:false}});
  const page=await browser.newPage({viewport:{width:1440,height:980}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  const $=id=>page.locator('#'+id),choose=(id,v)=>$(id).selectOption(v);
  const state=$('validation-state');
  async function run(){
    await $('validate').click();
    await $('validate').waitFor({state:'visible',timeout:300000});
    console.log(await state.textContent());
    const event=page.waitForEvent('download');
    await page.getByText('측정값 저장 (JSON)').click();
    const file=await event;
    const data=JSON.parse(await readFile(await file.path(),'utf8'));
    const {gridList,profile}=data.requested;
    assert.deepEqual(data.rows.map(row=>row.d),gridList);
    for(const row of data.rows){
      assert.equal(row.status,gradeDfg(row,dfg,profile).status);
      assert.equal(row.applied.backend,data.applied.backend);
    }
    const verdict=aggregate(data.rows,gridList);
    assert.equal(data.suiteStatus,verdict.suiteStatus);
    assert.equal(data.finestStatus,verdict.finestStatus);
    return data;
  }
  await page.goto(server.resolvedUrls.local[0],{waitUntil:'networkidle'});
  await $('flow-tab').click();
  await page.locator('#validation-panel summary').first().click();
  await choose('case-id','dfg');
  await choose('case-backend','webgpu');
  const standard=await run();
  assert.equal(standard.suiteStatus,'pass');
  assert.equal(standard.applied.solver.collision,'trt');
  await choose('dfg-collision','BGK');
  await choose('dfg-sum','plain');
  const old=await run();
  assert.equal(old.finestStatus,'pass');
  assert.equal(old.suiteStatus,'fail');
  await page.getByText('첫 실패 항목으로 이동').click();
  assert.match(await page.evaluate(()=>document.activeElement.innerText),/10셀 Cl/);
  for(const [width,height] of [[768,1024],[390,844]]){
    await page.setViewportSize({width,height});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await choose('dfg-lattice','D2Q9');
  await choose('dfg-collision','TRT');
  await choose('dfg-profile','precision');
  await $('validate').click();
  await page.waitForFunction(()=>document.getElementById('validation-state').textContent.includes('20셀'),null,{timeout:120000});
  await $('stop-validation').click();
  assert.match(await state.textContent(),/중단/);
  assert.match(await $('validation-results').textContent(),/10셀 Cl/);
  await choose('case-backend','cpu');
  await choose('dfg-storage','f64');
  await choose('dfg-profile','legacy');
  await page.locator('#dfg-options summary').click();
  await choose('dfg-time','auto');
  await choose('dfg-grids','10');
  const cpu=await run();
  assert.equal(cpu.suiteStatus,'pass');
  assert.equal(cpu.applied.solver.storage,'f64');
  assert.deepEqual(errors,[]);
}finally{
  await browser.close();
  await server?.close();
}
