// 동일한 승인 입자를 두 방향에서 실제 WebGPU 수면으로 그려 최종 알파 마스크를 읽는다.
import {createServer} from 'vite';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const server=await createServer({server:{port:4196,host:'127.0.0.1',open:false}});
let browser;
try{
  await server.listen();
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage();
  await page.route('**/screen-audit',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>수면 검사</title>'}));
  await page.goto(server.resolvedUrls.local[0]+'screen-audit');
  const result=await page.evaluate(async()=>{
    const {createDraw}=await import('/src/simulation/liquid/gpu/draw.js');
    const {experiment,cpuAdvance}=await import('/src/simulation/liquid/engine.js');
    const {updateClasses}=await import('/src/simulation/liquid/classification.js');
    const {measure}=await import('/src/simulation/liquid/inventory.js');
    const {homes}=await import('/src/simulation/liquid/controls.js');
    const {freeJet,maskStats}=await import('/src/simulation/liquid/optics.js');
    const cups=homes(['glass','beaker']);
    const s=experiment({cups,d:.005,capacity:3000,mode:'realtime',model:'pbf',fill:0,height:.17,nozzle:cups[0].x,rate:50});
    s.pour=true;
    const advance=target=>{
      while(target-s.time>=1e-6){
        const dt=cpuAdvance(s,target-s.time);
        if(!dt||!s.pour)throw Error(s.block||'급수 정지');
        measure(s);updateClasses(s,dt);
      }
    };
    while(!s.inv.counts[1]&&s.time<1)advance(s.time+.001);
    if(!s.inv.counts[1])throw Error('유리컵 도달 미확인');
    const arrival=s.time,[x,top,bottom]=freeJet(s);
    const width=80,height=Math.floor((top-bottom)*1000),center=(top+bottom)/2;
    const canvas=new OffscreenCanvas(width,height);
    const read=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
    const device=await (await navigator.gpu.requestAdapter()).requestDevice();
    device.pushErrorScope('validation');
    try{
      const points=new Float32Array(s.capacity*16);
      const buffers=[0,1].map(()=>device.createBuffer({size:points.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));
      const render=await createDraw(device,canvas,buffers);
      const scale=10,proj=[200/width,0,0,0,0,200/height,0,0,0,0,-2/89.975,0,0,0,-90.025/89.975,1];
      const rows=[];
      for(let k=20;k<=50;k++){
        advance(arrival+k*.01);
        for(let i=0;i<s.n;i++)points.set([s.x[i],s.y[i],s.z[i],s.rho[i],s.u[i],s.v[i],s.w[i],0,
          s.classes[i].value,0,0,0,0,0,0,s.inv.place[i]],16*i);
        // 원래 알파 마스크를 보존하고, 이웃 없는 물방울을 분리한 화면을 한 번 더 측정한다.
        const isolated=[];
        for(let i=0;i<s.n;i++)if(s.classes[i].value===3&&s.nearCount[i]===0&&s.y[i]>=bottom-s.d)isolated.push(i);
        for(const streamOnly of [false,true]){
          if(streamOnly)for(const i of isolated)points[16*i+1]=-1;
          device.queue.writeBuffer(buffers[0],0,points,0,s.n*16);
          for(const side of [false,true])for(const rounds of [2,4]){
            const view=side?[0,0,1,0,0,1,0,0,-1,0,0,0,0,-center*scale,-4-x*scale,1]:
              [1,0,0,0,0,1,0,0,0,0,1,0,-x*scale,-center*scale,-4,1];
            render.camera({view,proj,scale,width,height,mode:'surface',meshes:[],transmission:1,selected:0,rounds});
            render.draw(0,s);
            await device.queue.onSubmittedWorkDone();
            const bitmap=canvas.transferToImageBitmap();
            read.clearRect(0,0,width,height);read.drawImage(bitmap,0,0);bitmap.close();
            const data=read.getImageData(0,0,width,height).data;
            const mask=Uint8Array.from({length:width*height},(_,i)=>Number(data[i*4+3]>0));
            rows.push({step:s.step,time:s.time,streamOnly,isolated:isolated.map(i=>s.id[i]),side,rounds,...maskStats(mask,width)});
          }
        }
      }
      const error=await device.popErrorScope();
      if(error)throw Error(error.message);
      return {width,height,arrival,rows};
    }finally{device.destroy();}
  });
  assert.equal(result.rows.length,248);
  assert.ok(result.rows.every(r=>r.components>0));
  const groups=[];
  for(const streamOnly of [false,true])for(const side of [false,true])for(const rounds of [2,4]){
    const rows=result.rows.filter(r=>r.streamOnly===streamOnly&&r.side===side&&r.rounds===rounds);
    groups.push({streamOnly,side,rounds,frames:rows.length,disconnected:rows.filter(r=>r.components>1).length,
      longest:Math.max(...rows.map(r=>r.longest)),empty:rows.reduce((a,r)=>a+r.empty,0)});
  }
  console.log(JSON.stringify({chrome:browser.version(),groups,...result}));
  if(process.argv.includes('--strict')&&groups.some(g=>!g.streamOnly&&g.rounds===4&&(g.disconnected||g.empty)))process.exitCode=1;
  if(process.argv.includes('--strict-stream')&&groups.some(g=>g.streamOnly&&(g.disconnected||g.empty)))process.exitCode=1;
}finally{await browser?.close();await server.close();}
