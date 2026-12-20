// 승인 전 작업본에만 정수 체적을 적분하고 원판 후보 순서대로 입자를 생성한다.
fn word(i:u32)->u32{return atomicLoad(&stats[i]);}
fn number(i:u32)->f32{return bitcast<f32>(word(i));}
fn put(i:u32,v:u32){atomicStore(&stats[i],v);}
// 묶음 첫 스텝은 승인된 이전 셀을 공유하지 않으므로 병렬로 노즐 주변을 수집한다.
// 다음 스텝은 finish가 같은 반경으로 수집한 인덱스를 쓴다. 257개부터는 전수 검사한다.
var<workgroup> sampleCount:atomic<u32>;
var<workgroup> sampleIndex:array<u32,256>;
var<workgroup> eligibility:array<u32,512>;
var<workgroup> requestedBirths:u32;
fn inletPosition(spot:u32,rem:u32)->vec3f{
  let j=128u+2u*spot;
  let dt=f32(word(18u))*1e-6;
  let lag=clamp(dt-f32(rem-word(20u))*1e-9/f32(word(19u)),0.,dt);
  return vec3f(cfg.tap.x+number(j),cfg.tap.y-.006+number(24u)*lag,cfg.cups[0].speed.w+number(j+1u));
}
fn inletChoices(lane:u32,births:u32){
  let n=word(16u);
  let d=cfg.fluid.y;
  let first=word(30u)==1u;
  if(first){
    let center=vec3f(cfg.tap.x,cfg.tap.y-.006,cfg.cups[0].speed.w);
    for(var k=lane;k<n;k+=64u){
      if(distance(dst[k].p.xyz,center)<.009+d){
        let slot=atomicAdd(&sampleCount,1u);
        if(slot<256u){sampleIndex[slot]=k;}
      }
    }
  }
  workgroupBarrier();
  let nearby=select(word(75u),atomicLoad(&sampleCount),first);
  let full=nearby>256u;
  let existing=select(nearby,n,full);
  let spots=word(23u);
  for(var pos=lane;pos<spots*births;pos+=64u){
    let p=inletPosition(pos%spots,word(21u)+word(27u)-(pos/spots)*word(20u));
    let a=field(0u,p);
    let b=field(1u,p);
    let wall=min(a.x,b.x);
    var status=select(select(0u,2u,b.y>.5),1u,a.y>.5);
    if(abs(wall-.5*d)<.00035){status=4u;}
    else if(wall<.5*d){status=3u;}
    else{
      for(var k=0u;k<existing;k++){
        var index=k;
        if(!full){
          if(first){index=sampleIndex[k];}
          else{index=word(256u+k);}
        }
        let dp=dst[index].p.xyz-p;
        if(dot(dp,dp)<.72*d*d){status=3u;break;}
      }
    }
    eligibility[pos]=status;
  }
}
// 같은 스텝 안에서 먼저 생긴 입자만 순번대로 추가 검사한다.
fn emitInlet(){
  let unit=word(20u);
  let speed=number(24u);
  var rem=word(21u)+word(27u);
  var cursor=word(22u);
  var n=word(16u);
  var born=0u;
  let d=cfg.fluid.y;
  let spots=word(23u);
  while(rem>=unit){
    var ok=false;
    if(n<arrayLength(&dst)){
      for(var t=0u;t<spots;t++){
        let spot=cursor%spots;
        cursor++;
        let place=eligibility[born*spots+spot];
        if(place==4u){put(10u,2u);return;}
        if(place==3u){continue;}
        let p=inletPosition(spot,rem);
        var free=true;
        for(var k=0u;k<born;k++){
          let at=40u+4u*k;
          let dp=vec3f(number(at),number(at+1u),number(at+2u))-p;
          if(dot(dp,dp)<.72*d*d){free=false;break;}
        }
        if(!free){continue;}
        dst[n]=Point(vec4f(p,1.),vec4f(0.,-speed,0.,0.),vec4f(0.,0.,f32(524288u+word(107u)*1048576u),0.),vec4f(0.,0.,0.,f32(place)));
        put(107u,1u);
        let at=40u+4u*born;
        put(at,bitcast<u32>(p.x));put(at+1u,bitcast<u32>(p.y));put(at+2u,bitcast<u32>(p.z));put(at+3u,place);
        born++;n++;rem-=unit;ok=true;
        break;
      }
    }
    if(!ok){
      put(25u,select(1u,2u,n>=arrayLength(&dst)));
      put(19u,0u);
      put(28u,(rem/unit)*unit);
      rem%=unit;
      break;
    }
  }
  put(21u,rem);put(22u,cursor);put(16u,n);put(26u,born);
}
// 앞 스텝의 최댓값은 별도 디스패치가 끝난 뒤에만 읽는다.
fn startStep(){
  // 이전 행에 실패가 있으면 다음 작업은 빈 디스패치로 남긴다.
  if(word(30u)>0u){
    if(word(10u)!=0u||word(14u)>1024u||word(0u)+word(1u)+word(2u)+word(3u)!=word(16u)){
      put(18u,0u);put(80u,0u);return;
    }
    put(31u,word(8u));
  }
  if(word(104u)>0u&&word(102u)==0u&&word(103u)==0u){put(19u,0u);}
  let v=max(number(31u),select(0.,number(24u),word(19u)>0u));
  let dx=.25*cfg.fluid.y;
  let bound=min(dx/max(v,1e-8),sqrt(dx/max(abs(cfg.tap.z),1e-8)));
  var cap=min(word(29u),u32(floor(min(bound,.004166666)*1e6)));
  // 2.5 mm 급수도 생성 기록이 넘치지 않게 한 스텝의 최대 생성 수를 제한한다.
  if(word(19u)>0u){
    let reserved=max(word(20u),word(21u)+1u);
    let total=9u*word(20u);
    cap=min(cap,(total-min(total,reserved))/(word(19u)*1000u));
  }
  let left=word(17u);
  // 마지막에 수 µs만 남으면 위치 차분 속도가 불안정해진다. 남은 두 스텝에 나눈다.
  let us=select(min(cap,left),left/2u,left>cap&&left<2u*cap);
  put(123u,0u);put(124u,0u);put(125u,0u);
  put(109u,0u);put(101u,0u);put(75u,word(13u));
  for(var j=0u;j<16u;j++){put(j,0u);}
  put(18u,us);put(17u,word(17u)-us);
  put(30u,word(30u)+1u);
  if(us==0u&&word(17u)>0u){put(10u,4u);}
  // 필수 보정은 종료 판정 직전까지 고정 명령으로 실행한다.
  put(35u,0u);put(36u,0u);put(37u,word(99u));put(72u,0u);
  // 단일 구축 연결 목록은 별도 markList 디스패치를 거치지 않는다.
  put(39u,0u);
  put(83u,word(21u));put(84u,word(16u));put(85u,word(19u));
  var inc=word(19u)*us*1000u;
  let low=word(102u);
  let high=word(103u);
  put(105u,low);put(106u,high);
  if(word(104u)>0u){
    if(high==0u){inc=min(inc,low);}
    put(103u,high-select(0u,1u,low<inc));
    put(102u,low-inc);
  }
  put(27u,inc);put(26u,0u);put(28u,0u);
  if(inc>0u){
    let due=(word(21u)+inc)/word(20u);
    if(due>8u||word(23u)>64u){put(10u,3u);return;}
    requestedBirths=due;
    if(due==0u){put(21u,word(21u)+inc);}
  }
}
@compute @workgroup_size(64)
fn selectDt(@builtin(local_invocation_index) lane:u32){
  if(lane==0u){startStep();}
  let births=workgroupUniformLoad(&requestedBirths);
  if(births>0u){
    storageBarrier();
    inletChoices(lane,births);
    workgroupBarrier();
    storageBarrier();
    if(lane==0u){emitInlet();}
  }
  if(lane!=0u){return;}
  let us=word(18u);
  put(80u,select(0u,(word(16u)+63u)/64u,us>0u));put(81u,1u);put(82u,1u);
  let append=word(92u)!=0u&&word(26u)>0u&&word(76u)!=0u;
  let reuse=word(79u)!=0u&&word(30u)>1u&&(word(26u)==0u||append);
  put(38u,select(1u,0u,reuse));
}
fn particleCount()->u32 {
  if(cfg.tap.w>0.){return select(0u,word(16u),word(18u)>0u);}
  return u32(cfg.fluid.x);
}
fn interval()->f32 {
  if(cfg.tap.w>0.){return f32(word(18u))*1e-6;}
  return cfg.fluid.z;
}
fn settled()->bool{return cfg.tap.w>0.&&word(72u)!=0u;}
fn refresh()->bool{return !settled()&&(!listed()||word(38u)!=0u);}
@compute @workgroup_size(256)
fn clearGrid(@builtin(global_invocation_id) tid:vec3u){
  if(refresh()&&tid.x<arrayLength(&offsets)){atomicStore(&offsets[tid.x],0u);}
}
@compute @workgroup_size(1)
fn markList(){
  if(refresh()){put(39u,word(39u)+1u);}
  put(38u,0u);
}
fn displacement(i:u32,p:vec3f){
  let idx=2u*arrayLength(&src)+4u*i;
  let base=vec3f(bitcast<f32>(order[idx]),bitcast<f32>(order[idx+1u]),bitcast<f32>(order[idx+2u]));
  if(!(distance(p,base)<.199*cfg.fluid.y)){
    put(38u,1u);
    if(word(73u)!=0u){atomicMax(&stats[10],7u);}
  }
}
// 동일 반복의 모든 투영과 밀도 축약이 끝난 시점에 전체 입자의 다음 반복을 결정한다.
@compute @workgroup_size(1)
fn decide(){
  if(settled()){return;}
  let iteration=word(37u);
  let e=number(36u);
  let d=number(35u);
  let minimum=select(1u,2u,word(19u)>0u||word(97u)!=0u);
  if(particleCount()==0u||(iteration>=minimum&&e<.0005&&d<=.01)||(iteration>=4u&&e<=.02&&d<=.05)){
    put(72u,1u);
  }else{
    if(iteration==4u||iteration==6u||iteration==8u||iteration==12u||iteration==16u){
      let score=max(e/.02,d/.05);
      let progress=iteration==4u||score<number(78u);
      put(78u,bitcast<u32>(score));
      // 최종 16회 정밀 보정은 순간적인 잔차 반등이 있어도 상한까지 검사한다.
      let cap=word(74u);
      if((!progress&&cap<16u)||iteration>=cap){
        if(word(10u)==0u){put(10u,select(5u,8u,progress&&iteration<16u));}
        put(72u,1u);
        return;
      }
    }
    put(37u,iteration+1u);put(35u,0u);put(36u,0u);
  }
}
// finish의 전역 원자 축약 이후 임시 승인 길이와 최초 거절 위치를 보존한다.
@compute @workgroup_size(1)
fn certify(){
  if(word(18u)==0u||word(87u)!=0u){return;}
  let used=word(18u);
  let n=word(16u);
  // finish의 모든 레인이 끝나고 다음 단계가 덮어쓰기 전 최소 슬롯 한 개를 읽는다.
  if(word(108u)!=0u&&word(101u)!=0u){
    let i=0xffffffu-(word(101u)>>4u);
    if(i<n&&i<arrayLength(&src)){
      let a=src[i];
      put(109u,1u);
      for(var axis=0u;axis<3u;axis++){
        put(110u+axis,bitcast<u32>(a.p[axis]));
        put(113u+axis,bitcast<u32>(a.v[axis]));
        put(117u+axis,bitcast<u32>(dst[i].normal[axis]));
      }
      put(116u,bitcast<u32>(a.p.w));put(120u,u32(a.wall.w));
      if((word(101u)&2u)==0u){
        put(121u,bitcast<u32>(field(0u,a.p.xyz).x));
        put(122u,bitcast<u32>(field(1u,a.p.xyz).x));
      }
    }
  }
  let request=word(85u)*used*1000u;
  let expected=select(request,min(request,word(105u)),word(104u)>0u&&word(106u)==0u);
  let ok=word(0u)+word(1u)+word(2u)+word(3u)==n&&n==word(84u)+word(26u)
    &&word(27u)==expected&&word(21u)<word(20u)
    &&word(83u)+word(27u)==word(26u)*word(20u)+word(28u)+word(21u);
  if(word(10u)==0u&&!ok){put(10u,1u);}
  if(word(10u)!=0u||word(14u)>1024u){put(87u,word(30u));return;}
  put(86u,word(86u)+1u);put(88u,word(88u)+used);
  put(89u,max(word(89u),word(9u)));put(90u,max(word(90u),word(35u)));
}
