// 액체 탭의 용기 선택, 실험 설정, 렌더 표본과 해설을 연결한다.
import './liquid.css';
import { $, setup, homes, target } from './controls.js';
import {isTank,pocketCases,pocketSpacing} from './phases.js';
import {gallery,comparison,spacingPlan} from './gallery.js';
import {model} from './geometry/compile.js';
import {startResident} from './gpu/resident.js';
import {meters} from './instruments.js';
import { createView } from './view.js';
import { createSurface } from './surface.js';

const key='pipe-flow-lab.liquid.v1';
const memory=new Map();
function cached(bucket){
  try{
    const v=memory.get(bucket)||JSON.parse(localStorage.getItem(key)||'{}')[bucket];
    if(v&&Date.now()-v.date<7*86400000&&v.cpu>0&&v.cost>0)return v;
  }catch{/* 저장 금지 환경에서는 다음 실행에서 다시 측정한다. */}
}
function remember(bucket,v){
  memory.set(bucket,v);
  try{localStorage.setItem(key,JSON.stringify(Object.fromEntries(memory)));}catch{/* 메모리만 사용한다. */}
}
export function createLiquid(panel,publish){
  setup();
  for(const [key,label] of Object.entries(pocketCases))$('scenario').add(new Option(label,key));
  const types=['glass','beaker'];
  let selected=0,targets=homes(types);
  let worker,seq=0,jobId=0,visible=false,playing=true,latest,pour=false,applied;
  const view=createView(document.getElementById('liquid-view'),{
    camera:(...args)=>worker?.camera?.(...args),
    select,move,rotate:()=>$('grip').value==='tilt',toggle:()=>$('play').click(),
  });
  view.setSurface(createSurface(view.renderer,reason=>{
    $('display').value='particles';view.display('particles');
    $('note').textContent='수면 표시 실패 · '+reason;
  }));
  view.display('surface');
  function pose(){
    const c=targets[selected];
    for(const k of ['x','y','z'])$(k).value=Math.round(c[k]*1000);
    for(const k of ['rx','ry']){
      $(k).value=Math.round((c[k]||0)*180/Math.PI);$(k+'-out').textContent=$(k).value+'°';
    }
    $('angle').value=Math.round(c.a*180/Math.PI);
    $('angle-out').textContent=$('angle').value+'°';
  }
  function select(i){
    selected=i;
    $('cup').value=i;
    if(latest&&!latest.multi)$('empty').disabled=latest.active==null&&types[i]==='hourglass';
    $('type').value=types[i];
    view.select(i);
    pose();
  }
  const send=(type,data={},transfer=[])=>worker?.postMessage({type,jobId,seq:++seq,...data},transfer);
  let comparing=false,qualityNote='';
  const run=()=>send('run',{visible,playing:playing&&!comparing,speed:+$('speed').value});
  function move(i,c){
    targets[i]=target(c);
    pose();
    send('control',{id:i,pose:targets[i]});lastMove=seq;
  }
  function inlet(){
    return {nozzle:+$('nozzle').value/1000,height:+$('height').value/1000,rate:+$('rate').value,pour};
  }
  function button(){
    $('pour').setAttribute('aria-pressed',String(pour));
    $('pour').textContent=pour?'급수 중지':'물 붓기';
    $('play').textContent=playing?'일시정지':'재생';
  }
  let fps=0,frames=0,lastFrame=performance.now(),renderTime=0;
  function report(s){
    meters(s);
    $('status').textContent=s.backend+' · '+s.model.toUpperCase()+' · '+s.d*1000+' mm · '+s.n.toLocaleString()+'입자';
    $('perf').textContent=(playing?'':'정지 · ')+s.time.toFixed(3)+' s · '+s.step+'스텝 · '+s.ms.toFixed(1)+' ms/묶음 · 실제 '+s.ratio.toFixed(s.ratio<.01?4:2)+'×';
    $('reason').textContent=s.reason+' · 물리 Δt '+(s.dt*1000).toFixed(3)+' ms · 화면 갱신 '+fps+
      ' FPS · 그리기 제출 '+renderTime.toFixed(1)+' ms';
    const legend={grid:'z=0 단면 · 셀별 0~10개',speed:'파랑 → 빨강 · 0~2 m/s',density:'파랑 → 초록 → 빨강 · −10~0~+10%'};
    $('legend').textContent=legend[$('display').value]||'';
    $('note').textContent=[
      qualityNote,s.block,s.obstacle?'용기가 겹쳐 이동을 제한했습니다.':'',
      types[0]!=='funnel'&&s.shortfall>s.unit?'초기량 중 '+s.shortfall.toFixed(2)+' mL 초과':'',
      s.active!=null?'자동 이동 중 · '+s.time.toFixed(2)+' s':''].filter(Boolean).join(' · ');
    if(!s.multi&&s.lastSeq>=lastInlet)pour=s.pour;
    if((s.active!=null||latest?.active!=null)&&s.lastSeq>=lastMove){targets=structuredClone(s.cups);pose();}
    $('transfer').disabled=$('back').disabled=!!s.multi||s.active!=null||types.includes('hourglass');
    $('pour').disabled=!!s.multi||s.active!=null;
    $('empty').disabled=!!s.multi||(s.active==null&&types[selected]==='hourglass');
    $('empty').textContent=s.active!=null?'동작 중지':'비우기';
    button();
    const {buffer,...stats}=s;
    publish({channel:'liquid',kind:'sample',jobId,...stats,playing});
  }
  let lastInlet=0,lastMove=0;
  function start(reset=false,measure=false){
    const prev=applied;
    if(!reset){
      if([...panel.querySelectorAll('input')].some(el=>el.type!=='search'&&!el.closest('[hidden]')&&(!el.reportValidity()||!el.value)))return;
      applied={scenario:$('scenario').value,fill:+$('fill').value,mm:+$('spacing').value,neck:$('neck').value,tension:+$('tension').value,ratio:+$('ratio').value,sigma:+$('sigma').value,theta:+$('theta').value,limit:+$('limit').value,fluid:$('fluid').value,model:$('model').value,device:$('device').value};
    }
    const pair=homes(types),plan=spacingPlan(pair,applied.mm);
    if(!isTank(applied.model)&&!plan.ok){
      applied=prev;
      $('constraint').textContent=plan.reason;
      return false;
    }
    $('constraint').textContent='';
    cancelComparison();
    targets=pair;select(selected);
    worker?.terminate();worker=null;latest=null;
    jobId++;pour=false;button();
    $('note').textContent=$('detail').textContent='';
    $('meters').replaceChildren();
    $('empty').textContent='비우기';
    $('status').textContent='계산 장치 준비 중';$('perf').textContent='';
    const port=model(types[0])?.ports.find(p=>p.to==='outside');
    if(reset&&selected===0){
      $('nozzle').value=Math.round(targets[0].x*1000+(port?.center[0]??0));
      $('height').value=Math.max(170,Math.ceil(1000*targets[0].y+(port?.center[1]??0)+35));
    }
    const spec={...applied,cups:targets,...inlet(),full:measure};
    const tank=isTank(spec.model);
    const special=!tank&&targets.some(c=>c.shape);
    qualityNote=special?plan.reason:'';
    if(special){
      spec.mm=plan.mm;
      if(types.includes('hourglass'))qualityNote+=' · 모래시계는 밀폐형입니다. 기울기 180° 또는 공기 포켓 실험을 사용하세요.';
      if(types[0]==='funnel')qualityNote+=' · 깔때기는 비어 있는 상태에서 물 붓기로 시작하세요.';
      if(types.includes('pythagoras'))qualityNote+=' · 단상 계산에서 사이펀 지속성은 미확정입니다.';
    }
    $('gallery').disabled=tank;
    $('compare').disabled=tank;
    for(const id of ['cup','type','pour','transfer','empty','back','drain','move','home','angle','rx','ry','rate','nozzle','height']){
      $(id).disabled=tank;
    }
    if(tank)spec.mm=5;
    if(spec.model==='pockets')spec.mm=pocketSpacing(spec.scenario);
    if(spec.model==='neck'){
      spec.mm=parseFloat(spec.neck);spec.wide=spec.neck.endsWith('w');
    }
    const bucket=[2,spec.model,Math.ceil(spec.fill/50),spec.mm,Math.ceil(innerWidth*innerHeight*devicePixelRatio**2/1e6)];
    if(special)bucket.push('resident-v2',...types,spec.fluid,spec.fill);
    const cacheKey=bucket.join('/');
    if(!measure&&(special?spec.device==='auto':spec.device!=='resident'))spec.record=cached(cacheKey);
    view.updates(spec);
    const resident=spec.model==='pbf'&&(spec.device==='resident'||special&&['auto','webgpu'].includes(spec.device));
    worker=resident?startResident(document.getElementById('liquid-view')):new Worker(new URL('./liquid.worker.js',import.meta.url),{type:'module'});
    const current=worker;
    worker.onerror=e=>{if(current!==worker)return;$('status').textContent='계산 오류 · '+e.message;};
    worker.onmessage=({data:s})=>{
      if(s.jobId!==jobId)return;
      if(s.type==='ready'&&s.record&&(!resident||special))remember(cacheKey,s.record);
      if(s.type==='error'){
        publish({channel:'liquid',kind:'error',jobId,error:s.reason,step:s.step});
        $('status').textContent='정지 · '+s.reason;playing=false;button();return;
      }
      if(s.type!=='sample'||s.step<latest?.step)return;
      const now=performance.now();
      view.updates(s);
      renderTime=performance.now()-now;
      frames++;
      if(now-lastFrame>=500){
        fps=Math.round(frames*1000/(now-lastFrame));frames=0;lastFrame=now;
      }
      report(s);
      if(latest?.buffer)send('recycle',{buffer:latest.buffer},[latest.buffer]);
      latest=s;
    };
    send('init',{spec});view.render();run();
  }
  $('cup').onchange=()=>select(+$('cup').value);
  const cancelComparison=comparison(()=>({...applied,cups:homes(types)}),value=>{comparing=value;run();});
  function change(type){
    if(types[selected]===type)return;
    const previous=types[selected];
    types[selected]=type;
    if(start(true)===false){
      types[selected]=previous;select(selected);
    }
  }
  const closeGallery=gallery(change);
  $('type').onchange=()=>change($('type').value);
  $('move').onclick=()=>{
    if(['x','y','z'].some(k=>!$(k).value||!$(k).reportValidity()))return;
    move(selected,{...targets[selected],x:+$('x').value/1000,y:+$('y').value/1000,z:+$('z').value/1000});
  };
  for(const k of ['rx','ry'])$(k).oninput=()=>move(selected,{...targets[selected],[k]:+$(k).value*Math.PI/180});
  $('angle').oninput=()=>move(selected,{...targets[selected],a:+$('angle').value*Math.PI/180});
  $('home').onclick=()=>move(selected,homes(types)[selected]);
  $('camera').onclick=view.reset;
  $('grip').onchange=view.render;
  function updateGlass(){
    const mode=$('shell').value,range=$('transparency'),outline=$('outline');
    const value=range.valueAsNumber;
    $('glass-settings').hidden=mode!=='glass';
    $('transparency-out').textContent=value+'%';
    range.setAttribute('aria-valuetext',value+'%');
    view.shell(mode,value,outline.checked);
  }
  $('shell').onchange=$('transparency').oninput=$('outline').onchange=updateGlass;
  updateGlass();
  $('display').onchange=()=>{
    view.display($('display').value);
    if(latest)report(latest);
  };
  $('speed').onchange=run;
  $('play').onclick=()=>{playing=!playing;button();run();};
  $('empty').onclick=()=>send('control',{action:latest?.active!=null?'stop':'empty',id:selected});
  $('transfer').onclick=()=>send('control',{action:'transfer',id:0});
  $('back').onclick=()=>send('control',{action:'transfer',id:1});
  $('drain').onclick=()=>send('control',{drain:true});
  function supply(){
    if(!$('height').value||!$('height').reportValidity())return;
    $('rate-out').textContent=$('rate').value+' mL/s';
    send('control',{inlet:inlet()});lastInlet=seq;button();
  }
  $('pour').onclick=()=>{
    if(pour){
      pour=false;send('control',{inlet:{pour:false}});lastInlet=seq;button();
    }else if($('height').value&&$('height').reportValidity()){pour=true;supply();}
  };
  $('rate').oninput=$('nozzle').oninput=$('height').onchange=supply;
  $('apply').onclick=()=>start();
  $('reset').onclick=()=>start(true);
  $('remeasure').onclick=()=>start(false,true);
  function configure(){
    const model=$('model').value,tank=isTank(model);
    for(const id of ['theta','sigma','limit'])$(id).closest('label').hidden=model!=='dfsph';
    $('tension').closest('label').hidden=!tank;
    $('neck').closest('label').hidden=model!=='neck';
    $('scenario').closest('label').hidden=model!=='pockets';
    $('ratio').closest('label').hidden=!['bubble','neck','pockets'].includes(model);
    for(const id of ['fluid','fill','spacing'])$(id).closest('label').hidden=tank;
    $('device').closest('label').hidden=model!=='pbf';
    $('remeasure').hidden=model!=='pbf';
  }
  $('model').onchange=configure;configure();
  start();
  return {sync(on=true){visible=on&&!document.hidden&&!panel.hidden;view.show(visible);run();},
    dispose(){cancelComparison();closeGallery();worker.terminate();view.dispose();}};
}
