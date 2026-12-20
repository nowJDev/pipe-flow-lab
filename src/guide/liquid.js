// 액체 계측 이력, 독립 검증과 원통 기울임 모형을 제공한다.
import {el,button,table} from './dom.js';
import {theory,valid} from '../simulation/liquid/validation.js';
import {vessel} from '../simulation/liquid/vessels.js';
import {Chart,LineController,LineElement,LinearScale,PointElement,Filler,Legend} from 'chart.js';
import katex from 'katex';
import 'katex/dist/katex.min.css';

Chart.register(LineController,LineElement,LinearScale,PointElement,Filler,Legend);
function math(host){
  const eq=el('div',null,'guide-scroll'),live=el('p');
  katex.render('V_p=d^3,\\quad m_p=\\rho_0 V_p,\\quad Q_{out}=\\frac{N_{out}V_p}{\\Delta t}',eq,{displayMode:true});
  host.append(eq,el('p','d는 입자 간격, ρ₀는 기준 밀도입니다. 최근 0.25 모의 초 동안 입구를 통과한 입자를 세어 유량을 구합니다.'),live,
    el('p','PBF는 예측한 위치에서 밀도가 과도한 부분을 보정합니다. DFSPH는 밀도와 속도 발산을 별도로 줄입니다. 표면장력 σ와 접촉각은 계면에서 힘의 크기와 방향에 영향을 줍니다.'),
    el('p','물 붓기는 모의 시간에 비례해 노즐에서 입자를 생성합니다. 50 mL/s에서 실제 1초 동안 모의 시간이 0.2초 진행되면 약 10 mL가 추가됩니다. 실험 설정에서 진행률과 첫 물 표시 시간을 확인하세요.'),
    el('p','자동 장치는 급수 중 계산 비용과 재고를 비교합니다. 공유 메모리를 쓸 수 있으면 CPU의 병렬 보정도 시험합니다. 수면 품질은 화면 갱신에 따라 바뀌며 입자 간격과 유량은 유지됩니다.'),
    el('p','수면은 입자의 깊이와 두께를 따로 구해 경계를 유지하며 평활화합니다. 일시정지 후 정지 메시를 고르면 모인 물의 등면을 삼각형으로 복원합니다. 물의 양은 입자로 셉니다.'),
    el('p','다상 실험은 물질별 질량을 고정하고 두 입자의 압력과 속도로 접촉 상태를 구합니다. 인공 음속을 사용하므로 실제 소리나 병의 배출 시간을 예측할 수 없습니다.'));
  return {update({liquid:s}){
    if(s)live.textContent=(s.d*1000)+' mm 간격 → 입자당 '+s.unit.toFixed(5)+' mL · '+s.n+'개 · 기준 부피 '+(s.n*s.unit).toFixed(2)+' mL';
  }};
}
function explore(host){
  const input=el('input'),canvas=el('canvas'),out=el('p');
  input.type='range';input.min=0;input.max=60;input.value=25;
  input.setAttribute('aria-label','기울기 각도');
  canvas.width=650;canvas.height=275;canvas.style.maxWidth='100%';
  const ctx=canvas.getContext('2d');
  input.oninput=()=>{
    const a=Number(input.value)*Math.PI/180;
    ctx.clearRect(0,0,650,275);
    const labels=[];
    for(const [i,key] of ['glass','tall'].entries()){
      const c=vessel(key),limit=theory(c,150);
      const r=c.R*2050,h=c.H*2050;
      ctx.save();ctx.translate(i?440:126,205);ctx.rotate(a);
      ctx.beginPath();ctx.moveTo(-r,-h);ctx.lineTo(-r,0);ctx.lineTo(r,0);ctx.lineTo(r,-h);
      ctx.strokeStyle='#164e49';ctx.lineWidth=5;ctx.stroke();ctx.clip();
      ctx.rotate(-a);ctx.fillStyle='#3db9d9';
      ctx.fillRect(-250,Math.max(-.6*h*Math.cos(a),r*Math.sin(a)-h*Math.cos(a)),500,500);
      ctx.restore();
      labels.push((i?'긴 컵 ':'넓은 컵 ')+limit.toFixed(2)+'°'+(input.value>=limit?' · 넘침':''));
    }
    out.textContent=input.value+'° 기울임 / '+labels.join(' / ');
  };
  host.append(el('p','250 mL 원통 두 개에 150 mL씩 넣었습니다. 슬라이더를 움직여 수평면이 입구에 닿는 각도를 비교하세요. 넘친 뒤에는 입술 높이까지만 표시합니다.'),input,out,canvas);
  input.oninput();
}
function evidence(host,current){
  const canvas=el('canvas'),grid=el('div'),result=el('div'),status=el('p','검증 대기');
  let worker,serial=0,lastJob,chart;
  const modes=el('select');
  for(const [key,name] of [['quick','용량과 급수'],['equilibrium','준정적 원통과 대칭 액적'],['0','정지 수조 10초'],['rest-glass','정밀 PBF · 유리컵'],['rest-tall','정밀 PBF · 긴 유리컵'],['1','첫 유출 1°/s'],['0.5','첫 유출 0.5°/s'],['df','DFSPH 정지 수조'],['wet','DFSPH 젖음 시험']])modes.add(new Option(name,key));
  modes.setAttribute('aria-label','검증 조건');
  function stop(){
    serial++;worker?.terminate();worker=null;
  }
  const pause=()=>worker?.postMessage({pause:document.hidden});
  document.addEventListener('visibilitychange',pause);
  const start=button('검증 실행',()=>{
    stop();
    worker=new Worker(new URL('../simulation/liquid/validation.worker.js',import.meta.url),{type:'module'});
    worker.onmessage=({data:m})=>{
      if(!current()||!valid(serial,m.jobId))return;
      if(m.error){status.textContent='실패 · '+m.error;stop();return;}
      result.replaceChildren(table(['기준 사례','측정값','판정'],m.rows.map(([k,v,ok])=>[k,v,ok==null?'비교 불가':ok?'통과':'실패'])));
      status.textContent=m.done?'검증 종료':'실행 중 · '+m.progress;
      if(m.done)stop();
    };
    worker.onerror=()=>{status.textContent='검증 Worker 오류';stop();};
    status.textContent='실행 중';result.replaceChildren();
    worker.postMessage({jobId:serial,mode:modes.value,model:'pbf'});
  });
  host.append(el('h4','현재 실험 · 모의 시간별 부피 (mL)'),canvas,grid,el('h4','독립 CPU 기준 시험'),
    el('p','기본은 PBF 5 mm입니다. DFSPH 정지 수조는 5 mm, 무중력 젖음 시험은 1.25 mm로 0.1초 후 윤곽을 측정합니다. 느린 기울임은 수 분 이상 걸릴 수 있습니다.'),
    el('p','정밀 PBF는 같은 원통에서 기본 계산 후 자유면 보정까지 적용해 중앙 수위, 최대 압축과 벽 밀도 편향을 비교합니다. 수 분이 걸릴 수 있습니다.'),
    el('p','준정적 원통과 대칭 액적 시험은 원통의 수위와 첫 유출을 유한체적법으로 계산하고, 무중력에서 축대칭 접촉각과 구형 액적 압력을 확인합니다. 임의 형상의 실시간 이송은 별도 검증이 필요합니다.'),
    modes,start,button('검증 중단',()=>{stop();status.textContent='중단';}),status,result);
  const colors=['#228eae','#dd863c','#8b9fbc','#63ba91','#9185b1'];
  return {update({liquid:s}){
    if(!s?.totals)return;
    const labels=s.multi?['물',s.gas?'기체':'기름']:['A','B','공중','받침','배수'];
    if(lastJob!==s.jobId){
      lastJob=s.jobId;chart?.destroy();
      chart=new Chart(canvas,{type:'line',data:{datasets:labels.map((label,i)=>({label,data:[],fill:true,backgroundColor:colors[i],
        borderColor:colors[i],pointRadius:0}))},options:{animation:false,aspectRatio:3,scales:{x:{type:'linear',title:{display:true,text:'s'}},y:{stacked:true,beginAtZero:true}}}});
    }
    const t=s.totals,values=s.multi?s.multi.volumes:[t.a,t.b,t.air,t.tray,t.drained];
    chart.data.datasets.forEach(({data},i)=>{
      if(data.at(-1)?.x!==s.time)data.push({x:s.time,y:values[i]});
      if(data.length>240)data.shift();
    });
    chart.update('none');
    grid.replaceChildren(table(labels,[values.map(v=>v.toFixed(2))]));
  },dispose(){stop();chart?.destroy();document.removeEventListener('visibilitychange',pause);}};
}
export function mount(host,tab,current,state,id){
  if(id==='math')return math(host);
  if(id==='explore')return explore(host);
  return evidence(host,current);
}
