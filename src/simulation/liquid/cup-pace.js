// 묶음 예산만 제한한다. 각 하위 스텝은 갱신된 속도와 남은 시간을 다시 검사한다.
import {stepMicros} from './particles.js';

export function stepLimit(s,wall=0){
  const us=stepMicros(s,wall);
  // GPU가 한 스텝에서 쓸 수 있는 여덟 생성 슬롯 중 남은 노즐량 한 칸을 예약한다.
  return s.pour&&s.rate>0?Math.min(us,Math.floor(7*s.d**3*1e12/s.rate)):us;
}

export function stageBudget(s,budgetUs,wall=0){
  if(!Number.isInteger(budgetUs)||budgetUs<0)throw RangeError('묶음 시간 예산 오류');
  if(!budgetUs)return 0;
  const cap=stepLimit(s,wall);
  if(cap<1)throw RangeError('급수 시간 간격 부족');
  return Math.min(budgetUs,cap*16);
}
