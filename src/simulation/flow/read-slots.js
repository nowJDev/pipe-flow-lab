// 비동기 읽기 버퍼를 작업·배치·스텝에 귀속하고 제출 순서대로 검사 결과를 반영한다.
export function readSlots(jobId,planEpoch,doubleRead=false) {
  const slots=Array(doubleRead?2:1).fill(null),waiting=[];
  let failure,previous=Promise.resolve();
  function pump() {
    while(waiting.length) {
      const {step,display,resolve,reject}=waiting[0];
      if(failure) reject(Error(failure));
      else {
        // 전체 장과 계면 복사는 큰 첫 슬롯만 사용한다.
        const index=display?(slots[0]?-1:0):slots.indexOf(null);
        if(index<0) return;
        const ticket={index,jobId,planEpoch,step,previous};
        previous=new Promise(done=>{ticket.done=done;});
        slots[index]=ticket;
        resolve(ticket);
      }
      waiting.shift();
    }
  }
  function assert(ticket) {
    if(failure) throw Error(failure);
    if(slots[ticket.index]!==ticket) throw Error('만료된 격자 읽기');
  }
  return {
    acquire(step,display) {
      return new Promise((resolve,reject)=>{
        waiting.push({step,display,resolve,reject});
        pump();
      });
    },
    assert,
    release(ticket) {
      assert(ticket);
      slots[ticket.index]=null;
      ticket.done();
      pump();
    },
    cancel(reason='격자 읽기 취소') {
      failure??=reason;
      for(const ticket of slots) ticket?.done();
      pump();
    },
  };
}
