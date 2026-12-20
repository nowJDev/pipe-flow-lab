// 공개 사용 안내의 내부 링크와 두 언어에 인용한 급수·벽면 측정 기록을 대조한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {dirname,resolve,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const read=f=>readFileSync(resolve(root,f),'utf8').replaceAll('\r\n','\n');
const intro=['README.md','README.en.md'];
const documents=[...intro,...readdirSync(resolve(root,'docs'),{recursive:true})
  .filter(f=>f.endsWith('.md')).map(f=>'docs/'+f)];
test('문서의 상대 링크와 제목이 연결된다',()=>{
  const anchors=new Map(),links=[];
  for(const f of documents){
    const s=read(f).replace(/```[\s\S]*?```/g,'');
    const ids=Array.from(s.matchAll(/^#+ (.+)$/gm),([,title])=>title.replace(/\[([^\]]*)\]\([^)]+\)/g,'$1')
      .toLowerCase().replace(/[^\p{L}\p{M}\p{N}_\- ]/gu,'').trim().replaceAll(' ','-'));
    anchors.set(resolve(root,f),new Set(ids));
    for(const [,url] of s.matchAll(/\]\(([^)\n]+)\)/g)){
      if(/^(https?:|mailto:)/.test(url))continue;
      const [file,id]=decodeURIComponent(url).split('#');
      links.push([f,file?resolve(root,dirname(f),file):resolve(root,f),id]);
    }
  }
  for(const [f,target,id] of links){
    const note=f+' → '+relative(root,target)+(id?'#'+id:'');
    assert.ok(!relative(root,target).startsWith('..'+sep)&&existsSync(target),note);
    if(id)assert.ok(anchors.get(target)?.has(id),note);
  }
});
test('기준 버전의 5회 실측과 실행 링크를 한글·영문에서 함께 유지한다',()=>{
  const rows=JSON.parse(read('docs/improvements/supply.json'));
  for(const mm of [5,4]){
    const runs=rows.filter(r=>r.kind==='real'&&r.index>0&&r.mm===mm);
    assert.deepEqual(runs.map(r=>r.index),[1,2,3,4,5]);
    for(const r of runs){
      const ml=r.created*mm**3/1000;
      assert.ok(Math.abs(ml-r.ml)<1e-9);
      assert.equal(r.pass,r.safe&&r.time>=5.88&&ml>=294&&ml<=306&&r.display.fps>=30&&r.display.p95<=1000/30);
    }
    const median=runs.map(r=>r.ml).sort((a,b)=>a-b)[2];
    for(const f of intro){
      const s=read(f);
      assert.ok(s.includes(median+' mL')&&s.includes('docs/improvements/results.md'),f);
      assert.ok(s.includes('](https://nowjdev.github.io/pipe-flow-lab/)'),f);
    }
  }
  for(const r of JSON.parse(read('docs/improvements/walls.json'))){
    if(r.maxD===256&&r.status==='수렴'&&r.coverage>=.95)
      assert.equal(r.wall,r.mae<=.01?'pass':'fail');
  }
});

test('후속 급수 시험의 초깃값·중앙값·미달과 모의 시험 중단을 구분한다',()=>{
  const data=JSON.parse(read('docs/roadmap/supply.json'));
  const report=read('docs/roadmap/results.md');
  assert.ok(report.includes(data.first.click.ml+' mL'));
  for(const row of data.fullAudits){
    assert.equal(row.time,6);
    assert.equal(row.leaks,0);
    assert.ok(row.steps>0&&row.pass);
  }
  for(const mm of [5,4])for(const device of ['resident','auto']){
    const set=data.trials.filter(r=>r.mm===mm&&r.device===device&&r.index>0);
    const real=set.filter(r=>r.kind==='real'),sim=set.filter(r=>r.kind==='sim');
    assert.deepEqual(real.map(r=>r.index),[1,2,3,4,5]);
    for(const row of set){
      assert.ok(Math.abs(row.ml-row.created*mm**3/1000)<1e-9);
      assert.ok(Math.abs(row.ml+row.remainder-50*row.time)<1e-6);
      if(row.kind==='real')assert.equal(row.pass,row.safe&&row.ml>=294&&row.ml<=306&&row.time>=5.88&&
        row.display.fps>=30&&row.display.p95<=1000/30);
    }
    const label=mm+' mm · '+(device==='auto'?'자동':'상주 고정');
    const row=report.split('\n').find(l=>l.startsWith('| '+label+' |'));
    assert.ok(row?.includes(real.map(x=>x.ml).sort((a,b)=>a-b)[2]+' mL'));
    assert.ok(row.endsWith('| '+real.filter(r=>r.pass).length+'/5 | '+
      (sim.length===5?sim.filter(r=>r.pass).length+'/5':'예열 중단')+' |'));
  }
});
