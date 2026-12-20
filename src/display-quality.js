// 화면 부하를 관측해 해석 설정과 별개로 표시 단계를 한 단계씩 조절한다.
export function percentile95(values){
  if(!values.length)return null;
  return [...values].sort((a,b)=>a-b)[Math.ceil(.95*values.length)-1];
}

export function nextLevel(history,current,{budget=1000/30,locked=false}={}){
  const valid=w=>Number.isFinite(w?.p95)&&w.p95>0&&!w.interrupted&&!w.recovering&&!w.locked&&!w.manual;
  if(locked)return {level:current,reason:'측정 고정'};
  if(history.length>=2&&history.slice(-2).every(w=>valid(w)&&w.displayBound!==false&&w.p95>budget)){
    return {level:Math.max(0,current-1),reason:current?'2회 연속 표시 지연':'절약 단계에서도 표시 지연'};
  }
  if(history.length>=5&&history.slice(-5).every(w=>valid(w)&&w.p95<=.75*budget&&
    (w.pace===undefined||Number.isFinite(w.pace)&&w.pace>=.95))){
    return {level:Math.min(2,current+1),reason:'5회 연속 여유'};
  }
  return {level:current,reason:history.at(-1)?.displayBound===false?'계산 지연':'관측 중'};
}

// 잠금을 해제할 때 기존에 사용 불가였던 입력까지 활성화하지 않는다.
export function freezeControls(controls){
  const previous=controls.map(control=>{
    const saved={disabled:control.disabled};
    if('value' in control)saved.value=control.value;
    if('checked' in control)saved.checked=control.checked;
    control.disabled=true;
    return saved;
  });
  return ()=>controls.forEach((control,i)=>Object.assign(control,previous[i]));
}

// 해석 표본의 수신 주기와 연속 그리기 요청을 서로 다른 창에서 추적한다.
export function observeFrames(onWindow,{onGap,onSamples}={}){
  function stream(report,gap){
    let start,last,intervals=[];
    function reset(){start=last=undefined;intervals=[];}
    function record(now){
      if(last==null||now-last>250||now<last){
        if(last!=null)gap?.();
        reset();start=last=now;
        return;
      }
      if(now-last<1)return;
      intervals.push(now-last);
      last=now;
      if(now-start<2000)return;
      const p95=percentile95(intervals);
      intervals=[];start=now;
      report?.(p95);
    }
    return {reset,record};
  }
  const display=stream(onWindow,onGap),samples=stream(onSamples);
  let previousId;
  function reset(){
    display.reset();samples.reset();previousId=undefined;
    onGap?.();
  }
  function frame(event){
    if(typeof event==='number')return display.record(event);
    const {cause,requestedAt,presentedAt,sampleId,active,locked}=event;
    if(!active||locked||cause==='resize'||!Number.isFinite(requestedAt)||
       !Number.isFinite(presentedAt)||presentedAt<requestedAt)return reset();
    if(cause==='sample'&&sampleId!=null&&sampleId!==previousId){
      previousId=sampleId;
      samples.record(requestedAt);
    }
    if(cause==='camera'||cause==='lines')display.record(presentedAt);
  }
  return {reset,frame};
}
