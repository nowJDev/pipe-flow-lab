// 실제 Chrome WebGPU의 받침대 유속과 수심을 CPU 보존식에 대조한다.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createServer} from 'vite';

const server=await createServer({server:{host:'127.0.0.1',port:0,open:false,hmr:false}});
let browser;
try{
  await server.listen();
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage();
  await page.route('**/tray-probe',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}));
  await page.goto(server.resolvedUrls.local[0]+'tray-probe');
  const report=await page.evaluate(async()=>{
    const {tray,advanceTray,sampleTray}=await import('/src/simulation/liquid/tray.js');
    const {createTrayStep}=await import('/src/simulation/liquid/gpu/tray.js');
    const device=await (await navigator.gpu.requestAdapter()).requestDevice();
    try{
      const rows=[];
      const step=await createTrayStep(device);
      for(const scale of [2,4])for(const kind of ['rest','impact','spread']){
        let grid=tray(19,13,.0025,scale);
        if(kind==='rest')for(let k=0;k<grid.cells.length;k+=3)grid.cells[k]=.002;
        else{
          const i=(kind==='impact'?18:123)*3;
          grid.cells[i]=.004;
          if(kind==='impact'){grid.cells[i+1]=.001;grid.cells[i+2]=-.0003;}
        }
        let gpu=grid;
        const ml=sampleTray(grid).ml;
        for(let k=0;k<20;k++){
          grid=advanceTray(grid,.001);
          gpu=await step(gpu,.001);
        }
        const deltaMl=Math.abs(ml-sampleTray(gpu).ml);
        const error=Math.max(...grid.cells.map((v,k)=>Math.abs(v-gpu.cells[k])));
        rows.push({kind,scale,deltaMl,error});
      }
      return rows;
    }finally{device.destroy();}
  });
  console.table(report);
  assert.ok(report.every(row=>row.deltaMl<1e-5&&row.error<1e-7));
}finally{
  await browser?.close();
  await server.close();
}
