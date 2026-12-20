// 승인된 구역별 유량과 잔량을 바탕으로 기울기 변경과 복귀 시각을 정한다.
const interval=.05;
function sample(s,from){
  const name=from?'A.':'B.';
  let main=0,rim=0,gates=0;
  for(const {inv} of s.levels??[s]){
    if(!inv?.zones||!inv.flux)return null;
    main+=inv.zones[name+'main']??0;
    const net=id=>{
      const v=inv.flux[name+id];
      return v?v.positive-v.negative:0;
    };
    rim-=net('rim');
    for(let k=1;k<=6;k++)gates+=net('gate-cell'+k);
  }
  return Number.isFinite(main+rim+gates)?{main,rim,gates,time:s.time}:null;
}
export function beginPour(s,from,to){
  if(!to||s.cups[1-from].type!=='honeycomb'||!s.inv?.counts||s.feedback===false)return;
  // 중앙 정육각형의 내접 반경 14 mm와 깊이 64 mm다. 다른 칸과 하부 창 부피는 제외한다.
  const capacity=2*Math.sqrt(3)*14**2*64/1000;
  const load=s.inv.counts[from+1]*s.unit/capacity;
  return {capacity,load,margin:2,previous:sample(s,from),
    next:s.time+interval,paused:false,clear:0};
}
export function sampleDue(a,time){
  return a.home&&((a.feedback&&a.hold==null&&time>=a.feedback.next-1e-9)||
    (a.inspectAt!=null&&time>=a.inspectAt-1e-9));
}
export function regulate(s,a){
  const f=a.feedback;
  if(!f||!a.home||a.hold!=null||!sampleDue(a,s.time))return;
  const row=sample(s,a.from),prev=f.previous;
  const dt=row&&prev?row.time-prev.time:0;
  f.next=s.time+interval;f.previous=row;
  const valid=dt>0&&dt<2*interval;
  f.intake=valid?(row.rim-prev.rim)/dt:null;
  f.out=valid?(row.gates-prev.gates)/dt:null;
  // 통과량 외삽과 50 ms 이내 가이드 출구 도달량은 같은 유입을 예측한다.
  const air=s.inv.counts[0]*s.unit,guide=s.inv.guideCounts;
  const incoming=guide?Math.max(guide.due*s.unit,interval*f.intake):air+interval*f.intake;
  f.predicted=valid?row.main+incoming-interval*f.out:null;
  const backedUp=f.load>1.5&&guide&&guide.inside*s.unit>.65*f.capacity;
  if(!valid||backedUp||f.predicted>f.capacity-f.margin){
    f.clear=0;f.paused=true;f.since??=s.time;
  }else if(++f.clear>=2){f.paused=false;f.since=null;}
  const wait=valid&&f.load>1.5?1.1:.5;
  if(f.paused&&s.time-f.since>=wait)a.shortfall=valid?'중앙 칸 여유 부족':'유량 표본 누락';
}
export function holdForWater(s,a,c){
  if(!a.home||!s.inv?.counts)return s.time-a.hold<(a.duration??.35);
  if(a.inspectAt!=null&&s.time<a.inspectAt-1e-9)return true;
  const [air]=s.inv.counts,remaining=s.inv.counts[a.from+1];
  if(!remaining&&!air||a.shortfall)return false;
  const clear=a.guide;
  const reserve=Math.abs(c.a)/(2.3*(a.speed??1))+
    (Math.hypot(c.x-a.home.x,c.z-a.home.z)+Math.abs(c.y-a.home.y))/ .24+
    (clear&&s.cups[1-a.from].type==='funnel'?.6:0)+.08;
  if(s.time-a.start+reserve>=9||s.time-a.hold>=(a.duration??.35)+.5){
    a.shortfall='잔량 확인 중 안전 복귀';return false;
  }
  a.inspectAt=s.time+interval;
  return true;
}
