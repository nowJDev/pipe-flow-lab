// 배포본에서 실제 Chrome으로 GPU 정점과 출력 한도, 선택적으로 6초 급수량을 검사한다.
import {createRequire} from 'node:module';
import {preview} from 'vite';
import assert from 'node:assert/strict';
import {instrument,checkFirst,prepareSupply,collectSupply,printProfile,checkSupply} from './liquid-browser-supply.mjs';
import {checkRecovery} from './check-liquid-recovery.mjs';
import {checkGallery} from './check-liquid-gallery.mjs';
const option=(key,fallback)=>process.argv.includes(key)?process.argv[process.argv.indexOf(key)+1]:fallback;
const mode=option('--mode','realtime'),profile=process.argv.includes('--profile');
const strict=process.argv.includes('--strict'),supply=process.argv.includes('--supply');
const runs=Number(option('--runs',5)),kind=option('--kind',null);
if(!['realtime','precision'].includes(mode)||!Number.isInteger(runs)||runs<1||![null,'real','sim','audit','audit6','sweep'].includes(kind))
  throw Error('모드, 반복 수 또는 검사 종류가 잘못됐습니다.');
if(strict&&(profile||['--first','--gallery','--recovery'].some(flag=>process.argv.includes(flag))||!supply||!process.argv.includes('--mode')||runs!==5||kind))
  throw Error('엄격 판정에는 --supply --mode realtime 또는 precision 전체 검사가 필요합니다.');
const {chromium}=createRequire(import.meta.url)('playwright-core');
const browser=await chromium.launch({channel:'chrome',headless:true});
let server;
try{
  server=await preview({preview:{port:4173,host:'127.0.0.1',open:false}});
  const page=await browser.newPage({viewport:{width:1440,height:980}}),errors=[];
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  page.on('pageerror',e=>errors.push(e.message));
  const $=id=>page.locator('#l-'+id),click=id=>$(id).click(),get=id=>$(id).textContent();
  const select=(id,value)=>$(id).selectOption(value),wait=ms=>page.waitForTimeout(ms);
  const ready=()=>page.waitForFunction(()=>document.querySelector('#l-status').textContent.includes('입자'));
  const first=process.argv.includes('--first');
  if(first)await page.addInitScript(instrument,true);
  await page.goto(server.resolvedUrls.local[0],{waitUntil:'networkidle'});
  await page.click('#liquid-tab');await ready();
  console.log('Chrome',browser.version());
  if(first){
    if(!await checkFirst(page))process.exitCode=1;
  }else if(process.argv.includes('--recovery')&&!supply&&!profile){
    await checkRecovery(page,mode);
  }else if(process.argv.includes('--gallery')&&!supply&&!profile){
    await checkGallery(page);
  }else if(profile){
    await prepareSupply(page,mode);
    printProfile(await collectSupply(page,'real',true));
  }else if(supply&&process.argv.includes('--mode')){
    const result=await checkSupply(page,{mode,runs,kind,device:process.argv.includes('--auto')?'auto':'resident'});
    if(strict){
      // 장시간 궤적 검사는 새 페이지에서 실행해 Worker 계측을 중복 설치하지 않는다.
      await page.reload({waitUntil:'networkidle'});
      await page.click('#liquid-tab');await ready();
      const full=await checkSupply(page,{mode,runs:1,kind:'audit6',device:process.argv.includes('--auto')?'auto':'resident'});
      if(!full.pass)process.exitCode=1;
    }
    if((strict||['audit6','sweep'].includes(kind))&&!result.pass)process.exitCode=1;
  }else await meshCheck(page);
  if(!profile&&supply&&!process.argv.includes('--mode')){
    await page.addInitScript(()=>{
     const W=window.Worker;
     window.Worker=class extends W{
       postMessage(m,...rest){
         if(m?.spec?.device==='resident'){
           window.hist=[];this.addEventListener('message',({data:s})=>{
             if(s.type==='sample'&&s.pour&&performance.now()-window.beg<=6000)
              window.hist.push([performance.now()-window.beg,s.step,s.supply.requestedMl/50,s.supply.createdMl,s.totals.error,s.compression,s.totals.a]);
           });
         }
         if(m?.inlet?.pour)window.beg=performance.now();
         return super.postMessage(m,...rest);
       }
     }
    });
    await page.reload({waitUntil:'networkidle'});await page.click('#liquid-tab');await ready();
    await page.locator('#l-options summary').click();
    await select('mode','legacy');await select('device','resident');await select('spacing','4');await $('fill').fill('0');
    console.log('0은 예열 · 표본/s, P95 ms, 첫 물 ms, 마지막 ms, 스텝, 급수 모의 s, mL, 수지 오차 %, 최대 압축 비율, A 진입 ms');
    for(let k=0;k<6;k++){
     await click('apply');await ready();await wait(350);await click('pour');await wait(6100);await click('pour');
     assert.match(await get('status'),/상주/);
     console.log(k,await page.evaluate(()=>{
       const h=hist,dt=h.slice(1).map((r,i)=>r[0]-h[i][0]).sort((a,b)=>a-b);
       return [h.length/6,dt[Math.ceil(dt.length*.95)-1],h.find(x=>x[3]>0)?.[0],...h.at(-1).slice(0,6),Math.max(...h.map(r=>r[5])),h.find(x=>x[6]>0)?.[0]].map(x=>x==null?null:+x.toFixed(4));
     }));
    }
  }
  assert.deepEqual(errors,[]);
}finally{await browser.close();await server?.close();}

async function meshCheck(page){
  const {triTable}=await import('three/addons/objects/MarchingCubes.js');
  const {kernel}=await import('../src/simulation/liquid/neighbors.js');
  const {readFileSync}=await import('node:fs');
  const {polygonize}=await import('../src/simulation/liquid/mesh.js');
  const {vessel}=await import('../src/simulation/liquid/vessels.js');
  for(const N of [32,64,96]){
  const cup=vessel('glass'),d=.005,h=(.08+4*d)/(N-6);
  const origin=[-N*h/2,cup.y+cup.H/2-N*h/2,-N*h/2],pts=[];
  for(let i=-3;i<=3;i++)for(let j=-3;j<=3;j++)for(let k=-3;k<=3;k++)pts.push([i*d,cup.y+cup.H/2+j*d,k*d]);
  const field=new Float32Array(N**3);
  for(const p of pts){
   const [ix,iy,iz]=p.map((v,i)=>Math.round((v-origin[i])/h));
   const pad=Math.ceil(2*d/h)+1;
   for(let x=ix-pad;x<=ix+pad;x++)for(let y=iy-pad;y<=iy+pad;y++)for(let z=iz-pad;z<=iz+pad;z++){
   let q=1-((x*h+origin[0]-p[0])**2+(y*h+origin[1]-p[1])**2+(z*h+origin[2]-p[2])**2)/(4*d*d);
   if(q>0)field[x+N*y+N*N*z]+=kernel*q**3;
  }
  }
  const cpu=polygonize(field,N,origin,h,50000);
  const src=readFileSync('src/simulation/liquid/gpu/mesh.js','utf8').replace(/^import.*$/gm,'');
  const code='const triTable=new Int32Array(['+triTable.join(',')+']); const kernel='+kernel+';'+src;
  const source=readFileSync('src/simulation/liquid/gpu/mesh.wgsl','utf8');
  const result=await page.evaluate(async({cup,pts,code,source,d,N})=>{
   const {createMesh}=await import(URL.createObjectURL(new Blob([code],{type:'text/javascript'})));
   const device=await(await navigator.gpu.requestAdapter()).requestDevice();
   const U=GPUBufferUsage,mk=(size,usage)=>device.createBuffer({size,usage});
   const particles=mk(pts.length*64,U.COPY_DST|U.STORAGE),args=mk(16,U.STORAGE|U.COPY_SRC|U.COPY_DST);
   const a=new Float32Array(pts.length*16);pts.forEach((v,i)=>{a.set(v,i*16);a[i*16+8]=2;a[i*16+15]=1;});device.queue.writeBuffer(particles,0,a);
   const result=[];
   for(const max of [50000,1]){
     const g=await createMesh(device,[particles],args,source,max),e=device.createCommandEncoder();
     e.clearBuffer(args);g.generateMesh(e,0,{d,n:pts.length,cups:[cup]},0,N);
     const copy=mk(16+96*max,U.MAP_READ|U.COPY_DST);
     e.copyBufferToBuffer(args,0,copy,0,16);e.copyBufferToBuffer(g.vertex,0,copy,16,max*96);
     device.queue.submit([e.finish()]);await copy.mapAsync(GPUMapMode.READ);
     const mapped=copy.getMappedRange(),count=new Uint32Array(mapped)[0],v=new Float32Array(mapped,16);
     result.push([count,Array.from(v.slice(0,8*count)).filter((_,k)=>k%8<3)]);
     copy.destroy();g.dispose();
   }
   device.destroy();return result;
  },{cup,pts,code,source,d,N});
  console.log(N+'³ CPU/GPU/초과',cpu.triangles,result[0][0]/3,result[1][0]);
  assert.equal(result[1][0],0);assert.equal(result[0][0]/3,cpu.triangles);
  let err=0;for(let i=0;i<cpu.positions.length;i++)err=Math.max(err,Math.abs(cpu.positions[i]-result[0][1][i])/h);
  console.log('max error',err);assert.ok(err<.01);
  }
}
