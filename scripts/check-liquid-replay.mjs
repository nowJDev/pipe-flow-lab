// 실제 GPU 거절 행의 복구본과 승인 명령을 Chrome에서 재생하고 첫 불일치를 보고한다.
import {createServer} from 'vite';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const server=await createServer({server:{port:4197,host:'127.0.0.1',open:false}});
let browser;
try{
  await server.listen();
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage();
  await page.route('**/replay-audit',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>재생 검사</title>'}));
  // 정상이면 거절이 전혀 없을 수 있다. 이 시험의 Worker에 한해서만
  // 45번째 생성 직후 압축 실패를 주입해 보정 재시도와 복구 기록을 검증한다.
  const natural=process.argv.includes('--natural');
  let injected=false;
  if(!natural)await page.route(/\/step\.wgsl\?[^/]*raw/,async route=>{
    const response=await route.fetch();
    const source=await response.text();
    const marker='let e=number(36u);';
    // 실제 판정·거절·재승인 코드를 거치도록 잔차 입력만 일시적으로 크게 만든다.
    const body=source.replace(marker,'var e=number(36u);if(word(84u)>=845u&&word(84u)<=848u&&iteration<=6u){e=max(e,.022+f32(iteration)*.0001);}');
    injected=body!==source;
    await route.fulfill({response,body});
  });
  await page.goto(server.resolvedUrls.local[0]+'replay-audit');
  const result=await page.evaluate(async natural=>{
    const {restore}=await import('/src/simulation/liquid/gpu/resume.js');
    const {advance}=await import('/src/simulation/liquid/motion.js');
    const {control,cpuStep}=await import('/src/simulation/liquid/engine.js');
    const {add}=await import('/src/simulation/liquid/particles.js');
    const {measure}=await import('/src/simulation/liquid/inventory.js');
    const {homes}=await import('/src/simulation/liquid/controls.js');
    const jobId=1,cups=homes(['glass','beaker']);
    const w=new Worker('/src/simulation/liquid/gpu/resident.worker.js',{type:'module'});
    const canvas=new OffscreenCanvas(32,32);
    const spec={profile:true,validation:'sim',model:'pbf',mode:'realtime',device:'resident',cups,
      fill:100,seed:17,nozzle:cups[0].x,height:.17,rate:50};
    const {failure,replay,approved,recovered}=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('거절 행 미관측')),30000);
      let approved,rejected;
      w.onerror=e=>reject(Error(e.message));
      w.onmessage=({data:r})=>{
        if(r.type==='error'||r.type==='sample'&&r.backend==='CPU')reject(Error(r.reason));
        if(r.type==='ready'){
          w.postMessage({type:'control',jobId,seq:1,inlet:{pour:true}});
          w.postMessage({type:'run',jobId,visible:true,playing:true,speed:1});
        }
        if(r.type==='approved'){
          if(rejected&&r.step>rejected.failure.baseStep&&r.n>848){
            clearTimeout(timer);resolve({...rejected,recovered:r.step});
          }
          approved=r;
        }
        if(r.type==='reject'&&approved&&r.replay&&r.failure.baseStep>r.replay.state.step){
          if(natural){
            clearTimeout(timer);resolve({...r,approved});
          }else if(r.failure.flags===5&&r.failure.retries===2)rejected={...r,approved};
        }
      };
      w.postMessage({type:'init',jobId,spec,canvas},[canvas]);
    }).finally(()=>w.terminate());
    const log={jobId,entries:replay.entries,slots:[{complete:true,offset:0,data:replay.state}]};
    let first=null;
    const state=restore(log,jobId,control,(s,dt,{born,inlet})=>{
      advance(s,dt);
      for(const [x,y,z,u,v,w,place,stream,id] of born){
        const i=add(s,x,y,z,u,v,w);
        if(i<0||s.id[i]!==id)throw Error('생성 ID 불일치');
        s.inv.place[i]=place;s.stream[i]=stream;
      }
      Object.assign(s,inlet);
      cpuStep(s,dt);measure(s);
      if(Math.abs(s.created*s.unit+s.remainder+(s.unsent??0)-s.requestedMl)>1e-8||s.initial+s.created!==s.n+s.drained)first??=s.step;
    });
    for(const key of ['step','created','n','drained','remainder','requestedMl','unsent'])
      if(state[key]!==approved[key])first??=state.step;
    if(Math.round(state.time*1e6)!==Math.round(approved.time*1e6))first??=state.step;
    return {failure,recovered,checkpoint:replay.state.step,entries:log.entries.length,firstMismatch:first,
      step:state.step,time:state.time,n:state.n,created:state.created,remainder:state.remainder,
      requestedMl:state.requestedMl,unsent:state.unsent??0,approvedStep:approved.step};
  },natural);
  console.log(JSON.stringify({chrome:browser.version(),injected,...result}));
  if(!natural){
    assert.equal(injected,true);
    assert.ok(result.recovered>result.failure.baseStep);
  }
  assert.equal(result.firstMismatch,null);
  assert.equal(result.step,result.failure.baseStep);
  assert.ok(result.entries>0);
}finally{await browser?.close();await server.close();}
