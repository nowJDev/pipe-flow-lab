// 액체 탭의 용기 선택, 실험 설정, 렌더 표본과 해설을 연결한다.
import './liquid.css';
import {resolveMode,remainingMl,supplyBudget,particleBuffers,useResident,multirateEnabled} from './backend.js';
import {stamp} from './gpu/profile.js';
import {freezeControls,nextLevel,observeFrames} from '../../display-quality.js';
import {displayEvidence} from '../../guide/evidence.js';
import { $, setup, homes, target, inletFor } from './controls.js';
import {isTank,pocketCases,pocketSpacing} from './phases.js';
import {allNames} from './vessels.js';
import {gallery,comparison,spacingPlan} from './gallery.js';
import {selectPair,mixedAllowed,validSample,reusableProbe} from './cup-settings.js';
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
import {buildRevision} from '../../guide/record.js';
import {assess,confidencePanel} from '../../guide/confidence.js';
export function createLiquid(panel,publish){
  const evidence=confidencePanel('liquid');
  const sessionTrials=new Map();
  let cells,experimentKey,experimentInputs,deviceTrial;
  setup();
  $('device').add(new Option('CPU · WASM 병렬 비교','wasm'));
  for(const [key,label] of Object.entries(pocketCases))$('scenario').add(new Option(label,key));
  for(const size of [32,64,96])$('display').add(new Option('정지 메시 · '+size+'³','mesh'+size));
  const types=['glass','beaker'];
  let offer,selectionRevision=0,preference,temporary=0;
  const choice=document.createElement('div');
  choice.id='l-choice';
  choice.hidden=true;
  choice.className='l-row';
  choice.innerHTML='<span id="l-choice-description" role="status"></span><button id="l-use-auto" class="l-key">자동 간격으로 적용</button><button id="l-keep">취소</button>';
  $('type').parentElement.append(choice);
  let selected=0,targets=homes(types);
  let worker,pending,seq=0,jobId=0,visible=false,playing=true,latest,pour=false,applied;
  const view=createView(document.getElementById('liquid-view'),{
    resize:resetHistory,
    frame:(requestedAt,presentedAt)=>{
      monitor.frame({cause:'camera',requestedAt,presentedAt,active:visible,locked:comparing||profiling});
    },
    camera:(...args)=>{
      worker?.camera?.(...args);
      pending?.camera?.(...args);
    },
    select:i=>{if(!pending&&!offer)select(i);},move,rotate:()=>$('grip').value==='tilt',toggle:()=>{if(!pending&&!offer)$('play').click();},
  });
  view.setSurface(createSurface(view.renderer,reason=>{
    $('display').value='particles';view.display('particles');
    $('note').textContent='수면 표시 실패 · '+reason;
  }));
  view.display('surface');
  let meshTask,meshNote='';
  function refreshMesh(){
    meshTask?.terminate();meshTask=null;meshNote='';
    const key=$('display').value,size=key.startsWith('mesh')?+key.slice(4):0;
    view.mesh();
    view.display(size?'surface':key,playing?0:size);
    if($('display').value!==key)return;
    if(!size||!latest)return;
    const s=latest;
    if(playing){meshNote='일시정지하면 메시를 복원합니다.';return;}
    if(s.multi){meshNote='두 상 진단은 기존 표시를 유지합니다.';return;}
    if(s.mixedStats){meshNote='혼합 간격 시험 · 수면 표시 유지';return;}
    if(s.resident){meshNote='상주 장치 · '+size+'³ 메시 요청';return;}
    const w=meshTask=new Worker(new URL('./mesh.worker.js',import.meta.url),{type:'module'});
    meshNote='표면 복원 중';
    w.onmessage=({data})=>{
      if(meshTask!==w||latest!==s||data.step!==s.step)return;
      meshNote=size+'³ 요청 · '+(data.reason||size+'³ 적용 · '+data.triangles.toLocaleString()+'개 삼각형');
      view.mesh(data);report(s);w.terminate();meshTask=null;
    };
    w.onerror=()=>{
      if(meshTask!==w)return;
      meshNote='메시 복원 실패 · 수면 유지';report(s);w.terminate();meshTask=null;
    };
    w.postMessage({sample:s,cup:s.cups[selected],resolution:size});
  }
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
    if(latest&&$('display').value.startsWith('mesh'))refreshMesh();
    pose();
  }
  const send=(type,data={},transfer=[])=>worker?.postMessage({type,jobId,seq:++seq,sentAtMs:stamp(),...data},transfer);
  let comparing=false,qualityNote='';
  const run=()=>send('run',{visible,playing:playing&&!comparing&&!pending&&!offer,speed:+$('speed').value});
  const manual=[0,0];
  function move(i,c){
    if(!worker||pending||offer)return;
    targets[i]=target(c);
    pose();
    send('control',{id:i,pose:targets[i]});manual[i]=lastMove=seq;
  }
  function inlet(){
    return {nozzleZ:+$('depth').value/1000,nozzle:+$('nozzle').value/1000,height:+$('height').value/1000,rate:+$('rate').value,pour};
  }
  function button(){
    $('pour').setAttribute('aria-pressed',String(pour||queuedCup!=null));
    $('pour').textContent=queuedCup!=null?'급수 대기 취소':pour?'급수 중지':'물 붓기';
    $('play').textContent=playing?'일시정지':'재생';
  }
  const profiling=new URLSearchParams(location.search).get('profile')==='1';
  let level=1,windows=[],sampleP95,frameP95,decision='관측 중';
  const monitor=observeFrames(p95=>{
    frameP95=p95;
    const pace=latest?.clock?.pace??latest?.ratio??null;
    windows.push({p95,pace,displayBound:true});
    windows=windows.slice(-5);
    adjust();
  },{onGap:()=>{windows=[];frameP95=null;},onSamples:p95=>{sampleP95=p95;}});
  function adjust(){
    const automatic=$('quality').value==='auto';
    const result=nextLevel(windows,level,{locked:comparing||profiling});
    const next=automatic?result.level:Number($('quality').value);
    decision=automatic?result.reason:'수동 고정';
    if(next!==level){level=next;resetHistory();view.quality(level);}
  }
  function resetHistory(){
    monitor.reset();
    sampleP95=null;
  }
  $('quality').onchange=()=>{resetHistory();adjust();if(latest)report(latest);};
  function track(s,now){
    if(latest?.backend!==s.backend||latest?.epoch!==s.epoch)resetHistory();
    if(!playing)return;
    monitor.frame({cause:'sample',requestedAt:now,presentedAt:performance.now(),sampleId:s.step,
      active:visible,locked:comparing||profiling});
  }
  let firstPour,firstVisible,queuedCup=null;
  let fps=0,frames=0,lastFrame=performance.now(),renderTime=0;
  function report(s){
    if(pending)return;
    meters(s);
    evidence(assess({...s,channel:'liquid',jobId,playing,frameP95,cells,conditionKey:experimentKey,limitNote:qualityNote,requested:experimentInputs,deviceTrial,
      conditions:{...experimentInputs,mm:s.d*1000,capacity:s.capacity,device:s.backend,
        rate:s.rate??experimentInputs.rate,nozzleZ:s.nozzleZ??0,nozzle:s.nozzle??experimentInputs.nozzle,height:s.height??experimentInputs.height,
        cups:s.cups?.map(({type,x,y,z,a,rx,ry})=>({type,x,y,z,a,rx:rx??0,ry:ry??0}))}}));
    const mode=applied.mode;
    const timed=mode!=='legacy';
    const occupied=s.mixedStats?s.initial+s.created-s.drained:s.n;
    $('supply').hidden=!timed;
    if(timed){
      const plan=resolveMode(mode);
      const pace=s.clock.pace;
      $('supply').textContent=plan.label+' · 미검증 · 한도 '+plan.capacity.toLocaleString()+'개 · 추가 가능 '+
        remainingMl(plan,s.n).toFixed(2)+' mL · 요청 '+s.supply.requestedMl.toFixed(2)+' mL · 생성 '+
        s.supply.createdMl.toFixed(2)+' mL · 실제 '+s.clock.activeS.toFixed(2)+' s · 모의 '+s.clock.acceptedS.toFixed(2)+
        ' s'+(pace!=null?' · 진행률 '+(pace*100).toFixed(1)+'%':'')+
        (s.interval?' · 영역별 실험 '+(s.interval==='split'?'2∶1':'전역 간격'):'');
    }
    if(!timed&&!s.multi){
      $('supply').hidden=false;
      $('supply').textContent='기존 설정 · 한도 '+s.capacity.toLocaleString()+'개 · 추가 가능 '+
        remainingMl({capacity:s.capacity,mm:s.d*1000},occupied).toFixed(2)+' mL';
    }
    $('dose').disabled=!!(s.multi||s.pour||s.active!=null);
    if(s.supply&&!s.multi){
      const {dose,requestedMl,createdMl,remainderMl,unsentMl,heldMl}=s.supply;
      if(!timed)$('supply').textContent+=' · 요청 '+requestedMl.toFixed(3)+' mL · 생성 '+createdMl.toFixed(3)+' mL';
      if(dose)$('supply').textContent+=' · 정량 '+(dose.pl/1e9)+' mL · '+(dose.cancelled?'취소 ':'남음 ')+(dose.left/1e9).toFixed(3)+' mL';
      if(dose||heldMl||unsentMl)$('supply').textContent+=' · 이월 '+(remainderMl+heldMl).toFixed(4)+' mL · 미공급 '+unsentMl.toFixed(3)+' mL';
    }
    if(!s.multi&&!pour&&!s.created){
      const budget=supplyBudget({capacity:s.capacity,mm:s.d*1000},occupied,6*Number($('rate').value));
      if(!budget.fits)$('supply').textContent+=' · 6초 급수 시 한도 부족 ('+budget.required+'개 필요) · 초기량 또는 유량을 줄여 주세요.';
    }
    if(firstPour&&s.created>firstPour.count&&!firstVisible)firstVisible=performance.now()-firstPour.at;
    const spacing=s.mixedStats?'5 / 2.5':s.d*1000;
    $('status').textContent=s.backend+' · '+s.model.toUpperCase()+' · '+spacing+' mm · '+s.n.toLocaleString()+'입자';
    if(s.film)$('supply').textContent+=' · 받침대 격자 표시 '+s.film.ml.toFixed(3)+' mL';
    if(s.mixedStats)$('supply').textContent+=' · 혼합 시험 · 분할 '+s.mixedStats.splits+'회 · 병합 '+s.mixedStats.merges+'회';
    $('perf').textContent=(playing?'':'정지 · ')+s.time.toFixed(3)+' s · '+s.step+'스텝 · '+s.ms.toFixed(1)+' ms/묶음 · 실제 '+s.ratio.toFixed(s.ratio<.01?4:2)+'×';
    const moveCost=deviceTrial?.move;
    const probeNote=moveCost?.valid?' · 이동 CPU '+Math.round(moveCost.cpu)+' / GPU '+Math.round(moveCost.cost)+' ms/모의 초':'';
    $('reason').textContent=s.reason+probeNote+' · 물리 Δt '+(s.dt*1000).toFixed(3)+' ms · 화면 갱신 '+fps+
      ' FPS · 그리기 제출 '+renderTime.toFixed(1)+' ms'+
      (sampleP95?' · 계산 갱신 P95 '+sampleP95.toFixed(1)+' ms':'')+
      (s.clock?.pace!=null?' · 목표 대비 '+(s.clock.pace*100).toFixed(1)+'% · 지연 '+(s.clock.skippedS+s.clock.pendingS).toFixed(2)+' s':'')+
      ' · 수면 '+displayEvidence(level,$('quality').value==='auto',decision,frameP95)+
      (firstVisible?' · 첫 물 표시 '+Math.round(firstVisible)+' ms':'');
    if(s.profile){
      const {cpu,wait,encode,inspect,dropped,timestamp}=s.profile;
      const ms=(title,stat)=>stat?' · '+title+' '+stat.median.toFixed(2)+' ms':'';
      $('reason').textContent+=' · 진단 중앙값'+ms('CPU',cpu)+ms('기록',encode)+ms('제출~매핑',wait)+ms('검사',inspect)+
        (timestamp?' · GPU 타임스탬프 사용':' · 호스트 계측')+(dropped?' · 누락 '+dropped+'회':'');
    }
    if(s.bridgeSteps)$('reason').textContent+=' · 이동 CPU 복구 '+s.bridgeSteps+'회';
    const legend={grid:'z=0 단면 · 셀별 0~10개',speed:'파랑 → 빨강 · 0~2 m/s',density:'파랑 → 초록 → 빨강 · −10~0~+10%'};
    $('legend').textContent=legend[$('display').value]||'';
    $('note').textContent=[
      meshNote,qualityNote,queuedCup!=null?(queuedCup?'B':'A')+' 용기 이동이 끝나면 급수합니다.':'',
      s.block,s.obstacle?'용기가 겹쳐 이동을 제한했습니다.':'',
      types[0]!=='funnel'&&s.shortfall>s.unit?'초기량 중 '+s.shortfall.toFixed(2)+' mL 초과':'',
      s.active!=null?'자동 이동 중 · '+s.time.toFixed(2)+' s':'',s.reviewNote].filter(Boolean).join(' · ');
    if(!s.multi&&s.lastSeq>=lastInlet)pour=s.pour;
    // 충돌로 목표가 바뀐 경우에도 마지막 수동 명령이 정지한 뒤 해당 컵만 한 번 동기화한다.
    for(let i=0;i<manual.length;i++)if(manual[i]&&s.lastSeq>=manual[i]&&!s.moving[i]){
      manual[i]=0;
      targets[i]=structuredClone(s.cups[i]);
      if(i===selected)pose();
    }
    if((s.active!=null||latest?.active!=null)&&s.lastSeq>=lastMove){targets=structuredClone(s.cups);pose();}
    $('play').disabled=false;
    if(lastAction>s.lastSeq){
      $('transfer').disabled=$('back').disabled=$('pour').disabled=true;
      $('empty').textContent='동작 중지';
      button();
      return;
    }
    $('transfer').disabled=$('back').disabled=!!s.multi||s.active!=null||types.includes('hourglass');
    $('pour').disabled=!!s.multi||s.active!=null;
    $('empty').disabled=!!s.multi||(s.active==null&&types[selected]==='hourglass');
    $('empty').textContent=s.active!=null?'동작 중지':'비우기';
    button();
    const {buffer,...stats}=s;
    publish({channel:'liquid',kind:'sample',jobId,...stats,playing});
  }
  let lastInlet=0,lastMove=0,lastAction=0;
  function positionInlet({nozzle,nozzleZ=0,height}){
    $('nozzle').value=Math.round(nozzle*1000);
    $('depth').value=Math.round(nozzleZ*1000);
    $('height').value=Math.round(height*1000);
  }
  function openWorker(resident,mixed){
    if(mixed)return new Worker(new URL('./mixed.worker.js',import.meta.url),{type:'module'});
    return resident?startResident(document.getElementById('liquid-view')):new Worker(new URL('./liquid.worker.js',import.meta.url),{type:'module'});
  }
  function lockSelection(locked){
    $('tools').inert=locked;
    $('cup').disabled=locked||isTank(applied?.model);
  }
  function cancelSelection(){
    selectionRevision++;
    offer=null;choice.hidden=true;
    pending?.terminate();pending=null;
    lockSelection(false);
    $('type').value=types[selected];
    $('constraint').textContent='';
    if(latest)report(latest);
    run();
  }
  function start(reset=false,measure=false,selection){
    if(pending||offer)cancelSelection();
    const prev=applied;
    if(reset)applied=preference;
    if(!reset){
      if([...panel.querySelectorAll('input')].some(el=>el.type!=='search'&&!el.closest('[hidden]')&&(!el.reportValidity()||!el.value)))return;
      const mode=$('model').value==='pbf'?$('mode').value:'legacy';
      applied={mode,scenario:$('scenario').value,fill:+$('fill').value,mm:+$('spacing').value,neck:$('neck').value,tension:+$('tension').value,ratio:+$('ratio').value,sigma:+$('sigma').value,theta:+$('theta').value,limit:+$('limit').value,fluid:$('fluid').value,model:$('model').value,device:$('device').value};
    }
    if(applied.mode!=='legacy'){
      const {mm,d,capacity}=resolveMode(applied.mode);
      applied={...applied,mm,d,capacity};
    }
    const nextTypes=selection?.types??types,pair=homes(nextTypes);
    const desired=applied;
    const repeat=desired.mode===preference?.mode&&desired.mm===preference?.mm&&desired.model===preference?.model;
    const decision=isTank(desired.model)?{applied:desired,plan:null,temporary:0}:
      selectPair(desired,pair,repeat?temporary:0,selection?.auto);
    const planned=decision.plan;
    applied=decision.applied;
    const timed=applied.mode!=='legacy';
    function confirmSettings(){
      preference=desired;
      temporary=decision.temporary;
    }
    const plan=spacingPlan(pair,planned?.effective?.mm??applied.mm);
    if(planned?.kind==='reject'){
      applied=prev;
      cancelSelection();
      $('constraint').textContent=planned.reason;
      return false;
    }
    if(planned?.kind==='offer'){
      const revision=selectionRevision;
      const name=allNames[nextTypes[planned.limitingCup==='B'?1:0]];
      const label=allNames[nextTypes[selected]];
      applied=prev;
      $('type').value=types[selected];
      if(!selection){
        $('constraint').textContent='기존 설정 모드에서 입자 간격 자동을 선택하세요. '+planned.reason;
        return false;
      }
      offer={...selection,revision};
      lockSelection(true);run();
      const factor=(planned.requested.mm/planned.effective.mm)**3;
      const cost=factor>1?' 같은 물의 입자 수가 약 '+Number(factor.toFixed(1))+'배가 되어 느려질 수 있습니다.':'';
      const reason=label+' 선택 · '+name+' 기준 '+planned.effective.mm+' mm가 필요합니다.'+cost+
        ' 적용하면 초기화되며, 호환되는 조합에서 원래 설정으로 돌아갑니다.';
      $('constraint').textContent=reason;
      $('choice-description').textContent=reason+' '+planned.reason+' · 추가 가능 '+planned.remainingMl.toFixed(2)+' mL';
      choice.hidden=false;
      $('use-auto').onclick=()=>{
        if(offer?.revision!==revision)return;
        const next=offer;
        offer=null;choice.hidden=true;
        start(true,false,{...next,auto:true});
      };
      return false;
    }
    $('constraint').textContent='';
    cancelComparison();

    const port=model(nextTypes[0])?.ports.find(p=>p.to==='outside');
    const query=new URLSearchParams(location.search);
    const profile=query.get('profile')==='1';
    const multirate=multirateEnabled(applied,query.get('multirate'));
    const spec={...applied,cups:pair,...inlet(),pour:false,full:measure,profile,multirate,
      midpoint:query.get('midpoint')==='1',filmScale:Number(query.get('tray')),settleCap:query.get('settle')!=='0',predictSteps:query.get('predict')==='1'};
    const special=!isTank(spec.model)&&pair.some(c=>c.shape);
    // 기본 용기의 5 mm 자동 선택만 기존 장치 측정으로 더 세밀하게 할 수 있다.
    if(planned&&(special||spec.mm||plan.mm!==5))spec.mm=plan.mm;
    if(reset&&$('align').checked&&(selected===0||selection&&pair[0].x!==homes(types)[0].x)){
      spec.nozzleZ=pair[0].z+(port?.center[2]??0)/1000;
      spec.nozzle=Math.round(pair[0].x*1000+(port?.center[0]??0))/1000;
      spec.height=Math.max(170,Math.ceil(1000*pair[0].y+(port?.center[1]??0)+35))/1000;
    }
    const mixed=mixedAllowed(spec,desired.mode,query.get('mixed'));
    const resident=!mixed&&useResident(spec,special);
    if(mixed)spec.capacity=planned.capacity;
    const bucket=[buildRevision,spec.device,spec.mode,5,$('quality').value,...nextTypes,spec.height,spec.rate,spec.nozzle,spec.nozzleZ,spec.fluid,spec.fill,spec.model,Math.ceil(spec.fill/50),spec.mm,Math.ceil(innerWidth*innerHeight*devicePixelRatio**2/1e6)];
    if(special)bucket.push('resident-load-v4',...nextTypes,spec.fluid,spec.fill);
    const cacheKey=bucket.join('/');
    const canCache=!mixed&&!!buildRevision&&!buildRevision.endsWith('-dirty')&&planned!=null&&spec.mode==='legacy'&&!spec.profile;
    if(canCache&&!spec.full&&spec.model==='pbf'&&!['cpu','wasm'].includes(spec.device)&&(special?spec.device==='auto':spec.device!=='resident'))spec.record=special?sessionTrials.get(cacheKey):cached(cacheKey);
    if(special&&spec.full)sessionTrials.delete(cacheKey);

    // 새 모드의 메모리 할당이 성공할 때까지 이전 작업과 화면을 유지한다.
    if((!reset&&(timed||decision.temporary)||selection)&&jobId){
      const revision=selectionRevision;
      const requested=applied;
      applied=prev;
      let candidate,trial;
      try{candidate=pending=openWorker(resident,mixed);}
      catch(error){cancelSelection();$('constraint').textContent=error.message;return false;}
      lockSelection(true);run();
      if(worker)$('status').textContent='새 계산 장치 준비 중';
      $('perf').textContent='';
      $('pour').disabled=true;
      const fail=reason=>{
        if(pending!==candidate)return;
        cancelSelection();
        $('constraint').textContent='기존 실험 유지 · '+reason;
      };
      candidate.onerror=e=>fail(e.message);
      candidate.onmessage=({data})=>{
        if(candidate!==pending||revision!==selectionRevision||data.jobId!==jobId+1)return;
        if(data.type==='error')return fail(data.reason);
        if(data.type==='ready'){
          trial=data.record;
          return;
        }
        if(data.type!=='sample')return;
        const expected=nextTypes[0]==='funnel'?0:Math.round(spec.fill/data.unit);
        if(data.initial!==expected||data.cups?.length!==2||!data.cups.every((c,i)=>c.type===nextTypes[i]))
          return fail('초기 입자 수 또는 용기 불일치');
        if(!validSample(data,mixed))
          return fail('액체 표본 크기 오류');
        pending=null;
        applied=requested;
        confirmSettings();
        if(selection)types[selected]=nextTypes[selected];
        lockSelection(false);
        activate(spec,plan,special,resident,mixed,cacheKey,canCache,candidate,trial);
        candidate.onmessage({data});
      };
      if(resident&&(spec.device==='auto'||spec.full))view.render();
      try{candidate.postMessage({type:'init',jobId:jobId+1,seq:++seq,sentAtMs:stamp(),spec});}
      catch(error){fail(error.message);}
      return;
    }
    confirmSettings();
    activate(spec,plan,special,resident,mixed,cacheKey,canCache);
  }
  function activate(spec,plan,special,resident,mixed,cacheKey,canCache,candidate,trial){
    deviceTrial=trial;
    const tank=isTank(spec.model);
    worker?.terminate();worker=null;latest=null;resetHistory();
    frames=fps=0;lastFrame=performance.now();
    positionInlet(spec);
    lastAction=lastInlet=lastMove=0;
    manual.fill(0);
    targets=spec.cups;select(selected);
    refreshMesh();jobId++;firstPour=firstVisible=null;queuedCup=null;pour=false;button();
    $('note').textContent=$('detail').textContent='';
    $('meters').replaceChildren();
    $('supply').hidden=true;
    $('empty').textContent='비우기';
    $('status').textContent='계산 장치 준비 중';$('perf').textContent='';
    cells=special?plan.cells:null;
    experimentKey=[spec.model,spec.mode,...types,spec.fill,spec.mm].join('/');
    const {model:solver,mode,fill,mm,device,fluid,rate,nozzle,height}=spec;
    experimentInputs={solver,mode,fill,mm,device,fluid,rate,nozzle,height,types:[...types],unit:'mL'};
    qualityNote=[temporary?'임시 '+temporary+' mm · 호환 조합에서 설정 복원':'',special?plan.reason:''].filter(Boolean).join(' · ');
    if(special){
      spec.mm=plan.mm;
      if(types.includes('hourglass'))qualityNote+=' · 모래시계는 밀폐형입니다. 기울기 180° 또는 공기 포켓 실험을 사용하세요.';
      if(types[0]==='funnel')qualityNote+=' · 깔때기는 비어 있는 상태에서 물 붓기로 시작하세요.';
      if(types.includes('pythagoras'))qualityNote+=' · 단상 계산에서 사이펀 지속성은 미확정입니다.';
    }
    $('gallery').disabled=tank;
    $('compare').disabled=tank;
    for(const id of ['cup','type','pour','transfer','empty','back','drain','move','home','angle','rx','ry','dose','rate','nozzle','depth','align','height']){
      $(id).disabled=tank;
    }
    $('transfer').disabled=$('back').disabled=$('pour').disabled=$('empty').disabled=true;
    if(tank)spec.mm=5;
    if(spec.model==='pockets')spec.mm=pocketSpacing(spec.scenario);
    if(spec.model==='neck'){
      spec.mm=parseFloat(spec.neck);spec.wide=spec.neck.endsWith('w');
    }
    evidence(assess({channel:'liquid',jobId,initializing:true}));
    view.updates(spec);
    let current=null;
    function stopWithError(reason,step){
      if(current!==worker)return;
      worker?.terminate();worker=null;latest=null;
      meshTask?.terminate();meshTask=null;
      sessionTrials.delete(cacheKey);
      evidence(assess({channel:'liquid',jobId,error:reason}));
      publish({channel:'liquid',kind:'error',jobId,error:reason,step});
      $('status').textContent='정지 · '+reason;
      $('note').textContent='초기화하거나 새 실험을 적용해 다시 시작하세요.';
      $('empty').textContent='비우기';
      for(const id of ['play','pour','transfer','back','empty','drain','move','home','angle','rx','ry'])$(id).disabled=true;
      playing=false;queuedCup=null;pour=false;resetHistory();button();
    }
    try{current=worker=candidate||openWorker(resident,mixed);}
    catch(error){stopWithError(error.message);return;}
    worker.onerror=e=>stopWithError(e.message,latest?.step);
    worker.onmessage=({data:s})=>{
      if(worker!==current||s.jobId!==jobId||(s.epoch??0)<(latest?.epoch??0))return;
      if(s.type==='ready')deviceTrial=s.record;
      if(s.type==='mesh'&&s.selected===selected&&!playing&&latest?.step===s.step&&$('display').value==='mesh'+s.resolution){
        meshNote=s.reason;report(latest);return;
      }
      if(s.type==='error')return stopWithError(s.reason,s.step);
      if(s.type!=='sample'||s.step<latest?.step)return;
      if(!validSample(s,mixed)){
        stopWithError('액체 표본 크기 오류',s.step);return;
      }
      if(canCache&&!latest&&deviceTrial){
        if(special){
          if(reusableProbe(deviceTrial))sessionTrials.set(cacheKey,deviceTrial);
          else sessionTrials.delete(cacheKey);
        }else if(!resident)remember(cacheKey,deviceTrial);
      }
      if(canCache&&latest?.backend?.startsWith('WebGPU')&&s.backend==='CPU'){
        sessionTrials.clear();
        memory.delete(cacheKey);
        try{localStorage.setItem(key,JSON.stringify(Object.fromEntries(memory)));}catch{/* 메모리만 사용한다. */}
      }
      const now=performance.now();
      s.receivedAtMs=stamp();
      view.updates(s);
      renderTime=performance.now()-now;
      track(s,now);
      frames++;
      if(now-lastFrame>=500){
        fps=Math.round(frames*1000/(now-lastFrame));frames=0;lastFrame=now;
      }
      if(queuedCup!=null&&!pending&&!offer&&s.lastSeq>=lastMove){
        if(s.obstacle||s.active!=null)queuedCup=null;
        else if(!s.moving[queuedCup])beginPour(s,queuedCup);
      }
      report(s);
      if(latest?.buffer)send('recycle',{buffer:latest.buffer},[latest.buffer]);
      latest=s;
      if(!playing&&$('display').value.startsWith('mesh'))refreshMesh();
    };
    if(!candidate){
      try{send('init',{spec});}
      catch(error){stopWithError(error.message);return;}
    }
    view.render();run();
  }
  $('cup').onchange=()=>select(+$('cup').value);
  let restore;
  const cancelComparison=comparison(()=>({...applied,cups:homes(types)}),value=>{
    comparing=value;
    if(value)restore=freezeControls([$('quality'),$('display')]);
    else {restore?.();restore=null;}
    resetHistory();
    run();
  });
  function change(type){
    if(offer||pending)cancelSelection();
    $('type').value=type;
    if(types[selected]===type)return;
    selectionRevision++;
    const next=types.slice();
    next[selected]=type;
    start(true,false,{types:next});
  }
  $('keep').onclick=()=>{cancelSelection();$('type').focus();};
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
    resetHistory();refreshMesh();
    if(latest)report(latest);
  };
  $('speed').onchange=()=>{resetHistory();run();};
  $('play').onclick=()=>{playing=!playing;resetHistory();button();run();refreshMesh();if(latest)report(latest);};
  function action(id,kind){
    if(!latest||pending||offer)return;
    const stopping=kind==='stop';
    if(!stopping&&(latest.active!=null||lastAction>latest.lastSeq))return;
    queuedCup=null;
    const requested=$('review').checked&&kind==='transfer';
    const review=requested&&!latest.mixedStats&&latest.backend==='CPU'&&latest.model==='pbf'&&applied.device==='cpu';
    $('constraint').textContent=requested&&!review?'경로 재검사 범위 초과 · 기본 따르기를 사용합니다.':'';
    if(!stopping&&!playing)$('play').click();
    send('control',{action:kind,id,requireContent:true,review,baseStep:latest.step,epoch:latest.epoch});
    lastAction=lastMove=seq;
    $('transfer').disabled=$('back').disabled=$('pour').disabled=true;
    $('empty').textContent='동작 중지';
  }
  $('empty').onclick=()=>action(selected,latest?.active!=null||lastAction>latest?.lastSeq?'stop':'empty');
  $('transfer').onclick=()=>action(0,'transfer');
  $('back').onclick=()=>action(1,'transfer');
  $('drain').onclick=()=>send('control',{drain:true});
  function supply(start=false){
    if(!$('height').value||!$('height').reportValidity())return;
    $('rate-out').textContent=$('rate').value+' mL/s';
    const pl=start===true?Math.round(Number($('dose').value)*1e9):0;
    const dose=pl?{pl,id:seq+1,cup:selected}:null;
    send('control',{inlet:inlet(),dose,targetCup:start===true?selected:undefined});lastInlet=seq;button();
  }
  function beginPour(sample,id){
    queuedCup=null;
    if(id!=null)positionInlet(inletFor(sample.cups[id]));
    if(!$('height').value||!$('height').reportValidity())return;
    firstPour={count:sample.created,at:performance.now()};
    if(!$('dose').disabled&&(!$('dose').value||!$('dose').reportValidity()))return;
    firstVisible=null;pour=true;supply(true);
  }
  $('pour').onclick=()=>{
    if(queuedCup!=null){
      queuedCup=null;report(latest);
    }else if(pour){
      pour=false;send('control',{inlet:{pour:false}});lastInlet=seq;button();
    }else if(latest){
      const align=$('align').checked;
      if(!align&&(!$('height').value||!$('height').reportValidity()))return;
      if(!playing)$('play').click();
      // 목표 위치를 보낸 직후에는 이전 자세의 표본이 도착할 수 있다.
      if(align&&(latest.lastSeq<lastMove||latest.moving[selected])){
        queuedCup=selected;report(latest);
      }else beginPour(latest,align?selected:null);
    }
  };
  $('align').onchange=()=>{if(queuedCup!=null){queuedCup=null;report(latest);}};
  $('rate').oninput=supply;
  $('nozzle').oninput=$('depth').oninput=$('height').onchange=()=>{
    $('align').checked=false;queuedCup=null;supply();
  };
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
    const timed=model==='pbf'&&$('mode').value!=='legacy';
    $('mode').closest('label').hidden=model!=='pbf';
    $('spacing').closest('label').hidden=tank||timed;
    $('mode-info').hidden=!timed;
    if(timed){
      const plan=resolveMode($('mode').value);
      const amount=Number($('fill').value);
      const budget=supplyBudget(plan,Math.round(Math.max(0,amount)*1000/plan.mm**3),6*Number($('rate').value));
      $('mode-info').textContent='한도 '+plan.capacity.toLocaleString()+'개 · 예상 추가 가능 '+budget.remainingMl.toFixed(2)+' mL · 6초 급수 시 '+budget.required+'개 필요'+(budget.fits?'':' · 한도 부족')+
        ' · 상주 입자 버퍼 예상 '+(particleBuffers(plan.capacity).total/1048576).toFixed(1)+' MiB (화면·메시 별도)';
    }
    $('device').querySelector('[value=webgpu]').hidden=timed;
    if(timed&&$('device').value==='webgpu')$('device').value='resident';
    $('device').closest('label').hidden=tank;
    $('remeasure').hidden=model!=='pbf';
  }
  $('example').onclick=()=>{
    $('mode').value='legacy';$('model').value='pbf';$('fill').value='100';$('spacing').value='0';configure();
  };
  $('fill').oninput=()=>{if($('fill').validity.valid)configure();};
  $('rate').addEventListener('input',()=>{configure();if(latest)report(latest);});
  $('mode').onchange=$('model').onchange=configure;configure();
  start();
  return {sync(on=true){resetHistory();visible=on&&!document.hidden&&!panel.hidden;view.show(visible);run();},
    dispose(){pending?.terminate();meshTask?.terminate();cancelComparison();closeGallery();worker?.terminate();view.dispose();}};
}
