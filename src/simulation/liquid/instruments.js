// 자세별 등가 수위를 계산하고 실시간 계측값을 표시한다.
import {compileVessel,model} from './geometry/compile.js';
import {capacity,radius,lip} from './vessels.js';
import {$} from './controls.js';

export function level(c,ml){
  if(!ml)return 0;
  if(!c.shape&&(c.rx||c.ry))return null;
  if(c.type==='funnel')return null;
  if(c.shape)return Math.abs(c.a)+Math.abs(c.rx)+Math.abs(c.ry)<1e-5?compileVessel(model(c.type)).level(ml):null;
  if(Math.abs(c.omega)>.1||Math.abs(c.a)>=Math.PI/2)return null;
  let lo=0,hi=c.H;
  if(Math.abs(c.a)<1e-6){
    for(let i=0;i<16;i++){
      const mid=(lo+hi)/2;
      if(capacity(c,mid)<ml)lo=mid;else hi=mid;
    }
    return hi*1000;
  }
  const slices=[];
  lo=Infinity;hi=-Infinity;
  const C=Math.cos(c.a),S=Math.sin(c.a);
  for(let j=0;j<24;j++)for(let k=0;k<32;k++){
    const t=k*Math.PI/16,h=lip(c,t),y=h*(j+.5)/24,r=radius(c,y,t);
    for(let n=0;n<10;n++){
      const z=C*y-S*r*Math.cos(t)*Math.sqrt((n+.5)/10);
      lo=Math.min(z,lo);hi=Math.max(z,hi);
      slices.push([z,Math.PI*r*r*h*1e6/7680]);
    }
  }
  const base=lo;
  for(let i=0;i<13;i++){
    const m=(lo+hi)/2;
    if(slices.reduce((sum,[z,v])=>sum+(z<m?v:0),0)<ml)lo=m;else hi=m;
  }
  return (hi-base)*1000;
}
const labels={main:'본체',left:'왼쪽',right:'오른쪽',front:'앞쪽',back:'뒤쪽',upper:'위 칸',lower:'아래 칸',
  neck:'목',grip:'손잡이 통로',channel:'통로',basin:'저수부',tube:'관',window:'연결창',spout:'주둥이',
  drain:'배출구',intake:'흡입구',mouth:'입',rim:'입구',rimL:'왼쪽 입구',rimR:'오른쪽 입구',vent:'통기구'};
function label(id){
  const [cup,name]=id.split('.');
  const value=labels[name]||name.replace(/^jet/,'분사구 ').replace(/^cell/,'격실 ').replace(/^gate-/,'연결창 ').replace(/^rim-/,'입구 ');
  return cup+' '+value;
}
const fmt=(v,n=1)=>Number.isFinite(v)?v.toFixed(n):'—';
export function meters(s){
  if(s.multi){
    const m=s.multi;
    $('meters').textContent=['물',s.gas?'기체':'기름'].map((name,i)=>name+' '+fmt(m.volumes[i],2)+' mL · '+
      fmt(m.mass[i],3)+' g · 중심 '+fmt(m.centers[i],2)+' mm').join(' / ');
    $('detail').textContent='닫힌 시험 수조 · 수면 모드는 앞쪽을 자른 입자 단면 · 가벼운 상 밀도 '+fmt(m.density)+' kg/m³ · 질량 오차 '+
      fmt(m.error,3)+'% · 상승 속도 '+fmt(m.speeds[1],4)+' m/s · 계면장력 '+m.tension+' N/m · 인공 음속 '+fmt(m.sound)+' m/s'+(m.pockets?' · '+m.pockets.details:'');
    return;
  }
  const t=s.totals;
  const rows=[['A 잔량',fmt(t.a)+' mL'],['B 잔량',fmt(t.b)+' mL'],['A → B 누적',fmt(t.transfer)+' mL'],
    ['공중',fmt(t.air)+' mL'],['받침대',fmt(t.tray)+' mL'],['배수',fmt(t.drained)+' mL'],
    ['질량 오차',t.error==null?'0 g':fmt(t.error,3)+'%'],['누수',s.resident?'미측정':t.leaks+'회']];
  $('meters').replaceChildren(...rows.map(([k,v])=>{
    const el=document.createElement('span'),b=document.createElement('strong');
    el.append(k,b);b.textContent=v;return el;
  }));
  const heights=s.cups.map((c,i)=>fmt(level(c,i?t.b:t.a)));
  $('detail').textContent='등가 수위 A / B '+heights.join(' / ')+' mm · A 유출 '+fmt(t.outA)+' mL/s · B 유입 '+fmt(t.inB)+
    ' mL/s · 실제 급수 '+fmt(s.created*s.unit,2)+' mL · 최대 속도 '+fmt(s.maxSpeed,2)+' m/s · 최대 압축 '+
    fmt(s.compression*100,2)+'% · 기준 밀도 '+s.material.density+' kg/m³ · 총 질량 '+fmt(t.expected*s.material.density/1000,2)+' g';
  const zone=Object.entries(t.zones||{}).map(([id,v])=>label(id)+' '+fmt(v)+' mL');
  const flux=Object.entries(t.flows||{}).map(([id,v])=>label(id)+' ＋'+fmt(v.positive)+' / −'+fmt(v.negative)+' mL · '+fmt(v.out)+' / '+fmt(v.in)+' mL/s');
  if(zone.length)$('detail').textContent+=' · 구역 '+zone.join(' · ');
  if(flux.length)$('detail').textContent+=' · 단면별 정방향 / 역방향 '+flux.join(' · ');
  if(s.cap)$('detail').textContent+=' · σ '+s.cap.sigma+' N/m · 설정 '+s.cap.theta+'° · 접촉 '+s.cap.contacts+
    '개 · 계면 최대 가속도 '+fmt(s.cap.max,3)+' m/s² · 계면 수치 확산 적용 · 압력차 미검증';
  if(s.df){
    const {volume:v,divergence:r,failed,retries}=s.df;
    $('detail').textContent+=' · 밀도 잔차 '+fmt(v.mean==null?null:v.mean*100,4)+'% ('+v.count+'회) · 발산 잔차 '+
      fmt(r.mean==null?null:r.mean*100,4)+'% ('+r.count+'회) · '+(failed?'미수렴':v.ok&&r.ok?'목표 도달':'내부 표본 부족')+' · 재시도 '+(retries||0);
  }
}
