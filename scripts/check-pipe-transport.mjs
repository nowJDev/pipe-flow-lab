// 배관 정상 해석 전환 및 탭 왕복과 무유량 조건을 실제 Chrome에서 확인한다.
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
  await page.goto(server.resolvedUrls.local[0]);
  await page.selectOption('#diffusion','transport');
  for(const value of ['straight','elbow','coil']){
    await page.selectOption('#preset',value);
    await page.waitForFunction(()=>document.querySelector('#transport-summary').textContent.includes('Re '));
    const summary=await page.textContent('#transport-summary');
    console.log(value,summary,await page.textContent('#pipe-reading'));
    assert.match(summary,/마찰 손실/);
    assert.equal(summary.includes('총손실 미정'),value!=='straight');
  }
  await page.click('#liquid-tab');await page.click('#pipe-tab');
  assert.equal(await page.inputValue('#diffusion'),'transport');
  await page.fill('#pipe-transport [name=flow]','0');
  await page.click('#pipe-transport button');
  await page.waitForFunction(()=>document.querySelector('#pipe-reading').textContent.includes('kPa'));
  console.log(await page.textContent('#pipe-status'),await page.textContent('#transport-summary'));
  await page.selectOption('#diffusion','full');
  assert.equal(await page.isVisible('#pipe-transport'),false);
  assert.deepEqual(errors,[]);
}finally{await browser.close();await server.close();}
