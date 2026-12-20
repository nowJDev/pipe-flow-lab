// 화면 부하를 관측해 해석 설정과 별개로 표시 단계를 한 단계씩 조절한다.
export function percentile95(values){
  if(!values.length)return null;
  return [...values].sort((a,b)=>a-b)[Math.ceil(.95*values.length)-1];
}

export function nextLevel(history,current,{budget=1000/30,locked=false}={}){
  const valid=w=>Number.isFinite(w?.p95)&&w.p95>0;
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

export function observeFrames(onWindow){
  let start,last,intervals=[];
  function reset(){start=last=undefined;intervals=[];}
  function frame(now){
    if(last==null||now-last>250){
      reset();start=last=now;
      return;
    }
    if(now-last<1)return;
    intervals.push(now-last);
    last=now;
    if(now-start<2000)return;
    const p95=percentile95(intervals);
    intervals=[];start=now;
    onWindow(p95);
  }
  return {reset,frame};
}
