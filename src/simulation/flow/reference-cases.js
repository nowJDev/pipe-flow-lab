// 공개 치수와 수식으로 기준 형상을 생성하고 형상 확인과 난류 실험 비교를 분리한다.
import {compareMetric,verdict} from './validation.js';
import {fvmConditions} from './conditions.js';

const cases={
  ahmed25:{
    source:'https://www.mdpi.com/2076-3417/10/24/9066',
    edition:'Applied Sciences 10 (2020) 9066 · 그림 1, 3.2절',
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

const thicknessAt=x=>x===1?0:.594689181*(.298222773*Math.sqrt(x)+
  x*(-.127125232+x*(-.357907906+x*(.291984971-.105174606*x))));

function naca(){
  const upper=[],lower=[];
  for(let i=0;i<=256;i++){
    const x=(1-Math.cos(Math.PI*i/256))/2;
    const y=thicknessAt(x);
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


const label=x=>typeof x==='string'&&x.trim().length>0;
const normalized=x=>x.normalize('NFKC').trim().toLowerCase();
const nonnegative=x=>Number.isFinite(x)&&x>=0;
const close=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-9*Math.max(Math.abs(a),Math.abs(b));
const key=v=>JSON.stringify([v.id,v.point]);

function sourceValid(value){
  try{
    const url=new URL(value);
    return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password;
  }catch{return false;}
}

// 차체 외피의 기준 좌표는 m 단위다. 전면 둥근 모서리와 뒷면 경사를 반영한다.
function bodySurface([x,y,z]){
  const eps=1e-6;
  if(x<0||x>1.044)return false;
  const inset=x<.1?.1-Math.sqrt(Math.max(0,.01-(x-.1)**2)):0;
  const rad=25*Math.PI/180;
  const roof=.338-inset-Math.max(0,x-1.044+.222*Math.cos(rad))*Math.tan(rad);
  const gaps=[.1945-inset-Math.abs(z),y-.05-inset,roof-y];
  return Math.min(...gaps)>=-eps&&Math.min(...gaps,x,1.044-x)<=eps;
}

function sampleMap(samples,body,registration=false){
  if(!Array.isArray(samples)||!samples.length)return null;
  const map=new Map();
  for(const v of samples){
    if(v?.unit!=='1'||!registration&&!Number.isFinite(v.value))return null;
    if(v.id==='Cp'){
      if(!Array.isArray(v.point)||v.point.length!==(body?3:2)||!v.point.every(Number.isFinite))return null;
      if(body&&!bodySurface(v.point))return null;
      const [x,y]=v.point;
      if(!body&&(x<0||x>1||Math.abs(Math.abs(y)-thicknessAt(x))>1e-6))return null;
    }else if(v.id!==(body?'Cd':'Cl')||v.point!=null)return null;
    if(map.has(key(v)))return null;
    map.set(key(v),v);
  }
  if(!samples.some(v=>v.id!=='Cp')||!samples.some(v=>v.id==='Cp'))return null;
  if(!body&&![1,-1].every(sign=>samples.some(v=>v.id==='Cp'&&v.point[1]*sign>0)))return null;
  return map;
}

function sameCondition(x,y){
  if(Array.isArray(x)&&Array.isArray(y))return x.length===y.length&&x.every((a,i)=>close(a,y[i]));
  return x===y||close(x,y);
}

export function standardConditions(ref,input){
  const c=fvmConditions(input);
  const body=ref.geometryId===cases.ahmed25.geometryId;
  const fixed=body?['speedMs','lengthM','areaM2','turbulenceIntensity','yawDeg']:['alphaDeg','yawDeg','reD','mach','farfieldOverC'];
  if(!Object.values(cases).some(r=>r.geometryId===ref.geometryId)||fixed.some(k=>!close(c[k],ref[k]))||
    body&&!close(c.alphaDeg??0,0)||!body&&!close(c.areaM2,c.lengthM)||c.inletPressurePa!==undefined)
    throw RangeError('기준 형상 유입·원방 조건 또는 기준량 불일치');
  return c;
}

// 실험 자료의 공개 권한이나 실제 동결 시각은 원문과 대조해야 한다. 여기서는 등록 기록의 일관성을 확인한다.
export function compareExperiment(check,experiment,solution){
  const reject=reason=>({status:'incomparable',reason,metrics:[]});
  const ref=check?.reference;
  if(!ref||check.geometryStatus!=='pass'||![experiment,solution].every(x=>x?.geometryId===ref.geometryId&&
      x.geometryVersion===ref.edition&&x.axes===ref.axes))return reject('기준 형상·판본·좌표축 또는 독립 실험 누락');
  const {source,edition,dataset,calibration,split,values,registration,openedAt,redistribution}=experiment;
  if(!sourceValid(source)||!label(edition)||!label(dataset)||split!=='validation'||
    !['local-only','permitted'].includes(redistribution)||!Array.isArray(calibration)||
    calibration.some(x=>!label(x)||normalized(x)===normalized(dataset)))return reject('출처·재배포 권한 또는 보정·검증 분리 근거 부족');
  if(!label(registration?.frozenAt)||!label(openedAt)||!(Date.parse(registration.frozenAt)<Date.parse(openedAt)))
    return reject('실험 열람 전 표본·허용폭 등록 필요');
  let expected,actual;
  try{
    expected=standardConditions(ref,experiment.conditions);
    actual=standardConditions(ref,solution.conditions);
  }catch(e){return reject(e.message);}
  const body=ref.geometryId===cases.ahmed25.geometryId;
  if([...new Set([...Object.keys(expected),...Object.keys(actual)])].some(k=>!sameCondition(expected[k],actual[k])))
    return reject('실험과 적용 경계조건 또는 기준량 불일치');
  const {yPlus,gridChange,numericalStatus,meshId,coarse}=solution;
  if(numericalStatus!=='pass'||!Array.isArray(yPlus)||!yPlus.length||!yPlus.every(x=>x>0&&x<=1&&Number.isFinite(x))||
    !nonnegative(gridChange)||!label(meshId)||!label(coarse?.meshId)||normalized(meshId)===normalized(coarse.meshId))
    return reject('수치 검증·벽 첫 셀 y⁺·격자 민감도 자료 부족');
  const plan=sampleMap(registration.samples,body,true),data=sampleMap(values,body);
  const fine=sampleMap(solution.values,body),prior=sampleMap(coarse.values,body);
  if(!plan||![data,fine,prior].every(m=>m&&m.size===plan.size))
    return reject('하중·탐침 누락 또는 중복, 상하면 위치·단위 오류');
  const metrics=[];
  for(const [id,sample] of plan){
    const v=data.get(id),match=fine.get(id),previous=prior.get(id);
    if(!v||!match||!previous||sample.tolerance!==v.tolerance||sample.budget!==v.budget)
      return reject('등록 탐침·허용폭·예산과 불일치');
    const {uncertainty,budget,tolerance}=v;
    if(![uncertainty,budget,tolerance].every(nonnegative)||tolerance===0)
      return reject('불확실성·계산 오차 예산 누락');
    const change=Math.abs(match.value-previous.value);
    if(change>gridChange||gridChange>budget||uncertainty+budget>tolerance)
      return reject('격자 변화량 또는 불확실성이 등록 예산 초과');
    const metric=compareMetric(match.value,{id:v.id,point:v.point,reference:v.value,unit:'1',tolerance});
    const totalError=metric.error+uncertainty+budget;
    const pass=totalError<=tolerance;
    metrics.push({...metric,uncertainty,budget,change,totalError,margin:tolerance-totalError,
      status:pass?'pass':'fail',reason:pass?undefined:'불확실성·계산 예산 포함 허용폭 초과'});
  }
  return {status:verdict(metrics),metrics,source,edition,dataset,redistribution,conditions:expected,gridChange,
    meshId,coarseMeshId:coarse.meshId,yPlus,frozenAt:registration.frozenAt,openedAt};
}

// P77은 같은 등록 표본을 거친 격자부터 세밀 격자까지 대조한다.
export function compareExperimentSeries(check,experiment,series){
  const kind=experiment?.kind;
  const reject=reason=>({status:'incomparable',physicalStatus:'incomparable',reason,kind});
  if(!['synthetic','experiment'].includes(kind)||!Array.isArray(series)||series.length<3)
    return reject('실험 종류 및 세 격자 이상 필요');
  const ids=new Set(),body=check?.reference?.geometryId===cases.ahmed25.geometryId;
  let count=0,last;
  for(const [i,row] of series.entries()){
    if(!label(row?.meshId)||ids.has(normalized(row.meshId))||!Number.isSafeInteger(row.cellCount)||row.cellCount<=count)
      return reject('독립 격자 ID 또는 순차 세분화 누락');
    count=row.cellCount;
    ids.add(normalized(row.meshId));
    if(body?row.supports!==4:row.compressibilityRequired!==false)
      return reject('지지대 수 불일치 또는 압축성 모형 필요 여부 미확인');
    const w=Array.isArray(row.history)?row.history.slice(-10):[];
    if(row.numericalStatus!=='pass'||!Array.isArray(row.yPlus)||!row.yPlus.length||
      !row.yPlus.every(v=>Number.isFinite(v)&&v>0&&v<=1)||w.length!==10||
      !w.every((h,j)=>h?.stable===true&&Number.isSafeInteger(h.step)&&h.step>0&&(!j||h.step===w[j-1].step+1)&&
        nonnegative(h.imbalance)&&h.imbalance<=.0005&&['momentum','continuity','k','omega']
          .every(k=>nonnegative(h.relative?.[k])&&h.relative[k]<=1e-5))||
      !['Cd','Cl'].every(k=>{
        const a=w.map(h=>h[k]);
        return a.every(Number.isFinite)&&Math.max(...a)-Math.min(...a)<=.0005;
      }))return reject('격자 '+row.meshId+'의 수렴 이력 또는 y⁺ 미달');
    const prev=series[i===0?1:i-1];
    const a=sampleMap(row.values,body),b=sampleMap(prev?.values,body);
    if(!a||!b||a.size!==b.size)return reject('격자별 필수 관측점 누락');
    let gridChange=0;
    for(const [id,sample] of a){
      if(!b.has(id))return reject('격자별 위치 불일치');
      const change=Math.abs(sample.value-b.get(id).value);
      gridChange=Math.max(gridChange,change);
    }
    last=compareExperiment(check,experiment,{...row,coarse:prev,gridChange});
    if(last.status==='incomparable')return reject(last.reason);
  }
  return {...last,kind,gridCount:ids.size,physicalStatus:kind==='experiment'?last.status:'incomparable'};
}

// 등록 좌표와 일치하는 하중 면만 사용한다. 단위 폭 익형에서는 같은 단면의 압력을 면적 가중한다.
export function probeSolution(check,samples,result){
  const {geometryId,meshId,cells,faces,loads,conditions:c,yPlus,history,numericalStatus}=result;
  const body=geometryId===cases.ahmed25.geometryId;
  if(!sampleMap(samples,body,true)||geometryId!==check.reference.geometryId)
    throw RangeError('등록 표본 또는 형상 불일치');
  const walls=faces.filter(f=>f.load);
  const values=samples.map(({id,unit,point})=>{
    if(id!=='Cp')return {id,unit,value:loads?.[id]};
    let pressure=0,area=0;
    for(const f of walls){
      if(!point.every((x,j)=>Math.abs(f.center[j]/(body?1:c.lengthM)-x)<=1e-8))continue;
      const w=body?1:f.area;
      pressure+=w*(cells[f.owner].p-c.pressurePa);
      area+=w;
    }
    if(!(area>0))throw RangeError('등록 탐침과 일치하는 하중 면 누락 · '+point.join(','));
    return {id,unit,point,value:pressure/(area*c.dynamicPressurePa)};
  });
  const supports=new Set(faces.filter(f=>f.type==='wall'&&/^post\d+$/.test(f.boundary)).map(f=>f.boundary)).size;
  return {geometryId,meshId,cellCount:cells.length,geometryVersion:check.reference.edition,axes:check.reference.axes,
    conditions:c,yPlus,history,numericalStatus,values,supports};
}
