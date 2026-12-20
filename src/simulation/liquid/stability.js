// 승인된 계산 구간만 예측에 쓰고 반려된 행의 원인과 복구 범위를 구분한다.
export function settleLimit(s,us,stationary){
  return stationary&&s.n&&!s.action&&!s.pour&&s.settleCap!==false?
    Math.min(us,Math.floor(160000*s.d+1e-8)):us;
}
export function diagnostic(word,n,sum){
  if(word)return {slot:0xffffff-(word>>>4),mask:word&15,cause:'particle'};
  return {slot:null,mask:0,cause:n!==sum?'inventory':'solver'};
}
export function retryPrefix(e,count){
  return [5,7,8].includes(e.failure?.flags)&&e.prefix>0&&e.prefix<count?e.prefix:0;
}
export function observation(a,b,duration){
  if(!a||!b||a.jobId!==b.jobId||a.epoch!==b.epoch)return 'changed';
  if(b.error||b.totals?.residual||b.totals?.leaks||b.time<a.time)return 'failed';
  return b.time-a.time>=duration-1e-9?'complete':'pending';
}
export function stepAdvisor(){
  let key,history=[],rejected=0;
  const levels=[4,6,8,12,16];
  return {
    begin(next){if(next!==key){history=[];rejected=0;key=next;}},
    accept(rows){history=history.concat(rows).slice(-8);rejected=0;},
    reject(flag){if(flag===8)rejected++;},
    plan(limit){
      const last=history.at(-1);
      const peak=Math.max(4,...history.map(r=>r.iterations||4));
      const level=levels.findIndex(x=>x>=peak);
      const extend=levels[Math.min(4,level+rejected)];
      const danger=last&&(last.peak>=.018||last.shift>=.045);
      // 예산을 소진한 꼬리 행은 안전 한도를 뜻하지 않는다. 제안만 제한하고 이후 CFL·벽 검사를 그대로 둔다.
      const reference=Math.max(...history.map(r=>r.us||0));
      const proposed=danger?Math.floor(last.us*.8):Math.ceil(reference*1.1);
      const us=last?Math.min(limit,Math.max(100,proposed)):limit;
      return {us,extend:extend>4?extend:false};
    }
  };
}
