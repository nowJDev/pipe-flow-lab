// 용기 검색과 해상도 판정, 키보드 탐색 및 미리보기를 관리한다.
import {allNames} from './vessels.js';
import {model} from './geometry/compile.js';
import {levels,resolveMode,supplyBudget} from './backend.js';
import {particles} from './particles.js';
import {fill} from './emitter.js';
import {$} from './controls.js';

const groups=['기본','비대칭','내부 구조','특수 배출','조형'];
const keys=Object.keys(allNames);
const group=id=>groups[Math.ceil(Math.max(0,keys.indexOf(id)-7)/5)];
export function filterModels(text,kind=''){
  return keys.filter(id=>(!kind||group(id)===kind)&&(id+' '+allNames[id]+' '+group(id)).toLowerCase()
    .replaceAll(' ','').includes(text.toLowerCase().replaceAll(' ','')));
}

export function spacingPlan(cups,requested){
  const width=Math.min(...cups.map(c=>model(c.type)?.width??Infinity));
  const mm=requested||Array.from(levels.keys()).find(v=>width/v>=4);
  const cells=width/mm,ok=levels.has(mm)&&cells>=4;
  return {mm,cells,ok,reason:!ok?'통로 폭 '+width+' mm · 입자 간격을 자동 또는 '+width/4+' mm 이하로 설정하세요.':
    cells<8?'통로 '+cells.toFixed(1)+'간격 · 정성 관찰용':''};
}

// 실제 초기 배치와 입자 예산을 함께 검사한다. B는 빈 상태로 시작한다.
export function planSelection(applied,pair,limits){
  const {mode='legacy',mm=0,device='auto',model:solver='pbf'}=applied;
  const requested={mode,mm:mode==='legacy'?mm:resolveMode(mode).mm};
  const reject=(reason,limitingCup='A')=>({kind:'reject',requested,effective:null,reason,limitingCup,capacity:0,backend:null});
  if(!['pbf','dfsph'].includes(solver))return reject('용기 선택이 고정된 연구 사례입니다.');
  const widths=pair.map(c=>model(c.type)?.width??Infinity);
  const invalid=pair.findIndex((c,i)=>!Object.hasOwn(allNames,c.type)||c.shape&&(!Number.isFinite(widths[i])||widths[i]<=0));
  if(invalid>=0)return reject('용기 통로 폭을 확인할 수 없습니다.',invalid?'B':'A');
  const limitingCup=widths[1]<widths[0]?'B':'A';
  const ml=pair[0].type==='funnel'?0:applied.fill??0;
  if(!Number.isFinite(ml)||ml<0||ml>400)return reject('초기 A는 0~400 mL로 설정하세요.');
  const auto=mode==='legacy'&&!mm;
  const candidates=auto?[]:[requested];
  for(const spacing of levels.keys()){
    if(mode==='legacy'&&spacing===mm)continue;
    candidates.push({mode:'legacy',mm:spacing});
  }
  let reason='';
  for(const [index,effective] of candidates.entries()){
    const width=spacingPlan(pair,effective.mm);
    if(!width.ok)continue;
    const plan=resolveMode(effective.mode,effective.mm,limits);
    const wanted=Math.round(ml/(plan.d**3*1e6));
    if(wanted>plan.capacity){
      reason='초기 A의 입자 수가 계산 한도를 초과합니다.';
      continue;
    }
    const initial=wanted?fill({...particles(wanted,plan.d),cups:pair},ml):0;
    if(initial!==wanted){
      reason='용기 A에 초기 '+ml+' mL를 배치할 수 없습니다. 초기량을 줄여 주세요.';
      continue;
    }
    const backend=plan.gpu?device:'cpu';
    const kind=auto||index===0?'apply':'offer';
    return {kind,requested,effective,limitingCup:reason?'A':limitingCup,capacity:plan.capacity,backend,initial,
      ...supplyBudget(plan,initial,6*(applied.rate??50)),reason:[reason,width.reason,!plan.gpu&&plan.reason].filter(Boolean).join(' · ')};
  }
  return reject(reason||'통로 폭을 만족하는 입자 간격이 없습니다.',reason?'A':limitingCup);
}

export function gallery(pick){
  const popup=$('catalog'),q=$('search'),grid=$('cards'),cat=$('group');
  const cards=new Map();
  let worker;
  for(const name of groups)cat.add(new Option(name,name));
  function show(){
    const ids=filterModels(q.value,cat.value);
    $('count').textContent=ids.length+'종';
    grid.replaceChildren(...ids.map(id=>{
      const b=cards.get(id);
      b.setAttribute('aria-pressed',String(id===$('type').value));
      return b;
    }));
    if(!ids.length)grid.textContent='일치하는 용기가 없습니다.';
  }
  for(const id of keys){
    const item=document.createElement('button'),image=document.createElement('canvas');
    const name=document.createElement('strong'),note=document.createElement('small'),detail=document.createElement('small');
    image.width=144;image.height=108;image.setAttribute('aria-hidden','true');
    name.textContent=allNames[id];note.textContent=group(id);
    const s=model(id);
    detail.textContent=s?s.width+' mm 통로 · '+spacingPlan([{type:id}],0).mm+' mm 간격':'기본 실험';
    if(id==='hourglass')detail.textContent='밀폐 · 뒤집기 실험';
    if(id==='funnel')detail.textContent='열린 출구 · 연속 급수';
    item.append(image,note,name,detail);
    item.onclick=()=>{popup.close();pick(id);};
    cards.set(id,item);
  }
  $('gallery').onclick=()=>{
    if(!worker){
      worker=new Worker(new URL('./thumbnail.worker.js',import.meta.url),{type:'module'});
      worker.onmessage=({data:{id,pixels,ml}})=>{
        const card=cards.get(id);
        card.firstChild.getContext('2d').putImageData(new ImageData(pixels,144,108),0,0);
        card.children[1].textContent=group(id)+(id==='funnel'?'':' · 약 '+Math.round(ml)+' mL');
      };
      worker.postMessage(keys);
    }
    $('catalog-title').textContent='용기 '+(+$('cup').value?'B':'A')+' 선택';
    q.value=cat.value='';show();popup.showModal();q.focus();
  };
  $('close').onclick=()=>popup.close();
  popup.onclose=()=>$('gallery').focus();
  q.oninput=cat.onchange=show;
  popup.onkeydown=e=>{
    if(e.key==='Enter'&&e.target===q){e.preventDefault();grid.querySelector('button')?.click();return;}
    const buttons=Array.from(grid.querySelectorAll('button'));
    const cols=getComputedStyle(grid).gridTemplateColumns.split(' ').length;
    const step={ArrowUp:-cols,ArrowDown:cols,ArrowRight:1,ArrowLeft:-1}[e.key];
    if(step&&(e.target===q&&e.key==='ArrowDown'||grid.contains(e.target))){
      e.preventDefault();
      const i=buttons.indexOf(e.target);
      buttons[i<0?0:Math.max(0,Math.min(buttons.length-1,i+step))]?.focus();
    }
  };
  return ()=>worker?.terminate();
}

function draw(results,mm){
  const boot=!!results[0].direction,end=boot?6:1.05;
  const host=$('results'),table=document.createElement('table');
  const add=(items,tag='td')=>{
    const row=table.insertRow();
    for(const v of items){
      const cell=document.createElement(tag);cell.textContent=v;row.append(cell);
    }
  };
  add(['용기','초기 mL','잔량 mL','첫 유출','최대 mL/s','누수','질량 오차','계산 시간'],'th');
  for(const [i,r] of results.entries())add([boot?'앞코 '+r.direction:(i?'B · ':'A · ')+allNames[r.type],r.initial.toFixed(2),r.remaining.toFixed(2),
    r.angle===null?'미관측':r.angle.toFixed(1)+'°',r.peak.toFixed(2),r.leaks+'회',r.error.toFixed(3)+'%',(r.ms/1000).toFixed(2)+' s']);
  const graph=document.createElement('canvas'),g=graph.getContext('2d');
  graph.width=760;graph.height=185;graph.setAttribute('role','img');
  graph.setAttribute('aria-label','모의 시간별 잔량과 유출량');
  g.font='13px system-ui';
  for(const [i,key] of ['ml','rate'].entries()){
    const x=45+375*i,peak=Math.max(1,...results.flatMap(r=>r.points.map(p=>p[key])));
    g.fillStyle='#234348';g.fillText(i?'유출량 (mL/s)':'잔량 (mL)',x,18);
    g.fillText(peak.toFixed(0),x-36,41);g.fillText('0',x-14,152);g.fillText(end+' s',x+258,171);
    g.strokeStyle='#b9cec2';g.strokeRect(x,38,295,110);
    for(const [j,r] of results.entries()){
      g.strokeStyle=g.fillStyle=['#137b8b','#c56424','#7845b1'][j];
      g.fillText(boot?r.direction:j?'B':'A',x+187+j*41,18);
      g.lineWidth=2;g.beginPath();
      for(const [k,p] of r.points.entries()){
        const X=x+295*Math.min(p.time/end,1);
        if(k&&!i)g.lineTo(X,148-r.points[k-1][key]*110/peak);
        g.lineTo(X,148-p[key]*110/peak);
      }
      g.stroke();
    }
  }
  host.replaceChildren(graph,table);
  $('progress').textContent='비교 완료 · '+mm+' mm · CPU PBF';
}
export function comparison(spec,pause){
  $('basis').add(new Option('PBF / DFSPH · 정지','rest'));
  $('basis').add(new Option('PBF / DFSPH · 25 mL 급수','supply'));
  let task;
  function stop(message=''){
    if(task){
      task.terminate();task=null;pause(false);
    }
    $('progress').textContent=message;
    $('cancel').disabled=true;
  }
  $('basis').onchange=()=>{
    stop();$('results').replaceChildren();$('boot-help').hidden=$('basis').value!=='boot';
  };
  $('compare').onclick=()=>{
    stop();pause(true);
    $('results').replaceChildren();$('progress').textContent='비교 준비 중';
    let w;
    try{w=task=new Worker(new URL('./compare.worker.js',import.meta.url),{type:'module'});}
    catch(e){pause(false);stop('비교 실패 · '+e.message);return;}
    $('cancel').disabled=false;
    w.onmessage=({data})=>{
      if(w!==task)return;
      if(data.error)stop(data.error);
      else if(data.rows){
        stop('CPU 비교 · 표면장력 0 · 수위는 A 입자의 최고점입니다.');
        const table=document.createElement('table');
        const add=values=>{const row=table.insertRow();for(const v of values)row.insertCell().textContent=v;};
        add(['모델','초','A mL','수위 mm','유출각 °','압축 %','누수','발산','ms/모의 초']);
        for(const r of data.rows)add([r.model.toUpperCase(),r.time.toFixed(2),r.a.toFixed(2),r.level==null?'–':(r.level*1000).toFixed(1),
          r.angle?.toFixed(1)??'–',(100*r.peak).toFixed(2),r.leaks,r.df?.divergence.mean?.toExponential(2)??'–',Math.round(r.msPerS)]);
        $('results').replaceChildren(table);
      }
      else if(data.results){stop();draw(data.results,data.mm);}
      else $('progress').textContent='독립 계산 중 · '+data.progress+'%';
    };
    w.onerror=e=>{if(task===w)stop('비교 실패 · '+e.message);};
    try{w.postMessage({solver:['rest','supply'].includes($('basis').value)?$('basis').value:null,spec:spec(),boot:$('basis').value==='boot',fraction:$('basis').value==='fraction'});}
    catch(e){stop('비교 실패 · '+e.message);}
  };
  $('cancel').onclick=()=>stop('비교 중단');
  return ()=>{stop();$('results').replaceChildren();};
}
