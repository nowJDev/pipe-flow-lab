// Chrome에서 같은 용기 조합을 빌드별로 교대 실행하고 승인 수량과 이송 시간을 JSONL로 저장한다.
import {parseArgs} from 'node:util';
import {appendFileSync,existsSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import {preview} from 'vite';
import {attemptWindow} from '../src/simulation/liquid/gpu/profile.js';
import {aggregate,compare,gradeMotion,pairs,qualify,readRecords,scenario,summarize} from './cup-speed.mjs';

const {values:v}=parseArgs({options:{
  base:{type:'string'},candidate:{type:'string'},out:{type:'string'},pairs:{type:'string',default:'.*'},
  sequence:{type:'boolean'},supply6:{type:'boolean'},follow:{type:'boolean'},runs:{type:'string',default:'1'},device:{type:'string',default:'auto'},
  kernel:{type:'string',default:'auto'},'limit-ms':{type:'string',default:'120000'}
}});
const versions=Object.entries({base:v.base,candidate:v.candidate}).filter(([,value])=>value);
const runs=Number(v.runs),limit=Number(v['limit-ms']),filter=new RegExp(v.pairs),subset=pairs.filter(pair=>filter.test(pair));
if(v.supply6&&v.sequence||!versions.length||!subset.length||!Number.isInteger(runs)||runs<1||!Number.isFinite(limit)||limit<=0||
  v.follow&&(!v.supply6&&!v.sequence||limit<6000)||!['auto','serial','local','parallel','adaptive'].includes(v.kernel)||
  !['auto','cpu','resident'].includes(v.device)||v.out&&!v.out.endsWith('.jsonl'))throw Error(
  '예시 명령은 node scripts/check-cup-speed.mjs --base=../base --candidate=dist --out=../speed.jsonl 입니다.');
const {chromium}=createRequire(import.meta.url)('playwright-core');
const viewport={width:1440,height:960};
const prior=v.out&&existsSync(v.out)?readFileSync(v.out,'utf8'):'';
const records=readRecords(prior);
if(prior&&!prior.endsWith('\n'))appendFileSync(v.out,'\n');
const browser=await chromium.launch({channel:'chrome',headless:true});
const servers=[],targets=[];

// 기본 시험은 Worker 표본만 관찰한다. 커널 대조는 초기화 옵션만 분리한다.
function observe(kernel){
  window.wall=()=>performance.timeOrigin+performance.now();
  window.el=id=>document.getElementById('l-'+id);
  window.rows=[];
  window.paint=[];
  document.addEventListener('visibilitychange',()=>{if(document.hidden)window.fault='탭 숨김';});
  window.Worker=class extends window.Worker{
    postMessage(m,...rest){
      if(kernel!=='auto'&&m?.type==='init'&&m.spec?.model==='pbf')
        m={...m,spec:{...m.spec,parallelPBF:['parallel','adaptive'].includes(kernel),partialRows:kernel==='local',
          adaptiveRows:kernel==='adaptive'}};
      return super.postMessage(m,...rest);
    }
    constructor(...args){
      super(...args);
      let probe;
      this.addEventListener('message',({data:s})=>{
        if(s.type==='ready'&&s.record){
          const {move,empty,decision,budgetMs,timeout,choices}=s.record;
          probe={move,empty,decision,budgetMs,timeout,choices};
        }
        if(s.type==='error'&&s.jobId!=null)window.fault=s.reason;
        if(s.type==='frame'&&s.jobId===window.last?.jobId)paint.push(s);
        if(s.type!=='sample'||!s.totals||s.jobId<window.last?.jobId)return;
        const received=wall();
        if(s.jobId!==window.last?.jobId)window.rows=[];
        const x={received,approved:s.approvedAtMs||received,applied:s.appliedAtMs,time:s.time,
          created:s.supply?.createdMl??s.created*s.unit,initial:s.initial*s.unit,
          n:s.n,totals:s.totals,supply:s.supply,active:s.active,ms:s.ms,dt:s.dt,batchCap:s.batchCap,
          jobId:s.jobId,backend:s.backend,resident:s.resident,compression:s.step?s.compression??null:0,
          mode:s.mode,reason:s.reason,mm:s.d*1000,capacity:s.capacity,
          block:s.block,pour:s.pour,obstacle:s.obstacle,types:s.cups.map(c=>c.type).join('/'),
          epoch:s.epoch,maxSpeed:s.maxSpeed,specialBatch:s.specialBatch,attempts:s.attempts,setup:s.setup,probe,
          seq:s.lastSeq,step:s.step,pose:['x','y','z','rx','ry','a'].map(k=>s.cups[0][k]??0),stats:s.mixedStats??s.resolution??null};
        window.last=x;
        rows.push(x);
      });
    }
  };
}
async function read(page){
  return page.evaluate(()=>{
    if(window.fault)throw Error(fault);
    return window.last;
  });
}
async function open(target,fill=0){
  const page=await browser.newPage({viewport});
  try{
    page.on('pageerror',e=>page.evaluate(reason=>{window.fault=reason;},e.message).catch(()=>{}));
    await page.addInitScript(observe,v.kernel);
    await page.goto(target.url);
    await page.click('#liquid-tab');
    await page.waitForFunction(()=>window.fault||window.last);
    if(fill||v.device!=='auto'){
      const job=(await read(page)).jobId;
      await page.locator('#l-options summary').click();
      await page.selectOption('#l-device',v.device);
      await page.fill('#l-fill',String(fill));
      await page.click('#l-apply');
      await page.waitForFunction(id=>window.fault||last.jobId>id,job);
      await page.locator('#l-options summary').click();
    }
    await read(page);
    return page;
  }catch(error){await page.close();throw error;}
}
async function select(page,pair,fill=0){
  for(const [i,type] of pair.split('/').entries()){
    const before=await read(page);
    if(before.types.split('/')[i]===type)continue;
    await page.selectOption('#l-cup',String(i));
    await page.selectOption('#l-type',type);
    const wait=id=>window.fault||last.jobId>id||el('use-auto').offsetWidth||
      /설정하세요|줄여 주세요|기존 실험 유지/.test(el('constraint').textContent);
    await page.waitForFunction(wait,before.jobId);
    if(await page.isVisible('#l-use-auto')){
      await page.click('#l-use-auto');
      await page.waitForFunction(wait,before.jobId);
    }
    if((await read(page)).jobId===before.jobId)throw Error(await page.textContent('#l-constraint'));
  }
  await page.selectOption('#l-cup','0');
  const s=await read(page);
  if(s.types!==pair||s.created!==0||!s.backend||!s.mm||Math.abs(s.initial-fill)>s.mm**3/2000+1e-8||
    !await page.evaluate(()=>el('cup').value==='0'&&el('rate').value==='50'&&el('speed').value==='1'))
    throw Error('용기·초기량·급수·재생 조건 불일치');
  return {mode:s.mode,backend:s.backend,reason:s.reason,mm:s.mm,capacity:s.capacity,initial:s.initial,
    specialBatch:s.specialBatch,setup:s.setup,probe:s.probe};
}
async function supply(page,ms=3000){
  const {begin,observedMs}=await page.evaluate(async ({duration,follow})=>{
    window.paint=[];
    if(el('pour').disabled||last.pour)throw Error('급수 시작 불가');
    window.rows=[last];
    const start=last.time,begin=wall();
    el('pour').click();
    await new Promise(resolve=>setTimeout(resolve,duration));
    while(follow&&wall()-begin<follow&&!window.fault&&last.pour&&!last.block&&last.time-start<6-1e-7)
      await new Promise(resolve=>setTimeout(resolve,20));
    const observedMs=follow?Math.min(follow,wall()-begin):duration;
    if(el('pour').getAttribute('aria-pressed')==='true')el('pour').click();
    return {begin,observedMs};
  },{duration:ms,follow:v.follow&&v.supply6?limit:0});
  await page.waitForFunction(t=>window.fault||last.received>t&&!last.pour,begin+ms);
  const {samples,frames}=await page.evaluate(()=>{
    if(window.fault)throw Error(fault);
    return {samples:rows,frames:paint};
  });
  const result=aggregate(samples,begin,ms,'supply',frames,observedMs);
  result.approvalWindow=attemptWindow(samples[0],samples.at(-1));
  return result;
}
async function transfer(page,timeout){
  const {samples,begin,ended}=await page.evaluate(async timeout=>{
    if(el('transfer').disabled)throw Error('이송 시작 불가');
    const state=window.last;
    window.rows=[state];
    const begin=wall();
    el('transfer').click();
    for(;;){
      if(window.fault)throw Error(fault);
      const active=rows.some(s=>s.active===0);
      if(active&&last.active==null||last.seq>state.seq&&last.block||
        last.time-state.time>=9-1e-7||wall()-begin>=timeout)break;
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    const ended=wall();
    if(last.active!=null)el('empty').click();
    return {samples:rows,begin,ended};
  },timeout);
  const m=aggregate(samples,begin,Math.min(timeout,ended-begin),'transfer');
  m.approvalWindow=attemptWindow(samples[0],samples.at(-1));
  m.stopAtMs=ended-begin;
  if(timeout>6000&&m.elapsedMs>6000){
    const partial=aggregate(samples,begin,6000,'transfer');
    m.at6s={simS:partial.simS,pace:partial.pace,totals:partial.totals};
  }
  return m;
}

async function sequence(target){
  const page=await open(target),results=[];
  try{
    for(const pair of ['glass/beaker','glass/honeycomb','glass/beaker']){
      const config=await select(page,pair);
      const fill=await supply(page);
      // 연장 시험에서도 3초 급수와 따르기 6초 시점은 유지하고 복귀까지 관찰한다.
      const move=await transfer(page,v.follow?limit:6000);
      // 연속 조작은 급수 중지 직후 공중에서 A로 낙하 중인 잔량까지 따로 표시한다.
      const availableMl=move.startMl+(move.startAir||0);
      results.push({pair,config,supply:fill,transfer:move,availableMl,
        ...gradeMotion(pair,fill,{...move,startMl:availableMl})});
      await page.waitForFunction(()=>window.fault||last.active==null);
    }
    const status=results.some(x=>!['ok','cutoff'].includes(x.status))?'failure':
      results.some(x=>x.status==='cutoff')?'cutoff':'ok';
    return {results,status};
  }finally{await page.close();}
}
async function one(target,pair){
  let page=await open(target);
  const result={pair,status:'failure',scenario:scenario(pair)};
  try{
    result.config=await select(page,pair);
    result.supply=await supply(page,v.supply6?6000:3000);
    if(v.device==='resident'&&result.config.backend!=='WebGPU 상주'){
      result.status='unsupported';
      return result;
    }
    if(v.supply6){
      result.status=result.supply.strict===true?'ok':result.supply.strict===false?'miss':'unsupported';
      return result;
    }
    if(!result.supply.safe||result.supply.ml<=0)return result;
    await page.close();
    if(['sealed','empty'].includes(result.scenario)){
      page=await open(target);
      await select(page,pair);
      // 화면에서는 승인된 첫 모의 20 ms까지 기다린다. 정확한 1 mL 대조는 check-pour-pairs에서 별도 시행한다.
      const begin=await page.evaluate(()=>{const t=wall();el('pour').click();return t;});
      await page.waitForFunction(t=>window.fault||last.approved>t&&
        (last.supply?.requestedMl>=1-1e-8||last.block),begin,{timeout:limit});
      const first=await read(page);
      await page.evaluate(()=>{if(el('pour').getAttribute('aria-pressed')==='true')el('pour').click();});
      await page.waitForFunction(()=>window.fault||!last.pour,null,{timeout:limit});
      const start=(await read(page)).time;
      await page.waitForFunction(t=>window.fault||last.time>=t+.6,start,{timeout:limit});
      const s=await read(page);
      result.rejection={minRequestedMl:1,requestedMl:s.supply?.requestedMl,actualMl:s.created,
        disabled:await page.isDisabled('#l-transfer'),a:s.totals.a,b:s.totals.b,
        drain:s.totals.flows?.['A.drain']?.positive,firstRequestMs:first.received-begin};
      let valid=result.scenario==='sealed'&&result.rejection.disabled&&s.totals.b===0&&
        (!pair.startsWith('hourglass/')||s.totals.a===0);
      if(result.scenario==='empty'&&!result.rejection.disabled){
        await page.click('#l-transfer');
        await page.waitForFunction(()=>window.fault||last.active!=null||last.block,{timeout:3000});
        const after=await read(page);
        result.rejection.block=after.block;
        valid=s.totals.a===0&&after.active==null&&after.block?.includes('비어')&&
          Math.abs(result.rejection.drain-s.created)<1e-7;
      }
      if(valid&&s.created>0&&s.supply?.requestedMl>=1-1e-8&&!s.totals.leaks&&!s.totals.residual)
        result.status='expected';
      return result;
    }
    result.attempts=[];
    for(const ml of [20,10,1]){
      page=await open(target,ml);
      try{result.transferConfig=await select(page,pair,ml);break;}
      catch(error){
        if(!/배치|초기 A|한도/.test(error.message)||ml===1)throw error;
        result.attempts.push({ml,reason:error.message});
        await page.close();
      }
    }
    if(v.device==='resident'&&result.transferConfig.backend!=='WebGPU 상주'){
      result.status='unsupported';
      return result;
    }
    await page.waitForFunction(()=>window.fault||last.time>=.5,null,{timeout:limit});
    result.transfer=await transfer(page,limit);
    Object.assign(result,gradeMotion(pair,result.supply,result.transfer));
    if(result.status==='cutoff'&&limit===120000)result.status='timeout';
    return result;
  }catch(error){return {...result,error:error.message.split('\n')[0]};}
  finally{await page.close();}
}
try{
  for(const [name,path] of versions){
    const outDir=resolve(path);
    if(!existsSync(resolve(outDir,'index.html')))throw Error('배포 빌드가 필요합니다.');
    const server=await preview({build:{outDir},preview:{host:'127.0.0.1',open:false,port:4576+targets.length}});
    servers.push(server);
    const asset=readFileSync(resolve(outDir,'index.html'),'utf8').match(/src="[^"]*assets\/([^"]+.js)"/)?.[1];
    if(!asset)throw Error('빌드 자산을 확인할 수 없습니다.');
    targets.push({name,asset,url:server.resolvedUrls.local[0]});
  }
  const keys=[],comparisons=[];
  for(const [index,pair] of (v.sequence?['sequence']:subset).entries()){
    const sets={base:[],candidate:[]};
    for(let run=runs===5?0:1;run<=runs;run++){
      const order=(index+run)%2===0?[...targets].reverse():targets;
      for(const target of order){
        const env={platform:process.platform,chrome:browser.version(),viewport,device:v.device,limit,kernel:v.kernel};
        const key=['cup-speed-5',runs,v.follow?'follow':v.supply6?'6s':'3s',env.platform,env.chrome,v.device,v.kernel,limit,target.name,target.asset,pair,run].join('|');
        keys.push(key);
        if(!records.has(key)){
          const interruptions=[];
          let result;
          for(let attempt=0;attempt<2;attempt++){
            try{result=v.sequence?await sequence(target):await one(target,pair);}
            catch(error){result={status:'failure',error:error.message.split('\n')[0]};}
            if(!/탭 숨김|Target page.*closed/.test(result.error))break;
            interruptions.push(result.error);
          }
          const row={key,...env,asset:target.asset,version:target.name,pair,run,interruptions,...result};
          const line=JSON.stringify(row);
          if(v.out)appendFileSync(v.out,line+'\n');
          console.log(line);
          records.set(key,row);
        }
        if(run)sets[target.name].push(records.get(key));
      }
    }
    if(!v.sequence&&!v.supply6&&versions.length===2)comparisons.push({pair,...compare(sets.base,sets.candidate)});
  }
  const report=summarize([...records.values()],keys);
  console.error(JSON.stringify({report,comparisons}));
  if(v.supply6)for(const target of targets)for(const pair of subset){
    const samples=keys.map(k=>records.get(k)).filter(x=>x.run&&x.version===target.name&&x.pair===pair);
    const grade=qualify(samples);
    console.error(JSON.stringify({pair,version:target.name,runs,...grade}));
    if(runs===5&&!grade.qualified)process.exitCode=1;
  }
  if(report.missing||report.pending||report.failed&&!(v.supply6&&runs===5)||
    comparisons.some(x=>x.status!=='ok'))process.exitCode=1;
}finally{await browser.close();for(const server of servers)await server.close();}
