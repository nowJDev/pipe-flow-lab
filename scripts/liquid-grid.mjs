// 양방향 급수와 복귀 검사의 기준 목록과 수량별 판정을 공유한다.
import {allNames} from '../src/simulation/liquid/vessels.js';
export const quantities=[.5,1,2,5,10,20,50,100,200,300];
export function grid(pattern=/.*/,amounts=quantities,ids=[0,1]){
  const names=Object.keys(allNames),jobs=[];
  for(const ml of amounts)for(const a of names)for(const b of names)
    if(pattern.test(a+'/'+b))for(const from of ids)jobs.push([a,b,from,ml]);
  if(!jobs.length||names.length!==28||new Set(jobs.map(String)).size!==jobs.length)throw Error('검사 조합 오류');
  return jobs;
}
export function account(jobs,rows){
  const todo=new Map(jobs.map(j=>[String(j),j])),seen=new Set(),counts={};
  for(const {a,b,from,ml,status} of rows){
    const key=String([a,b,from,ml]);
    if(seen.has(key))throw Error('중복 '+key);
    if(!todo.delete(key)||!status)throw Error('범위 또는 판정 오류 '+key);
    seen.add(key);counts[status]=(counts[status]??0)+1;
  }
  return {pending:[...todo.values()],counts};
}
export function grade(row){
  const {arrived,created,ml,supplied,late}=row;
  const arrival=supplied>0?arrived/supplied:null;
  const status=late?'error':row.status==='partial'&&arrival>=.99?'near':row.status;
  return {...row,status,generation:created/ml,arrival,recovery:created?arrived/created:null};
}
