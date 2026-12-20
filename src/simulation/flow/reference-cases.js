// 공개 치수와 수식으로 기준 형상을 생성하고 형상 확인과 난류 실험 비교를 분리한다.
import {compareMetric,verdict} from './validation.js';
import {researchConditions} from './conditions.js';

const cases={
  ahmed25:{
    source:'https://www.mdpi.com/2076-3417/10/24/9066',
    edition:'Applied Sciences 10 (2020) 9066 · 그림 1, `3.2',
    axes:'앞면 중심 지면에서 +x 하류, +y 위, +z 폭 방향 · m',
    geometryId:'Ahmed-25-4posts',yawDeg:0,slantDeg:25,speedMs:40,lengthM:1.044,
    areaM2:.389*.288,ground:'고정 점착벽',turbulenceIntensity:.01,
    reD:null,mach:null,quantity:'Cd',
  },
  naca0012:{
    source:'https://tmbwg.github.io/turbmodels/naca0012_val.html',
    edition:'TMR 2DN00 · 2014-06-23 뒷전 정정식',
    axes:'앞전에서 +x 뒷전, +y 윗면 · 시위 c로 정규화',
    geometryId:'TMR-0012-sharp',yawDeg:0,alphaDeg:0,reD:6e6,mach:.15,
    areaBasis:'단위 폭 × 시위',farfieldOverC:500,quantity:'단면 Cl, Cp',
  },
};

export function isReference(id){return Object.hasOwn(cases,id);}

// 앞부분의 네 모서리를 각각 반경 100 mm의 원호로 연결한 단면열이다.
function ahmed(){
  const rings=[];
  function ring(x,inset,top=.338){
    const w=.1945-inset,b=.05+inset,h=top-inset;
    rings.push([[x,b,-w],[x,b,w],[x,h,w],[x,h,-w]]);
  }
  for(let i=0;i<=32;i++){
    const a=i*Math.PI/64;
    ring(.1*(1-Math.cos(a)),.1*(1-Math.sin(a)));
  }
  const angle=25*Math.PI/180;
  ring(1.044-.222*Math.cos(angle),0);
  ring(1.044,0,.338-.222*Math.sin(angle));
  const supports=[];
  for(const x of [.202,.672])for(const z of [-.1635,.1635])
    supports.push({x,z,radius:.015,height:.05});
  return {rings,supports};
}

function naca(){
  const upper=[],lower=[];
  for(let i=0;i<=256;i++){
    const x=(1-Math.cos(Math.PI*i/256))/2;
    const y=i===256?0:.594689181*(.298222773*Math.sqrt(x)+
      x*(-.127125232+x*(-.357907906+x*(.291984971-.105174606*x))));
    upper.push([x,y]);
    lower.push([x,-y]);
  }
  return {upper,lower};
}

export function buildReference(id){
  if(!isReference(id))throw Error('지원하지 않는 기준 형상');
  return id==='ahmed25'?ahmed():naca();
}

function bodyMetrics({rings,supports},metric){
  const [corner,,roof]=rings.at(-2),rear=rings.at(-1)[2];
  const height=roof[1]-corner[1],width=roof[2]-corner[2],length=rear[0]-rings[0][0][0];
  const dx=rear[0]-roof[0],dy=roof[1]-rear[1],slantDeg=Math.atan2(dy,dx)*180/Math.PI;
  const deviation=Math.max(...rings.slice(0,-2).flatMap(ring=>ring.map(([x,y,z])=>
    Math.max(Math.abs(Math.hypot(x-.1,Math.abs(y-.194)-.044)-.1),
      Math.abs(Math.hypot(x-.1,Math.abs(z)-.0945)-.1)))));
  metric('전체 길이',length,1.044);
  metric('차체 높이',height,.288);
  metric('차체 폭',width,.389);
  metric('전면적',width*height,.389*.288,'m²');
  metric('곡면 반경 편차',deviation,0);
  metric('경사 길이',Math.hypot(dx,dy),.222);
  metric('경사각',slantDeg,25,'°');
  metric('지상고',corner[1],.05);
  metric('지지대 수',supports.length,4,'개',0);
  metric('지지대 치수 편차',Math.max(...supports.map((p,i)=>Math.max(Math.abs(p.radius-.015),
    Math.abs(p.height-.05),Math.abs(p.x-(i<2 ? .202 : .672)),Math.abs(p.z-(i%2 ? .1635 : -.1635))))),0);
  const probes=[0,.25,.5,.75,1].map(t=>[roof[0]+t*dx,roof[1]-t*dy,0]);
  return {length,width,height,slantDeg,supports,rings,probes};
}

function airfoilMetrics({upper,lower},metric){
  const thickness=Math.max(...upper.map((p,i)=>p[1]-lower[i][1]));
  const symmetry=Math.max(...upper.map(([x,y],i)=>Math.hypot(x-lower[i][0],y+lower[i][1])));
  metric('시위',upper.at(-1)[0]-upper[0][0],1,'c');
  metric('뒷전 간극',upper.at(-1)[1]-lower.at(-1)[1],0,'c');
  metric('양면 대칭 편차',symmetry,0,'c');
  // TMR의 약식 두께 백분율 대신 원래 식을 확장 시위로 나눈 독립 좌표로 대조한다.
  const scale=1.008930411365;
  const profileError=Math.max(...upper.map(([x,y])=>{
    const t=x*scale;
    return Math.abs(y-.6*(.2969*Math.sqrt(t)-.126*t-.3516*t*t+.2843*t**3-.1015*t**4)/scale);
  }));
  metric('상면 좌표 편차',profileError,0,'c',1e-8);
  metric('최대 두께비',thickness,.118972076,'1',1e-7);
  const probes=[32,64,128,192,224].flatMap(i=>[upper[i],lower[i]]);
  return {thickness,upper,lower,probes};
}

export function checkReference(id,shape,requested={}){
  if(!isReference(id))throw Error('지원하지 않는 기준 형상');
  const reference={...cases[id],uncertainty:null,probeOrigin:'형상 점검용 자체 좌표',
    distribution:'원문 그림·격자·실험값 없이 치수와 수식으로 생성'};
  const metrics=[];
  const metric=(id,value,expected,unit='m',tolerance=1e-10)=>
    metrics.push(compareMetric(value,{id,reference:expected,tolerance,unit}));
  const geometry=id==='ahmed25'?bodyMetrics(shape,metric):airfoilMetrics(shape,metric);
  const geometryStatus=verdict(metrics);
  const mismatch=Object.keys(requested).filter(k=>!Object.hasOwn(reference,k)||requested[k]!==reference[k]);
  const reasons=['난류 유입·경계 조건 및 실험 불확실성 미검증'];
  if(mismatch.length)reasons.unshift('기준 조건 불일치 · '+mismatch.join(', '));
  if(geometryStatus!=='pass')reasons.unshift('기준 형상 불일치');
  return {source:reference.source,reference,geometry,geometryStatus,metrics,numericalStatus:'incomparable',physicalStatus:'incomparable',
    status:geometryStatus==='pass'?'incomparable':'fail',reason:reasons.join(' · '),reasons};
}


// 독립 실험 등록값과 별도 해석기 결과를 대조한다. 형상 시험의 통과 여부는 바꾸지 않는다.
export function compareExperiment(check,experiment,solution){
  const reject=reason=>({status:'incomparable',reason,metrics:[]});
  const ref=check?.reference;
  if(!ref||check.geometryStatus!=='pass'||experiment?.geometryId!==ref.geometryId||
    solution?.geometryId!==ref.geometryId)return reject('기준 형상 또는 독립 실험 누락');
  const {source,dataset,calibration,split,values}=experiment;
  if(!/^https?:\/\//.test(source)||typeof dataset!=='string'||!dataset.trim()||split!=='validation'||
    !Array.isArray(calibration)||calibration.includes(dataset))return reject('출처 또는 보정·검증 분리 근거 부족');
  let expected,actual;
  try{
    expected=researchConditions(experiment.conditions);
    actual=researchConditions(solution.conditions);
  }catch(e){return reject(e.message);}
  const body=ref.geometryId===cases.ahmed25.geometryId;
  const fixed=body?['speedMs','lengthM','areaM2','turbulenceIntensity','yawDeg']:['alphaDeg','yawDeg','reD','mach','farfieldOverC'];
  if(fixed.some(k=>!Number.isFinite(expected[k])||Math.abs(expected[k]-ref[k])>1e-9*Math.max(1,Math.abs(ref[k])))||
    !body&&expected.areaM2!==expected.lengthM||
    [...new Set([...Object.keys(expected),...Object.keys(actual)])].some(k=>expected[k]!==actual[k]))
    return reject('실험과 적용 경계조건 또는 기준량 불일치');
  const {yPlus,gridChange,numericalStatus}=solution;
  if(numericalStatus!=='pass'||!Array.isArray(yPlus)||!yPlus.length||!yPlus.every(x=>x>0&&x<=1&&Number.isFinite(x))||
    !(Number.isFinite(gridChange)&&gridChange>=0))return reject('수치 검증·벽 첫 셀 y⁺·격자 민감도 자료 부족');
  if(!Array.isArray(values)||!Array.isArray(solution.values)||values.length!==solution.values.length||
     !values.some(v=>v?.id===(body?'Cd':'Cl'))||!values.some(v=>v?.id==='Cp'))return reject('하중 또는 압력 표본 누락');
  const key=v=>JSON.stringify([v.id,v.point]);
  const valid=v=>v?.unit==='1'&&Number.isFinite(v.value)&&(v.id===(body?'Cd':'Cl')?v.point==null:
    v.id==='Cp'&&Array.isArray(v.point)&&v.point.length===(body?3:2)&&v.point.every(Number.isFinite)&&
    (body||v.point[0]>=0&&v.point[0]<=1));
  if(!solution.values.every(valid)||!values.every(valid))return reject('계수 단위 또는 탐침 위치 불일치');
  const index=new Map(solution.values.map(v=>[key(v),v])),metrics=[];
  for(const v of values){
    const match=index.get(key(v));
    const {uncertainty,budget,tolerance}=v;
    if(!match||![uncertainty,budget,tolerance].every(n=>Number.isFinite(n)&&n>=0)||tolerance===0)
      return reject('탐침·불확실성·계산 오차 예산 누락');
    index.delete(key(v));
    const remaining=tolerance-uncertainty-budget;
    if(gridChange>budget||remaining<0)return reject('격자 오차 또는 불확실성이 허용 예산 초과');
    metrics.push(compareMetric(match.value,{id:v.id,point:v.point,reference:v.value,unit:'1',tolerance:remaining}));
  }
  return {status:verdict(metrics),metrics,source,dataset,conditions:expected,gridChange,yPlus};
}
