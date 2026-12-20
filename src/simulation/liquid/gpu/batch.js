// 묶음의 입력과 GPU 승인 기록을 정수 시간·체적 단위로 교환한다.
import {add} from '../particles.js';
import {sweep} from '../boundaries.js';
export function inletState(s,budgetUs,spots,limit=4166,words=new Uint32Array(128+2*spots.length)){
  const f=new Float32Array(words.buffer,words.byteOffset,words.length);
  words.fill(0,0,128);
  const rate=s.pour?s.rate:0;
  if(!Number.isInteger(rate)||rate<0||rate>100||spots.length>256)throw Error('급수 설정 범위 초과');
  words.set([s.n,budgetUs,0,rate,Math.round(s.unit*1e9),Math.round(s.remainder*1e9),s.cursor||0,spots.length],16);
  f[24]=rate*1e-6/(Math.PI*.008**2);
  words[29]=limit;
  f[31]=s.maxSpeed||0;
  for(let i=0;i<spots.length;i++)f.set(spots[i],128+2*i);
  return words;
}
// 승인된 묶음의 호스트 고정 비용과 스텝당 대기 시간을 따로 관찰한다.
export function dispatchCount(cap,budgetUs,previousUs){
  const step=previousUs>0?Math.min(4166,.8*previousUs):650;
  return Math.max(1,Math.min(cap,Math.ceil(budgetUs/step)));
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
  return ['jobId','epoch','batchId','baseStep','throughSeq','configRevision'].every(k=>a[k]===b[k]);
}
export function verifyCommit(key,current,rows){
  if(!sameBatch(key,current))throw Error('취소된 GPU 묶음');
  if(!Number.isInteger(rows)||rows<1||rows>key.size)throw RangeError('승인 길이 불일치');
  return key.baseStep+rows;
}
export function verifyBatch(rows,budgetUs){
  let used=0;
  for(const [prefix,{us,flags,n,sum}] of rows.entries()){
    if(flags||!Number.isInteger(us)||us<1||sum!==n){
      const {w=[],f=[]}=rows[prefix];
      const failure={prefix,flags,us,n,sum,iterations:w[37],compression:f[36],shift:f[35],speed:f[8],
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
export function decodeBatch(raw,stride,size,s,budgetUs){
  const rows=[];
  for(let k=0;k<size;k++){
    const w=new Uint32Array(raw,k*stride,stride/4),f=new Float32Array(raw,k*stride,stride/4);
    if(!w[18]&&!w[10])break;
    const counts=Array.from(w.subarray(0,4));
    rows.push({w,f,us:w[18],n:w[16],flags:w[10]|| (w[14]>1024?3:0),counts,sum:counts.reduce((a,b)=>a+b,0)});
  }
  const used=verifyBatch(rows,budgetUs);
  let rem=Math.round(s.remainder*1e9),n=s.n,left=budgetUs;
  for(const {w,us} of rows){
    if(s.indirect&&(w[80]!==Math.ceil(w[16]/64)||w[81]!==1||w[82]!==1))
      throw RangeError('GPU 간접 작업 수 불일치');
    left-=us;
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
  let leaks=0,level=0;
  const a=[0,0,0],b=[0,0,0];
  for(const [k,{n}] of rows.entries()){
    const frame=new Float32Array(raw,k*stride,stride/4);
    level=0;
    for(let i=0;i<n;i++){
      const j=s.capacity*4+i*16;
      for(let k=0;k<3;k++){a[k]=frame[4*i+k];b[k]=frame[j+k];}
      for(const c of s.cups)if(crossesWall(c,a,b)){leaks++;break;}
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
  Object.assign(s,inlet);
  s.time=(Math.round(s.time*1e6)+us)/1e6;s.step++;
  s.compression=f[9];s.maxSpeed=f[8];
  s.inv.counts=counts;s.inv.transfer+=w[11];s.inv.returned+=w[12];
  for(let i=0;i<4;i++)for(let j=0;j<w[4+i];j++)s.inv.events.push([s.time,[-1,-2,1,2][i]]);
  while(s.inv.events.length&&s.inv.events[0][0]<s.time-.25)s.inv.events.shift();
  return {dt,born,inlet};
}
export function retryLimit(us,count){
  if(count>2||us<2)throw RangeError('GPU 압축 보정 재시도 소진');
  return Math.floor(us/2);
}
