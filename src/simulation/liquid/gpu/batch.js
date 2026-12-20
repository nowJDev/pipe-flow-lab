// 묶음의 입력과 GPU 승인 기록을 정수 시간·체적 단위로 교환한다.
import {diagnostic,retryPrefix} from '../stability.js';
import {add} from '../particles.js';
import {local} from '../vessels.js';
import {sweep} from '../boundaries.js';
import {auditMoving} from '../cup-sweep.js';
// 단일 스텝에서 노즐 후보가 넘치면 부분 목록 대신 다음 급수 전에 전체 위치를 읽는다.
export function cacheInlet(s,counts,metrics){
  s.inletOverflow=counts[13]>256;
  if(s.inletOverflow)return;
  s.x.fill(1,0,s.n);
  for(let j=16;j<16+counts[13]*4;j+=4){
    const i=counts[j];s.x[i]=metrics[j+1];s.y[i]=metrics[j+2];s.z[i]=metrics[j+3];
  }
}
export function inletState(s,budgetUs,spots,limit=4166,words=new Uint32Array(128+2*spots.length)){
  const f=new Float32Array(words.buffer,words.byteOffset,words.length);
  words.fill(0,0,128);
  const rate=s.pour?s.rate:0;
  if(!Number.isInteger(rate)||rate<0||rate>100||spots.length>256)throw Error('급수 설정 범위 초과');
  words.set([s.n,budgetUs,0,rate,Math.round(s.unit*1e9),Math.round(s.remainder*1e9),s.cursor||0,spots.length],16);
  f[24]=rate*1e-6/(Math.PI*.008**2);
  words[29]=limit;
  words[108]=Number(!!s.profile);
  words[107]=Number(s.n>0&&s.stream?.[s.n-1]===s.streamId&&s.id?.[s.n-1]===s.serial);
  if(s.dose&&s.pour){
    words[102]=s.dose.left>>>0;words[103]=Math.floor(s.dose.left/2**32);
    words[104]=1;
  }
  f[31]=s.maxSpeed||0;
  for(let i=0;i<spots.length;i++)f.set(spots[i],128+2*i);
  return words;
}
// 승인된 묶음의 호스트 고정 비용과 스텝당 대기 시간을 따로 관찰한다.
export function dispatchCount(cap,budgetUs,previousUs){
  const step=previousUs>0?Math.min(4166,.8*previousUs):650;
  return Math.max(1,Math.min(cap,Math.ceil(budgetUs/step)));
}
export const batchCaps=[8,12,16,20,24,28,32];
export function batchWindow(s,requested,budgetUs,previousUs,slots=32,automatic=false){
  const moving=!!s.action;
  const tilt=moving&&Math.abs(s.action.points[0]?.a||0)>.1;
  const bound=moving?(tilt?8:16):!s.n||!s.pour?32:s.n<4096?24:16;
  const cap=Math.min(requested,slots,s.specialBatch||moving?16:32,automatic?bound:32);
  return {cap,count:budgetUs>0&&cap>0?dispatchCount(cap,budgetUs,previousUs):0};
}
export function chooseBatch(history,budgetUs,interactive,initial=16,previousUs){
  let cap=initial,best=0,reason='기본 상한';
  for(const value of batchCaps){
    const rows=history.filter(r=>r.cap===value).slice(-20);
    if(rows.length<20||rows.some(r=>r.failed||!(r.p95<=1000/30)))continue;
    const cost=rows.reduce((v,r)=>v+r.elapsedMs+(r.retryMs??0),0);
    const gain=rows.reduce((v,r)=>v+r.simulatedUs,0)/cost;
    if(cost>0&&gain>best){best=gain;cap=value;reason='승인 처리량';}
  }
  if(interactive){cap=Math.min(8,cap);reason='조작 대기';}
  return {cap,count:dispatchCount(cap,budgetUs,previousUs),reason};
}
export function batchTuner(initial){
  let cap,window,history,bin,previous,trial;
  function reset(){cap=initial;window=[];history=[];previous=trial=null;}
  reset();
  return {
    reset,
    next(n,phase=''){
      const key=phase+'/'+(n>>10);
      if(bin!==key){reset();bin=key;}
      return trial??cap;
    },
    record(row){
      if(row.failed||row.p95>1000/30){
        cap=Math.max(8,cap-4);trial=previous=null;window=[];history=[];return;
      }
      window.push(row);history.push(row);
      if(history.length>100)history.shift();
      if(window.length<20)return;
      window=[];
      const candidate=chooseBatch(history,50000,false,cap).cap;
      if(previous===candidate&&trial===candidate)cap=candidate;
      previous=candidate;
      trial=candidate!==cap?candidate:cap<32?cap+4:28;
      if(history.slice(-20).every(r=>r.cap===trial)&&candidate===cap)trial=null;
    }
  };
}
export function batchSizer(max){
  const samples=[];
  function p95(key){
    const a=samples.map(v=>v[key]).sort((x,y)=>x-y);
    return a[Math.ceil(.95*a.length)-1];
  }
  return {
    reset(){samples.length=0;},
    add({fixed,variable,count}){
      if(!(count>0&&fixed>=0&&variable>0&&Number.isFinite(fixed+variable)))return;
      samples.push({fixed,step:variable/count});
      if(samples.length>24)samples.shift();
    },
    next(budget=1000/30){
      if(samples.length<4)return max;
      return Math.max(1,Math.min(max,Math.floor((budget-p95('fixed'))/p95('step'))));
    },
  };
}
export function checkInlet(before,increment,count,unsent,after,unit){
  if(before+increment!==count*unit+unsent+after||after>=unit)throw RangeError('GPU 급수 수지 불일치');
}
export function batchBudget(time,pending,stop=Infinity){
  const us=Math.round(time*1e6);
  return Math.max(0,Math.min(Math.floor(pending*1e6+1e-7),500000-us%500000,Math.round(stop*1e6)-us));
}
export function sameBatch(a,b){
  return ['jobId','epoch','batchId','baseStep','throughSeq','configRevision','layoutRevision'].every(k=>a[k]===b[k]);
}
export function verifyCommit(key,current,rows){
  if(!sameBatch(key,current))throw Error('취소된 GPU 묶음');
  if(!Number.isInteger(rows)||rows<1||rows>key.size)throw RangeError('승인 길이 불일치');
  return key.baseStep+rows;
}
export function approvalPrefix(rows,budgetUs){
  let elapsedUs=0,peak=0,maxCorrection=0,n=0;
  for(const [i,row] of rows.entries()){
    const {us,flags,sum,id}=row,p=row.peak??row.f?.[9]??0,d=row.shift??row.f?.[35]??0;
    if(flags||!Number.isInteger(us)||us<1||elapsedUs+us>budgetUs||sum!==row.n||
        id!=null&&!(Number.isSafeInteger(id)&&id>0)||!(p>=0&&p<=.02&&d>=0&&d<=.05))
      return {validPrefix:i,firstFailure:i,flags:flags||1,elapsedUs,n,peak,maxCorrection};
    n=row.n;elapsedUs+=us;peak=Math.max(peak,p);maxCorrection=Math.max(maxCorrection,d);
  }
  return {validPrefix:rows.length,firstFailure:null,flags:0,elapsedUs,n,peak,maxCorrection};
}
export function faultPoint(w,f){
  if(!w[109])return null;
  const value=k=>Number.isFinite(f[k])?f[k]:String(f[k]);
  const vector=k=>[value(k),value(k+1),value(k+2)];
  return {stage:'finish',position:vector(110),velocity:vector(113),density:value(116),
    normal:vector(117),place:w[120],wall:[value(121),value(122)]};
}
export function verifyBatch(rows,budgetUs){
  let used=0;
  for(const [prefix,{us,flags,n,sum}] of rows.entries()){
    if(flags||!Number.isInteger(us)||us<1||sum!==n){
      const {w=[],f=[]}=rows[prefix];
      const failure={prefix,flags,us,n,sum,...diagnostic(w[101],n,sum),point:faultPoint(w,f),counts:Array.from(w.slice(0,4)),iterations:w[37],compression:f[36],shift:f[35],speed:f[8],
        born:w[26],rebuilds:w[39],cursor:w[22],remainderPL:w[21]};
      const message={2:'거리장 경계 CPU 정밀 검사',3:'GPU 기록 한도 초과',5:'GPU 압축 오차 초과',
        6:'GPU 이웃 목록 초과',7:'GPU 후보 기준 변위 초과',8:'GPU 추가 보정 필요'}[flags];
      const error=message?Error(message):RangeError('GPU 하위 스텝 수지·수치 오류');
      throw Object.assign(error,{failure,prefix,retryUs:flags===5?us:0,overflow:flags===6,rebuild:flags===7,extend:flags===8});
    }
    used+=us;
  }
  if(used<1||used>budgetUs)throw RangeError('GPU 시간 예산 오류');
  return used;
}
function finiteSum(w){
  const f=new Float32Array(w.buffer,w.byteOffset,w.length);
  let sum=f[8]+f[9];
  for(let j=0;j<w[26]&&j<8;j++){
    const at=40+4*j;
    if(w[at+3]>2)return NaN;
    sum+=f[at]+f[at+1]+f[at+2];
  }
  return sum;
}
export function decodeBatch(raw,stride,size,s,budgetUs){
  const rows=[];
  for(let k=0;k<size;k++){
    const w=new Uint32Array(raw,k*stride,stride/4),f=new Float32Array(raw,k*stride,stride/4);
    if(!w[18]&&!w[10])break;
    const counts=Array.from(w.subarray(0,4));
    rows.push({w,f,us:w[18],n:w[16],flags:w[10]|| (w[14]>1024?3:0),counts,sum:counts.reduce((a,b)=>a+b,0)});
  }
  const used=verifyBatch(rows,budgetUs);
  if(s.adaptive!==false&&approvalPrefix(rows,budgetUs).firstFailure!=null)
    throw RangeError('GPU 승인 잔차 또는 변위 오류');
  let rem=Math.round(s.remainder*1e9),n=s.n,left=budgetUs;
  let leftPL=s.dose&&s.pour?s.dose.left:null;
  for(const {w,us} of rows){
    if(leftPL!=null){
      if(w[27]!==Math.min(leftPL,w[85]*us*1000))throw RangeError('GPU 정량 요청 불일치');
      leftPL-=w[27];
      if(w[102]+w[103]*2**32!==leftPL)throw RangeError('GPU 정량 잔량 불일치');
    }
    if(s.indirect&&(w[80]!==Math.ceil(w[16]/64)||w[81]!==1||w[82]!==1))
      throw RangeError('GPU 간접 작업 수 불일치');
    left-=us;
    if(!w[20]||s.unit!=null&&w[20]!==Math.round(s.unit*1e9)||!Number.isFinite(finiteSum(w))||w[26]>8)
      throw RangeError('GPU 입자 또는 체적 단위 오류');
    checkInlet(rem,w[27],w[26],w[28],w[21],w[20]);
    n+=w[26];rem=w[21];
    if(n!==w[16]||n>s.capacity||w[17]!==left||w[26]>8)throw RangeError('GPU 생성 기록 불일치');
  }
  return {rows,used};
}
// 검증 실행에서만 하위 스텝마다 고체를 가로지른 선분을 CPU 형상으로 확인한다.
function crossesWall(c,a,b){
  // 직립 원형 용기에서 선분 전체가 빈 원기둥 안에 있거나 바깥 상자와 분리되면 벽과 만날 수 없다.
  if(!c.a&&!c.rx&&!c.ry&&['glass','beaker','tall'].includes(c.type)){
    const outer=c.R+(c.type==='beaker'?.0121:.0021);
    if(Math.min(a[1],b[1])>c.y+c.H||Math.max(a[1],b[1])<c.y-.0041||
      Math.min(a[0],b[0])>c.x+outer||Math.max(a[0],b[0])<c.x-outer||
      Math.min(a[2],b[2])>c.z+outer||Math.max(a[2],b[2])<c.z-outer)return false;
    if(Math.min(a[1],b[1])>c.y&&(a[0]-c.x)**2+(a[2]-c.z)**2<c.R*c.R&&
      (b[0]-c.x)**2+(b[2]-c.z)**2<c.R*c.R)return false;
  }
  return sweep(c,a,b);
}
export function auditSegments(rows,raw,stride,s){
  if(s.continuous)return auditMoving(rows,raw,stride,s);
  let leaks=0,level=0;
  const a=[0,0,0],b=[0,0,0];
  for(const [k,{n}] of rows.entries()){
    const frame=new Float32Array(raw,k*stride,stride/4);
    const before=s.frames?.[k-1]??s.cups;
    const after=s.frames?.[k];
    const aligned=after?.map(c=>({...c,x:0,y:0,z:0,a:0,rx:0,ry:0}));
    level=0;
    for(let i=0;i<n;i++){
      const j=s.capacity*4+i*16;
      for(let k=0;k<3;k++){a[k]=frame[4*i+k];b[k]=frame[j+k];}
      for(let j=0;j<s.cups.length;j++){
        const hit=after?crossesWall(aligned[j],local(before[j],...a),local(after[j],...b)):
          crossesWall(s.cups[j],a,b);
        if(hit){leaks++;break;}
      }
      if(frame[j+15]===1)level=Math.max(level,b[1]);
    }
  }
  return {leaks,level};
}
export function commitRow(s,{us,w,f,counts}){
  const dt=us/1e6,born=[];
  for(let k=0;k<w[26];k++){
    const j=40+k*4;
    const i=add(s,f[j],f[j+1],f[j+2],0,-f[24],0);
    s.inv.place[i]=w[j+3];s.inv.origin[i]=0;s.stream[i]=s.streamId||1;
    born.push([s.x[i],s.y[i],s.z[i],0,s.v[i],0,s.inv.place[i],s.stream[i],s.id[i]]);
  }
  const inlet={created:s.created+w[26],cursor:w[22],remainder:w[21]/1e9,
    requestedMl:(Math.round((s.requestedMl||0)*1e9)+w[27])/1e9,
    unsent:(Math.round((s.unsent||0)*1e9)+w[28])/1e9,
    pour:s.pour&&!w[25],block:['','노즐 막힘','입자 한도 도달'][w[25]]||s.block};
  if(s.dose){
    inlet.dose={...s.dose,left:s.dose.left-w[27]};
    if(!inlet.dose.left)inlet.pour=false;
  }
  Object.assign(s,inlet);
  s.time=(Math.round(s.time*1e6)+us)/1e6;s.step++;
  s.compression=f[9];s.maxSpeed=f[8];
  s.inv.guideCounts=s.action?.guide?{inside:w[123],due:w[124],miss:w[125]}:null;
  s.inv.counts=counts;s.inv.transfer+=w[11];s.inv.returned+=w[12];
  for(let i=0;i<4;i++)for(let j=0;j<w[4+i];j++)s.inv.events.push([s.time,[-1,-2,1,2][i]]);
  while(s.inv.events.length&&s.inv.events[0][0]<s.time-.25)s.inv.events.shift();
  return {dt,born,inlet,us,iterations:w[37],peak:f[9],shift:f[35]};
}
export function retryLimit(us,count){
  if(count>2||us<2)throw RangeError('GPU 압축 보정 재시도 소진');
  return Math.floor(us/2);
}
export function restoreBoundary(saved,current,plan,error){
  if(!saved||saved.plan!==plan||!sameBatch(saved.key,current))return 0;
  const k=retryPrefix(error,saved.key.size);
  return saved.count>0&&saved.count<=k?saved.count:0;
}
