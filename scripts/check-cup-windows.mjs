// 지정한 소스 버전의 급수와 이송을 독립된 Chrome Worker에서 전 조합 측정한다.
import {createServer} from 'node:http';
import {build} from 'vite';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {readFileSync,appendFileSync,existsSync} from 'node:fs';
import {allNames} from '../src/simulation/liquid/vessels.js';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const [file,root='.',count='1',filter='.*']=process.argv.slice(2);
if(!file||!Number.isInteger(+count)||+count<1||+count>24)throw Error('결과 경로와 동시 실행 수(1~24)를 지정하세요.');
const seen=new Set();
if(existsSync(file))for(const row of readFileSync(file,'utf8').trim().split('\n').filter(Boolean)){
  const r=JSON.parse(row);
  if(r.parallel!==+count||r.error)throw Error('실행 조건 또는 실패 행 확인 필요');
  seen.add(r.a+'/'+r.b);
}
const names=Object.keys(allNames),pattern=new RegExp(filter);
const pairs=names.flatMap(a=>names.map(b=>[a,b])).filter(p=>pattern.test(p.join('/'))&&!seen.has(p.join('/')));
const src=resolve(root,'src').replaceAll('\\','/');
const [bundle]=await build({configFile:false,logLevel:'error',resolve:{alias:[
  {find:/^\.\.\/src\//,replacement:src+'/'},{find:/^three$/,replacement:resolve('node_modules/three/build/three.module.js')}]},
  build:{write:false,lib:{entry:resolve('scripts/cup-window.js'),formats:['es']}}});
const code=bundle.output.find(r=>r.isEntry).code;
const browser=await chromium.launch({channel:'chrome',headless:true});
const srv=createServer((req,res)=>{
  if(req.url==='/engine.js'){
    res.setHeader('Content-Type','text/javascript');res.end(code);
  }else res.end('<!doctype html><title>CPU</title>');
});
try{
  await new Promise(ok=>srv.listen(0,'127.0.0.1',ok));
  const page=await browser.newPage();
  page.on('console',msg=>{if(msg.type()==='error')console.error(msg.text());});
  page.on('pageerror',e=>console.error(e.message));
  await page.goto('http://127.0.0.1:'+srv.address().port);
  let failed=0;
  await page.exposeFunction('saveResult',row=>{
    appendFileSync(file,JSON.stringify({...row,parallel:+count})+'\n');
    if(row.error||row.residual||row.leaks||row.started===(row.a==='funnel'||[row.a,row.b].includes('hourglass')))failed++;
  });
  await page.evaluate(async({pairs,n})=>{
    const make=js=>URL.createObjectURL(new Blob([js],{type:'text/javascript'}));
    const lib=location.origin+'/engine.js';
    const url=make('import {windowCase} from "'+lib+'";onmessage=({data:[a,b]})=>{try{postMessage(windowCase(a,b))}catch(e){postMessage({a,b,error:e.message})}}');
    async function run(){
      const w=new Worker(url,{type:'module'});
      try{
        while(pairs.length){
          const row=await new Promise((ok,fail)=>{
            w.onmessage=e=>ok(e.data);w.onerror=e=>fail(Error(e.message));w.postMessage(pairs.shift());
          });
          await window.saveResult(row);
        }
      }finally{w.terminate();}
    }
    await Promise.all(Array.from({length:Math.min(n,pairs.length)},run));
    URL.revokeObjectURL(url);
  },{pairs,n:+count});
  console.log(browser.version(),{pairs:pairs.length,failed});
  if(failed)process.exitCode=1;
}finally{srv.close();await browser.close();}
