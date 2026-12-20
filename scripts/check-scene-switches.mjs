// 배관 위치·계산 모드와 설비 계산 장치 변경 시 화면·저장 결과를 실제 Chrome에서 대조한다.
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {preview} from 'vite';
import assert from 'node:assert/strict';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const browser=await chromium.launch({channel:'chrome',headless:true});
const server=await preview({build:{outDir:process.argv[2]??'dist'},preview:{port:0,host:'127.0.0.1',open:false}});
try{
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  const get=id=>page.textContent('#'+id),select=(id,v)=>page.selectOption('#'+id,v);
  const check=(label,actual,expected)=>{
    if(actual!==expected)errors.push(label+' · 실제 '+actual+' · 기대 '+expected);
  };
  await page.goto(server.resolvedUrls.local[0]);
  await select('preset','straight');
  for(const u of ['0.000001','99.9999999']){
    await page.fill('#length',u);
    await page.click('#coordinates button');
    await page.waitForFunction(()=>document.getElementById('pipe-reading').textContent==='80.00 °C');
    check('소스 좌표 '+u,Number(await page.inputValue('#length')),Number(u));
    check('소스 조회 '+u,await get('probe-value'),'80.00 °C');
  }
  await page.click('#pipe-play');
  await select('diffusion','transport');
  await page.waitForFunction(()=>document.getElementById('pipe-reading').textContent==='79.87397 °C');
  await page.click('[data-metric=pressureDemo]');
  await page.fill('#length','0');
  await page.click('#coordinates button');
  await page.fill('#length','100');
  await page.click('[data-metric=temperature]');
  check('온도 전환 시 출구 조회',await get('probe-value'),'79.87397 °C');
  await page.fill('#length','110');
  check('범위 밖 조회값',await get('probe-value'),'—');
  await page.fill('#length','100');
  for(const stage of ['해석 직후','탭 복귀']){
    if(stage==='탭 복귀'){
      await page.click('#flow-tab');
      await page.click('#pipe-tab');
    }
    await page.locator('#guide-steps').scrollIntoViewIfNeeded();
    await page.waitForSelector('#guide-steps svg');
    check(stage+' 안내',/정상 계산 완료/.test(await get('guide-confidence')),true);
    check(stage+' 해설',/확산/.test(await get('algorithm-guide')),false);
  }
  await page.fill('#pipe-transport [name=flow]','0');
  await page.fill('#pipe-transport [name=pressure]','0.0001');
  for(const stage of ['형상','모드']){
    if(stage==='형상')await select('preset','coil');
    else{await select('diffusion','full');await select('diffusion','transport');}
    check(stage+' 변경 후 입력 검증',/입력 범위/.test(await get('pipe-status')),true);
    check(stage+' 변경 후 출구',await get('pipe-reading'),'—');
  }
  await page.fill('#pipe-transport [name=pressure]','200');
  await page.click('#pipe-transport button');
  await page.waitForFunction(()=>document.getElementById('pipe-status').textContent.includes('무유량'));
  await select('diffusion','full');
  check('확산 복귀',/퍼질/.test(await get('guide-title')),true);

  await page.click('#flow-tab');
  await select('model','car');
  await select('geometry','detail');
  await select('flow-population','shifted');
  await select('resolution','veryHigh');
  await select('grid','32');
  check('국소 품질',await page.inputValue('#resolution'),'high');
  await select('backend','cpu');
  await page.waitForSelector('#save-flow',{timeout:90000});
  check('균일 격자',await page.inputValue('#grid'),'uniform');
  check('CPU 기본 품질',await page.inputValue('#resolution'),'basic');
  check('분포 변경 가능',await page.isVisible('#flow-population'),true);
  check('결과 메모리',/CPU 메모리/.test(await get('grid-evidence')),true);
  check('형상 메모리',/GPU /.test(await page.getAttribute('#mesh-note','title')??''),false);
  const event=page.waitForEvent('download');
  await page.click('#save-flow');
  const {diagnostics:d}=JSON.parse(await readFile(await (await event).path(),'utf8'));
  for(const [key,value] of Object.entries({backend:'cpu',quality:'basic',grid:'uniform',population:'shifted'})){
    check('요청 '+key,d.requested[key],value);
    check('적용 '+key,d.applied[key],value);
  }
  check('CPU 할당',d.allocation.cpuBytes,d.allocatedBytes);
  check('GPU 할당',d.allocation.gpuBytes,0);
  await select('backend','auto');
  check('국소 격자 복원',await page.inputValue('#grid'),'32');
  await select('grid','uniform');
  check('균일 품질 복원',await page.inputValue('#resolution'),'veryHigh');
  // 첫 국소 해석에서 장치 준비에 실패해도 복원한 분포와 CPU 결과를 일치시킨다.
  await page.route('**/flow.worker-*.js',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,body:"Object.defineProperty(navigator,'gpu',{value:undefined});\n"+await response.text()});
  });
  await page.reload();
  await page.evaluate(()=>{
    for(const [id,value] of Object.entries({model:'car',geometry:'detail',grid:'32','flow-population':'shifted'}))
      document.getElementById(id).value=value;
  });
  await page.click('#flow-tab');
  await page.waitForSelector('#save-flow',{timeout:90000});
  check('자동 대체 장치',/CPU/.test(await get('engine')),true);
  check('자동 대체 격자',await page.inputValue('#grid'),'uniform');
  check('자동 대체 분포 선택',await page.inputValue('#flow-population'),'shifted');
  check('자동 대체 분포 적용',/이동 분포/.test(await get('grid-evidence')),true);
  assert.deepEqual(errors,[]);
  console.log('배관 좌표·정상 계산·해설 및 CPU 전환·메모리 대조 통과');
}finally{await browser.close();await server.close();}
