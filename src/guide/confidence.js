// 현재 작업의 진행·범위·비교 결과를 각각 판정하고 화면과 진단 파일에서 공유한다.
import {evidenceRecord} from './record.js';
const labels={pass:'통과',fail:'미달',unknown:'미측정',running:'진행 중',paused:'일시정지',
  cancelled:'중단',incomparable:'비교 불가',error:'오류',na:'해당 없음',diagnostic:'참고',partial:'일부 결측'};
const measured=v=>Number.isFinite(v)?v:null;
const percent=v=>Number.isFinite(v)?v*100:null;
const verdict=b=>b==null?'unknown':b?'pass':'fail';

export function assess(s,context={}){
  const {jobId,channel,conditionKey}=s,revision=s.planEpoch??s.revision??s.epoch??0;
  if(s.origin&&s.origin!=='current'||context.generation!=null&&context.generation!==(s.generation??s.epoch))return null;
  if(context.jobId!=null&&context.jobId!==jobId||context.revision!=null&&context.revision!==revision||
     context.conditionKey!=null&&context.conditionKey!==conditionKey)return null;
  const axes=[];
  function add(id,title,status,value,unit='',limit=null,reason='',sampleCount=null){
    if(value!=null&&!Number.isFinite(value)){status='unknown';reason='비유한 값';}
    axes.push({id,title,status:labels[status]?status:'unknown',value:measured(value),unit,limit,reason:reason||'',sampleCount});
  }
  if(s.error)add('solve','계산','error',null,'',null,s.error);
  else if(s.initializing)add('solve','장치 준비','running',null);
  else if(channel==='flow'){
    const d=s.diagnostics??{},v=d.vertex??d,row=d.rows?.at(-1);
    const w=d.rejection?{mode:'wall',status:'incomparable',reason:d.rejection}:d.surfaceStudy;
    const solved=s.status==='converged';
    add('solve',solved?'수렴':'유동 해석',solved?'pass':s.status==='limit'?'fail':'running',
      s.residual,'',null,Number.isFinite(s.fluxImbalance)?'유량 차이 '+percent(s.fluxImbalance).toFixed(3)+'%':'');
    if(v.exposed!==0&&Number.isFinite(v.coverage))
      add('vertices','유효 정점',v.coverage<1?'partial':'pass',percent(v.coverage),'%',null,
        Number.isFinite(v.valid)&&v.exposed?v.valid+' / '+v.exposed+'개':'',v.exposed);
    if(d.unresolvedIds)add('links','부품 교점',d.unresolvedIds.length?'partial':'pass',d.unresolvedIds.length,'개 누락',0,
      d.unresolvedIds.length?'교점 없음 · '+d.unresolvedIds.join(', '):'');
    if(d.boundaryLinks>0&&Number.isFinite(d.fallbackLinks))
      add('fallback','중간점 대체율','diagnostic',100*d.fallbackLinks/d.boundaryLinks,'%',null,
        d.fallbackLinks+' / '+d.boundaryLinks+'개',d.boundaryLinks);
    if(w)add('area','공통 면적',w.status==='incomparable'?'incomparable':'diagnostic',
      percent(w.coverage),'%','전체 ≥95%, 부품별 ≥90%',w.reason);
    const wall=w?.mode==='wall'?w:null;
    add('wall','벽면 Cp 차이',wall?.status,wall?.mae,'','MAE ≤0.01',wall?.reason||d.rejection||
      (!wall?'동일 조건의 벽면 격자 쌍이 필요합니다.':''));
    add('loads','격자 간 하중',d.rejection?'incomparable':row?.loadStatus,row?.deltaCd,' ΔCd',
      '|ΔCd| ≤ max(0.001, 0.01 × |Cd|), |ΔCl| ≤ 0.0005',
      Number.isFinite(row?.deltaCl)?'ΔCl '+row.deltaCl.toPrecision(4):'');
    const c=context.check;
    add('standard','독립 기준 사례',c?.suiteStatus??c?.status,null,'',null,c?[c.label,c.reason].filter(Boolean).join(' · '):'현재 모델의 실험 검증과 구분합니다.');
  }else if(channel==='pipe'){
    const unit=s.field==='pressureDemo'?'bar':'°C';
    add('solve',!s.source?'소스 선택 대기':s.done?'확산 완료':'확산',!s.source?'na':s.done?'pass':s.running?'running':'paused',s.simulationTimeS,' s');
    if(s.ready&&s.source){
      const c=s.checks;
      const point=c?.source?.value??s.point;
      add('point','지정점',!Number.isFinite(point)?'error':c?verdict(c.source.valid):'diagnostic',point,' '+unit);
      if(c){
        add('range','계산 범위',c.finite?verdict(c.range.valid):'error',null,'',null,c.finite?
          c.range.min.toFixed(2)+' ~ '+c.range.max.toFixed(2)+' '+unit:'비유한 값');
        for(const [id,title] of [['left','시작 끝단'],['right','종료 끝단']]){
          const edge=c[id];
          if(edge)add(id,title,verdict(edge.valid),null,'',null,
            edge.count+'개 검사 · 최대 오차 '+edge.error.toPrecision(3)+' '+unit+' ('+edge.angle.toFixed(2)+'°)',edge.count);
        }
        if(c.transfer)add('transfer','전송 정밀도',verdict(c.transfer.valid),null);
      }else if(s.range)add('range','계산 범위',s.range.valid?'pass':'fail',null,'',null,s.range.text);
    }
    add('prediction','공학적 예측','na',null,'',null,s.field==='pressureDemo'?
      '압력 확산 예제입니다. 유량과 손실수두를 예측하지 않습니다.':'설정한 물성으로 계산한 표면 확산 예제입니다.');
  }else{
    const t=s.totals??{},q=s.qualification;
    add('solve',s.block||'액체 계산',s.block?'cancelled':s.playing===false?'paused':'running',s.time,' s');
    if(!s.multi){
      if(Number.isFinite(s.cells))add('passage','통로 폭',s.cells<4?'fail':s.cells<8?'diagnostic':'pass',s.cells,' 간격','≥4',s.cells<8?'정성 관찰용':'');
      add('balance','재고 잔차',verdict(t.residual==null?null:t.residual===0),t.residual,' mL',0);
      const leaks=s.resident?null:measured(t.leaks);
      add('leak','벽 관통',verdict(leaks==null?null:leaks===0),leaks,'건',0,s.resident?'상주 화면에서는 관통 검사를 수행하지 않습니다.':'');
      add('volume','생성량',verdict(q?.quantity),q?.ml??s.supply?.createdMl,' mL',q?'294~306 mL':null,
        q?'실제 6초':'실시간 판정은 별도 반복 시험이 필요합니다.');
      add('pace','실제 6초 진행률',verdict(q?.pace),percent(q?.progress),'%',q?'≥98%':null);
    }
    if(Number.isFinite(s.clock?.pace))add('playback','현재 재생 진행률','diagnostic',percent(s.clock.pace),'%');
    const observed=!q&&Number.isFinite(s.frameP95);
    add('display','표시 간격 P95',observed?'diagnostic':verdict(q?.display?.basic),q?.display?.p95??s.frameP95,' ms',
      q?'≥30 FPS 및 P95 ≤1000/30 ms':null,q?'':'화면 관측값');
    if(s.limitNote)add('scope','관찰 조건','diagnostic',null,'',null,s.limitNote);
  }
  return evidenceRecord(s,axes);
}

function describe(a){
  const n=a.value==null?'':Number(a.id==='point'?a.value.toFixed(2):a.value.toPrecision(5))+a.unit;
  return [a.title,n,labels[a.status]].filter(Boolean).join(' ');
}

export function confidencePanel(channel){
  const panel=document.getElementById(channel+'-panel');
  const box=document.createElement('details');
  box.className='confidence';
  box.id=channel+'-confidence';
  const summary=document.createElement('summary'),body=document.createElement('div');
  const captionText=document.createElement('span'),live=document.createElement('span');
  live.setAttribute('aria-live','polite');
  live.className='confidence-announcement';
  summary.append(captionText,live);box.append(summary,body);
  const target=channel==='liquid'?panel.querySelector('#l-tools'):panel.querySelector('.panel-details');
  target.after(box);
  let latest,lastKey,previous='';
  function details(){
    if(!latest||!box.open)return;
    const provenance=[latest.origin==='current'?'현재 실행':'이전 기록',latest.testId,latest.codeVersion?.slice(0,10)??'버전 미확인',
      latest.codeVersion?.endsWith('-dirty')?'작업본':'',latest.requestedDevice?'요청 '+latest.requestedDevice:'',
      latest.appliedDevice?'적용 '+latest.appliedDevice:'장치 확인 중',latest.fallback?'대체 장치 적용':'',
      '실행 ID '+latest.runId].filter(Boolean).join(' · ');
    const fingerprint=provenance+JSON.stringify(latest.axes);
    if(previous===fingerprint)return;
    previous=fingerprint;
    const meta=document.createElement('p');
    meta.style.overflowWrap='anywhere';
    meta.textContent=provenance;
    body.replaceChildren(meta,...latest.axes.map(a=>{
      const p=document.createElement('p');
      p.dataset.status=a.status;
      p.textContent=[describe(a),a.limit!=null?'기준 '+a.limit:'',a.denominator!=null?'분모 '+a.denominator:'',a.reason]
        .filter(Boolean).join(' · ');
      return p;
    }));
  }
  const download=document.createElement('button');
  download.type='button';
  download.textContent='현재 실행 근거 저장 (JSON)';
  download.onclick=()=>{
    if(!latest)return;
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([JSON.stringify(latest,null,2)],{type:'application/json'}));
    link.download='pipe-flow-'+channel+'-'+latest.jobId+'.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  };
  box.append(download);
  box.ontoggle=details;
  return record=>{
    if(!record)return;
    latest=record;
    const {axes}=record;
    const key=axes.map(a=>a.id+a.status+a.title).join('/');
    const brief=axes.filter(a=>['solve','vertices','wall','balance','leak'].includes(a.id)||['fail','error','partial'].includes(a.status));
    const caption=brief.map(a=>a.id==='solve'&&a.status==='pass'?a.title:
      a.id==='vertices'?a.title+' '+a.value.toFixed(1)+'%':a.title+' '+labels[a.status]).join(' · ');
    if(key!==lastKey||summary.getAttribute('title')!==caption){
      summary.title=caption;
      captionText.textContent=caption;
      if(key!==lastKey)live.textContent=brief.map(a=>a.title+' '+labels[a.status]).join(' · ');
      lastKey=key;
    }
    const guide=document.getElementById('guide-confidence');
    if(!panel.hidden&&guide&&guide.textContent!==caption)guide.textContent=caption;
    details();
  };
}
