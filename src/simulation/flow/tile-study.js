// 전역 직육면체를 만들기 전에 희소 주소와 타일별 소유권·메모리 예산을 검증한다.
import { estimateBuffers } from './policy.js';
import { planTiles, tileCandidates, tileDirectory, triangleTiles } from './block-plan.js';
import { buildBoundary, meshIndex } from './mesh-boundary.js';

const compare=(a,b)=>a[2]-b[2]||a[1]-b[1]||a[0]-b[0];
const key=(x,y,z)=>x+','+y+','+z;
const page=x=>Math.floor(x/8);

export { tileDirectory } from './block-plan.js';

const cap=768*2**20;
// 준비·해석·읽기 단계에 살아 있는 할당을 객체 식별자로 합산한다. 풀은 직접 반환 전까지 live에 둔다.
export function estimatePeak(oldPlan={},newPlan={},limits={}){
  let hostBytes=0,gpuBytes=0,peakBuffer=0,peakBinding=0;
  const phases={};
  for(const phase of ['prepare','solve','read']){
    const allocations=new Set([...(oldPlan.live??[]),...(newPlan.live??[]),...(newPlan[phase]??[])]);
    let host=0,gpu=0;
    for(const {space,bytes,binding=true,aggregate=false} of allocations){
      if(!['host','gpu'].includes(space)||!Number.isSafeInteger(bytes)||bytes<0)
        throw RangeError('격자 메모리 할당 오류');
      if(space==='host')host+=bytes;
      else{
        gpu+=bytes;
        if(!aggregate){
          peakBuffer=Math.max(peakBuffer,bytes);
          if(binding)peakBinding=Math.max(peakBinding,bytes);
        }
      }
    }
    if(!Number.isSafeInteger(host)||!Number.isSafeInteger(gpu))throw RangeError('격자 메모리 주소 오류');
    phases[phase]={host,gpu};
    hostBytes=Math.max(hostBytes,host);gpuBytes=Math.max(gpuBytes,gpu);
  }
  const reason=peakBuffer>(limits.maxBufferSize??Infinity)?'개별 버퍼 한도 초과':
    peakBinding>(limits.maxStorageBufferBindingSize??Infinity)?'저장 바인딩 한도 초과':
    hostBytes>Math.min(cap,limits.hostBudget??cap)?'호스트 메모리 예산 초과':
    gpuBytes>Math.min(cap,limits.gpuBudget??cap)?'GPU 메모리 예산 초과':null;
  return {hostBytes,gpuBytes,peakBuffer,peakBinding,phases,reason,fits:!reason};
}

export function estimatePlanBytes({levels,hostLive=0,gpuLive=0,sampleBytes=0,temporaryBytes=0,maxSteps=2128},limits={}) {
  const align=Math.max(32,limits.minUniformBufferOffsetAlignment??256);
  let hostBytes=hostLive+sampleBytes+temporaryBytes,gpuBytes=gpuLive,peakBuffer=0,peakBinding=0;
  for(const {d,slots,bytes=0,hits=0,rows=slots,exchangeBytes=0,stagingBytes=0} of levels) {
    if(![d,slots,bytes,hits,rows,exchangeBytes,stagingBytes,maxSteps,align,hostLive,gpuLive,sampleBytes,temporaryBytes].every(v=>Number.isSafeInteger(v)&&v>=0)
      ||!slots||d<16||d%16||rows>slots||19*slots>=0x80000000||slots+19*rows+3*hits>=0x80000000)
      throw RangeError('타일 분포 주소 한도 초과');
    const spec=estimateBuffers({size:slots,masked:true,loadLinks:hits,
      linkBytes:4*(slots+19*rows+3*hits),paramsBytes:maxSteps*(d/16)*align});
    const sizes=spec.sizes;
    peakBuffer=Math.max(peakBuffer,exchangeBytes,stagingBytes,...Object.values(sizes));
    peakBinding=Math.max(peakBinding,exchangeBytes,...Object.entries(sizes)
      .filter(([name])=>!['params','staging'].includes(name)).map(([,n])=>n));
    hostBytes+=spec.hostArrays+bytes+stagingBytes+2*exchangeBytes+47*slots+14*hits;
    gpuBytes+=spec.total+exchangeBytes+stagingBytes;
  }
  if(!Number.isSafeInteger(hostBytes)||!Number.isSafeInteger(gpuBytes)) throw RangeError('타일 메모리 주소 한도 초과');
  const reason=peakBuffer>(limits.maxBufferSize??Infinity)?'개별 버퍼 한도 초과':
    peakBinding>(limits.maxStorageBufferBindingSize??Infinity)?'저장 바인딩 한도 초과':
    hostBytes>Math.min(cap,limits.hostBudget??cap)?'호스트 메모리 예산 초과':
    gpuBytes>Math.min(cap,limits.gpuBudget??cap)?'GPU 메모리 예산 초과':null;
  return {hostBytes,gpuBytes,peakBuffer,peakBinding,fits:!reason,reason};
}

// 기존 loadMonitor가 최세밀 d와 하위 스텝으로 나누므로 각 원시 합을 그 단위에 맞춘다.
export function mergeLevelLoads(levels) {
  const maxD=levels.at(-1).grid.D, sum=Array(6).fill(0);
  for(const {grid,takeLoads} of levels) {
    if(!grid.ownsWalls) continue;
    const raw=takeLoads?.();
    if(raw?.length!==6||!raw.every(Number.isFinite)) throw Error('소유 레벨 벽 하중 누락');
    for(let i=0;i<6;i++) sum[i]+=raw[i]*(maxD/grid.D)**3;
  }
  return sum;
}

// 고체를 통과하는 교환 보간은 금지한다. 떨어진 부품은 각 소유 레벨에서 독립 복셀화한다.
export function planOwnedBlocks(root,parts,ownerD,{budget=cap,planEpoch=0,wakeD,focus,padding=5}={}) {
  const ids=new Set(parts.map(p=>p.id));
  if(root.D!==16||!ids.size||ids.size!==parts.length||Object.keys(ownerD).length!==ids.size||
      [...ids].some(id=>!Object.hasOwn(ownerD,id)||![128,256,512].includes(ownerD[id])))
    throw RangeError('벽 소유 레벨 또는 부품 ID 오류');
  const wallD=Math.max(...Object.values(ownerD));
  const maxD=wakeD??wallD;
  if(wakeD!==undefined) {
    if(wallD!==128||![256,512].includes(wakeD)) throw Error('후류 레벨 오류');
    // 풍하 방향 마지막 꼭짓점에서 0.25D 떨어진 축을 중심으로 2³ 타일을 확보한다.
    let tail=-Infinity;
    for(const {geometry} of parts) {
      const p=geometry.attributes.position;
      for(let i=0;i<p.count;i++) tail=Math.max(tail,root.basis.local(p.getX(i),p.getY(i),p.getZ(i))[0]);
    }
    const x0=Math.round((tail+.25)*wakeD/8)*8;
    const tiles=[];
    for(const z of [-8,0]) for(const y of [-8,0]) for(const x of [-8,0]) tiles.push([x+x0,y,z]);
    focus={d:wakeD,tiles,selected:tiles.length};
  }
  const grids=planTiles(root,parts,maxD,{budget:Math.min(cap,budget),planEpoch,ownerD,focus,padding});
  for(const g of grids) {
    const owned=parts.filter(p=>ownerD[p.id]===g.D);
    if(!owned.length) continue;
    const boundary=buildBoundary(meshIndex(owned),g);
    if(owned.some(p=>!boundary.hitsById[p.id])) throw Error('소유 레벨 벽 교점 누락');
    for(let k=0;k<g.size;k++) {
      if((g.solid[k]||boundary.offsets[k]!==boundary.offsets[k+1])&&!g.active[k])
        throw Error('벽과 격자 전이층 중첩');
    }
    g.ownsWalls=true;
  }
  return grids;
}

function rank(grid,previous,record,d,offset,protect=false) {
  if(!previous||previous.mode!==record.mode||previous.steps!==record.steps||previous.angle!==record.angle||
    previous.sampleVersion!==record.sampleVersion||previous.d>=record.d)
    throw Error('정련 표본 조건 불일치');
  const byId=new Map(previous.samples.map((p,i)=>[p.id,i]));
  const list=record.samples.map((p,i)=>({p,i})).sort((a,b)=>a.p.id<b.p.id?-1:a.p.id>b.p.id?1:0);
  const groups=new Map(),a=previous.rows[0],b=record.rows[0];
  if(byId.size!==previous.samples.length||list.some(({p},k)=>p.id===list[k-1]?.p.id)) throw Error('중복 정련 표본');
  for(const {p,i} of list) {
    const j=byId.get(p.id);
    const missing=j===undefined||!a.valid[j]||!b.valid[i];
    const area=p.areaD2;
    if(!(area>0&&Number.isFinite(area))) throw Error('정련 표본 면적 오류');
    const coord=grid.basis.local(...p.pointD.map((v,k)=>v+offset*p.normal[k]/d)).map(v=>8*page(v*d));
    const id=key(...coord);
    if(!groups.has(id)) groups.set(id,{coord,area:0,error:0,missing:false,risk:0,fallback:0,scarcity:0,normal:p.normal});
    const row=groups.get(id);
    if(missing) row.missing=true;
    else {
      const delta=Math.abs(b.values[i]-a.values[j]);
      if(!Number.isFinite(delta)) throw Error('정련 압력 차이 수치 오류');
      row.error+=area*delta;
      row.area+=area;
    }
    const fallback=Number.isFinite(b.fallbackRate?.[i])?b.fallbackRate[i]:0;
    const hits=grid.boundary?.hitsById?.[p.partId]??Infinity;
    const thin=hits<5||p.thicknessOverD*d<2;
    row.scarcity=Math.max(row.scarcity,1/(1+hits));
    row.fallback=Math.max(row.fallback,fallback,(grid.boundary?.fallbackById?.[p.partId]??0)/Math.max(1,hits));
    const turn=1-p.normal.reduce((sum,v,k)=>sum+v*row.normal[k],0);
    row.risk=Math.max(row.risk,Number(thin)+fallback+Number(a.order?.[j]!==b.order?.[i])+Math.max(0,turn));
  }
  const mandatory=[],optional=[];
  for(const row of groups.values()) {
    row.mean=row.area?row.error/row.area:null;
    if(row.missing) mandatory.push(row);
    else if(row.mean>.01||row.risk>1e-6||row.error>0||protect&&row.fallback>0) optional.push(row);
  }
  const tie=(a,b)=>compare(a.coord,b.coord);
  const result=mandatory.sort(tie);
  const queues=(protect?['error','mean','fallback','scarcity','risk']:['error','mean','risk']).map(k=>optional.slice().sort((a,b)=>a[k]-b[k]||tie(b,a)));
  const used=new Set();
  while(used.size<optional.length) for(const q of queues) {
    while(q.length&&used.has(q.at(-1))) q.pop();
    if(q.length) {
      const item=q.pop();
      used.add(item);
      result.push(item);
    }
  }
  return result;
}

// 필수 영역은 선택 타일 한도와 분리해 전체 격자·전이층 메모리 검사에 포함한다.
export function missingWalls(grid,d) {
  const parts=grid.boundary.tree.parts.filter(p=>grid.boundary.hitsById[p.id]===0);
  return {d,missingIds:parts.map(p=>p.id).sort(),required:triangleTiles(grid,d,parts,5),selected:0,tiles:[]};
}

// 벽 소유권과 필수 타일을 고정한 채 선택 영역만 절반, 그다음 0개로 제한한다.
export function reduceOptionalTiles(plan,error){
  if(!plan?.selected||error.code!=='grid-budget')return null;
  const attempts=plan.budgetAttempts??[];
  const selected=Math.floor(plan.selected/2);
  return {...plan,selected,budgetAttempts:[...attempts,{selected:plan.selected,reason:error.message}]};
}

export function errorFocus(grid,previous,record,limit=32,d=record.d*2,protect=false) {
  if(!Number.isInteger(limit)||limit<0) throw Error('정련 타일 상한 오류');
  const sorted=rank(grid,previous,record,d,12,protect);
  const cells=sorted.map(r=>r.coord),tiles=cells.slice(0,limit);
  const plan={d,candidates:cells.length,selected:tiles.length,tiles,reserve:cells.slice(limit)};
  if(!protect)return plan;
  const missing=missingWalls(grid,d);
  const required=new Map(missing.required.map(p=>[key(...p),p]));
  for(const cell of rank(grid,previous,record,d,0,true)) {
    if(!cell.missing)break;
    required.set(key(...cell.coord),cell.coord);
  }
  return {...plan,missingIds:missing.missingIds,required:[...required.values()].sort(compare)};

}

function inspectTiles(grid,record,maxD,selected,limits) {
  const parts=grid.boundary.tree.parts;
  const owners=Object.fromEntries(parts.map(p=>[p.id,128]));
  const extra=grid.extraTiles??[];
  const masks=[{d:128,selected:extra.length,tiles:extra}];
  const padded=new Map();
  // 여덟 셀 타일 바깥으로 각 방향 한 타일을 확보해 벽 복원 이웃을 보장한다.
  for(const {coord:[x,y,z]} of selected) {
    for(let k=z-8;k<=z+8;k+=8) for(let j=y-8;j<=y+8;j+=8) for(let i=x-8;i<=x+8;i+=8)
      padded.set(key(i,j,k),[i,j,k]);
  }
  masks.push({d:maxD,selected:padded.size,tiles:[...padded.values()]});
  const layout=tileCandidates(grid,parts,maxD,masks,owners,true);
  const levels=[{d:16,slots:96*16**3,rows:2*96*128}];
  const dirs=[];
  let hostPlanBytes=92*levels[0].slots;
  for(const {d,tiles,a,b} of layout) {
    const dir=tileDirectory(tiles);
    hostPlanBytes+=92*b.reduce((n,v,i)=>n*(v-a[i]+4),1);
    dirs.unshift({d,dir});
    const ghosts=dir.slots-dir.interior;
    const hits=d===128?(grid.boundary.q?.length??0):0;
    levels.push({d,tiles:tiles.length,slots:dir.slots,bytes:dir.bytes,ghosts,hits,
      exchangeBytes:4*(dir.slots+ghosts+tiles.length*64*6)});
  }
  const allocation=estimatePlanBytes({levels},limits);
  const levelAreas={},byPart={};
  for(const {pointD,areaD2,partId} of record.samples) {
    const pos=grid.basis.local(...pointD);
    const match=dirs.find(({d,dir})=>{
      const k=dir.lookup(...pos.map(v=>Math.floor(v*d)));
      return k>=0&&k<dir.interior;
    });
    const d=match?.d??16;
    levelAreas[d]=(levelAreas[d]??0)+areaD2;
    const part=byPart[partId]??={};
    part[d]=(part[d]??0)+areaD2;
  }
  return {levels,allocation,hostPlanBytes,levelAreas,byPart};
}

// 연결된 벽을 절단한 후보는 계획 정보만 반환한다. 실제 다중 벽 계산은 planOwnedBlocks로 검사한다.
export function studyRefinement(grid,previous,record,{maxD=256,limit=32,limits={}}={}) {
  if(![256,512].includes(maxD)||previous?.d!==64||record?.d!==128||record.mode!=='wall'||
    !Number.isInteger(limit)||limit<1||limit>512) throw Error('상세 벽 정련 조건 오류');
  const sorted=rank(grid,previous,record,maxD,0);
  const required=sorted.filter(x=>x.missing).length;
  const base={maxD,required,candidates:sorted.length,status:'incomparable',kind:'plan',selected:0};
  if(!sorted.length) return {...base,reason:'정련 후보 없음'};
  if(required>limit) return {...base,reason:'필수 결측 진단 타일 예산 초과'};
  const n=Math.min(sorted.length,limit);
  let lo=0,hi=n,accepted,rejected;
  // 순위 접두 집합과 전이층을 함께 평가한다. 접두 길이에 따라 타일 집합은 단조 증가한다.
  while(lo<hi) {
    const mid=hi===n&&!rejected?n:Math.ceil((hi+lo)/2);
    const proposal=inspectTiles(grid,record,maxD,sorted.slice(0,mid),limits);
    if(proposal.allocation.fits&&proposal.hostPlanBytes<=Math.min(cap,limits.hostBudget??cap)) {
      accepted=proposal;
      lo=mid;
    } else {
      rejected=proposal;
      hi=mid-1;
    }
  }
  if(!accepted||lo<required) return {...base,...rejected,reason:rejected.allocation.reason??'호스트 메모리 예산 초과'};
  return {...base,...accepted,selected:lo,tiles:sorted.slice(0,lo).map(t=>t.coord),
    excluded:{limit:sorted.length-n,budget:n-lo},reason:'연결 벽을 통과하는 전이층 검증 필요'};
}


// 실제 타일 위치를 정렬해 생성 순서와 작업 세대에 독립적인 배치 식별자를 만든다.
export function wallPlanId(grids){
  return grids.map(g=>{
    const tiles=(g.tiles??[]).map(t=>t.coord).sort(compare);
    let hash=2166136261;
    for(const tile of tiles)for(const x of tile)hash=Math.imul(hash^x,16777619);
    return [g.D,g.size,tiles.length,hash>>>0].join('.');
  }).join('/');
}

// vehicle-details.js의 표시용 세부 메시와 models.js가 만드는 해석 외피를 구분한다.
export function displayOnlyParts(id){
  if(id==='car')return ['유리와 몰딩','휠 내부','등화'];
  if(id==='plane')return ['조종석·객실 창','비상구','흡입구 립과 덕트 내부','팬 블레이드','스피너'];
  return [];
}

// 부품별 오차 적분과 최대 편차를 따로 선택한다. 접촉 가능 부품은 같은 격자에서 합집합을 복셀화한다.
export function wallOwners(grid,parts,previous,record,maxD){
  if(previous?.d!==64||record?.d!==128||![256,512].includes(maxD)||previous.steps!==record.steps||
     previous.angle!==record.angle||previous.sampleVersion!==record.sampleVersion)
    throw Error('벽 정련 예비 해 조건 불일치');
  const index=new Map(previous.samples.map((p,i)=>[p.id,i]));
  const a=previous.rows[0],b=record.rows[0],byPart={};
  const normals=new Map();
  for(const [i,p] of record.samples.entries()){
    const j=index.get(p.id);
    const r=byPart[p.partId]??={absolute:0,peak:0,area:0,missing:0,curvature:0,turn:0,fallback:0};
    if(j==null||!a.valid[j]||!b.valid[i])r.missing++;
    else{
      const delta=Math.abs(b.values[i]-a.values[j]);
      if(!Number.isFinite(delta)||!(p.areaD2>0))throw Error('벽 정련 오차 수치 오류');
      r.absolute+=delta*p.areaD2;
      r.area+=p.areaD2;
      r.peak=Math.max(r.peak,delta);
    }
    r.curvature=Math.max(r.curvature,p.curvature??0);
    const cell=p.partId+'/'+p.side+'/'+grid.basis.local(...p.pointD).map(x=>page(x*maxD));
    const normal=normals.get(cell)??p.normal;
    normals.set(cell,normal);
    r.turn=Math.max(r.turn,1-normal.reduce((s,v,k)=>s+v*p.normal[k],0));
    if(Number.isFinite(b.fallbackRate?.[i]))r.fallback=Math.max(r.fallback,b.fallbackRate[i]);
  }
  const ids=Object.keys(byPart).sort();
  const selected=new Set(ids.filter(id=>byPart[id].missing));
  for(const id of ids){
    const r=byPart[id];
    r.mae=r.area?r.absolute/r.area:null;
  }
  const ranking={};
  for(const key of ['absolute','peak','missing','curvature','turn','fallback']){
    ranking[key]=ids.slice().sort((x,y)=>byPart[y][key]-byPart[x][key]);
    const first=ranking[key][0];
    if(byPart[first]?.[key]>0)selected.add(first);
  }
  if(!selected.size)throw Error('정련할 벽면 오차 없음');
  // 전이층이 벽을 통과할 수 있으면 연결된 외피 전체를 승격한다. 최종 검사는 planOwnedBlocks에서 한다.
  const bounds=parts.map(({id,geometry})=>{
    geometry.computeBoundingBox();
    return {id,box:geometry.boundingBox.clone().expandByScalar(5/128)};
  });
  let count;
  do{
    count=selected.size;
    for(const {id,box} of bounds)if(!selected.has(id)&&bounds.some(p=>selected.has(p.id)&&box.intersectsBox(p.box)))selected.add(id);
  }while(count!==selected.size);
  const owners=Object.fromEntries(parts.map(({id})=>[id,selected.has(id)?maxD:128]));
  return {byPart,owners,ranking};
}

// 후류와 구별하여 표본별 실제 벽 소유 레벨을 점검한다.
export function auditWallOwners(rows,owners,epoch){
  const seen=new Set(),parts=new Set(),area={};
  for(const {sampleId,partId,localD,ownerLevel,areaD2,planEpoch} of rows){
    if(sampleId==null||seen.has(sampleId)||!Object.hasOwn(owners,partId)||localD!==owners[partId]||
        planEpoch!==epoch||!Number.isInteger(ownerLevel)||16*2**ownerLevel!==localD||
        !(areaD2>0&&Number.isFinite(areaD2)))throw Error('벽 표본 소유권 불일치');
    seen.add(sampleId);parts.add(partId);
    area[localD]=(area[localD]??0)+areaD2;
  }
  if(!seen.size||parts.size!==Object.keys(owners).length)throw Error('벽 표본 소유 누락');
  return area;
}

// 계면 수지는 바깥 16셀 기준으로 환산된 질량과 운동량의 최대 잔차를 사용한다.
export function acceptRefinement(previous,candidate){
  const peak=rows=>rows?.length&&rows.every(r=>r.remaining?.length===4&&r.remaining.every(Number.isFinite))?
    Math.max(...rows.flatMap(r=>r.remaining.map(Math.abs))):NaN;
  return !!previous&&candidate.stable&&candidate.wallStatus==='pass'&&
    [previous.mae,candidate.mae,previous.coverage,candidate.coverage,
      previous.Cd,candidate.Cd,previous.Cl,candidate.Cl].every(Number.isFinite)&&
    candidate.mae<=.01&&candidate.mae<=previous.mae&&candidate.coverage>=Math.max(.95,previous.coverage)&&
    Math.abs(candidate.Cd-previous.Cd)<=Math.max(.001,.01*Math.abs(candidate.Cd))&&
    Math.abs(candidate.Cl-previous.Cl)<=.0005&&peak(candidate.interfaceBalance)<=peak(previous.interfaceBalance);
}
