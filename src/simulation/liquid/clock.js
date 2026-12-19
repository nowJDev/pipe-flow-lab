// 실제 재생 시간과 승인한 모의 시간, 처리하지 못한 예산을 분리한다.
export function clock(){
  let last,active=false,rate=1;
  return {
    activeS:0,targetS:0,acceptedS:0,pendingS:0,skippedS:0,
    accrue(now,running,speed,inFlight=false){
      if(active){
        const elapsed=Math.max(0,now-last)/1000;
        this.activeS+=elapsed;
        this.targetS+=elapsed*rate;
        this.pendingS+=elapsed*rate;
      }
      const limit=running||inFlight?.05:0;
      this.skippedS+=Math.max(0,this.pendingS-limit);
      this.pendingS=Math.min(limit,this.pendingS);
      last=now;active=running;rate=speed;
    },
    accept(dt){
      this.acceptedS+=dt;
      this.pendingS=Math.max(0,this.pendingS-dt);
    },
    stats(){
      const {activeS,targetS,acceptedS,pendingS,skippedS}=this;
      return {activeS,targetS,acceptedS,pendingS,skippedS,
        ratio:activeS?acceptedS/activeS:null,pace:targetS?acceptedS/targetS:null};
    }
  };
}
