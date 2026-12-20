// 정상 관내 해석의 작업 번호·표시 범위·지점 선택을 확산 시계와 별도로 관리한다.
export function pipeResearch(panel,view,grid,send,publish){
  const $=id=>document.getElementById(id);
  const select=$('diffusion');
  select.add(new Option('정상 관내 해석','transport'));
  select.setAttribute('aria-label','배관 해석 모드');
  const form=document.createElement('form');
  form.id='pipe-transport';
  form.className='display-options';
  form.hidden=true;
  form.innerHTML=`
    <label>유량 (L/s)<input name="flow" type="number" min="0" step="any" required value="1"></label>
    <label>입구 절대압 (kPa)<input name="pressure" type="number" min="0.001" step="any" required value="200"></label>
    <label>입구 (°C)<input name="temperature" type="number" min="-273.14" step="any" required value="80"></label>
    <label>외기 (°C)<input name="ambient" type="number" min="-273.14" step="any" required value="20"></label>
    <label>단열<input name="insulated" type="checkbox"></label>
    <button>정상 계산</button>
    <span>물의 물성 고정 · 내경 70 mm · 외경 80 mm · 거칠기 15 μm · 열전도율 16 W/(m·K) · 안팎 대류계수 500 / 12 W/(m²·K)</span>
    <output id="transport-summary" aria-live="polite"></output>`;
  panel.querySelector('.panel-details').before(form);
  const summary=$('transport-summary');
  const label=$('pipe-reading').parentNode.firstChild;
  const pressureButton=panel.querySelector('[data-metric="pressureDemo"]');
  const buttons=panel.querySelectorAll('[data-metric]');
  let revision=0,result,point={u:.5,v:.25},metric='temperature',active=false;
  const digits=n=>n==null?'—':Number(n.toPrecision(7)).toString();
  const quantity=()=>metric==='temperature'?'temperatureK':'pressurePa';
  const convert=x=>x==null?null:metric==='temperature'?x-273.15:x/1000;
  const unit=()=>metric==='temperature'?'°C':'kPa';
  function read(u){
    if(!result?.stations.length||!Number.isFinite(u)||u<0||u>1)return '—';
    const pos=u*grid.ns;
    const a=result.stations[Math.floor(pos)],b=result.stations[Math.ceil(pos)],key=quantity();
    if(a[key]==null||b[key]==null)return '—';
    return digits(convert(a[key]+(b[key]-a[key])*(pos%1)))+' '+unit();
  }
  function probe(u=$('coordinates').matches(':valid')?$('length').valueAsNumber/100:NaN){
    $('probe-value').textContent=read(u);
  }
  function render(){
    const rows=result?.stations??[];
    const visible=rows.length&&rows.at(-1)[quantity()]!=null;
    const values=new Float32Array(grid.nphi*(grid.ns+1));
    values.axis=Float32Array.from({length:grid.ns+1},(_,i)=>i/grid.ns);
    const samples=visible?rows.map(a=>convert(a[quantity()])):[0];
    const min=Math.min(...samples),max=Math.max(...samples);
    const peak=max===min?min+1:max;
    // 작은 압력차도 절대압의 단정밀도 반올림에 묻히지 않게 정규화한다.
    samples.forEach((v,i)=>values.fill((v-min)/(peak-min),i*grid.nphi,(i+1)*grid.nphi));
    $('pipe-legend-title').textContent=visible?(metric==='temperature'?'벌크 온도':'절대압')+' · '+unit():'분포 없음';
    $('pipe-ticks').replaceChildren(...Array.from({length:5},(_,i)=>{
      const span=document.createElement('span');
      span.textContent=visible?digits(min+(max-min)*i/4):'—';
      return span;
    }));
    $('pipe-marker').textContent=read(point.u);
    $('pipe-reading').textContent=read(1);
    probe();
    $('pipe-status').textContent=!result?'정상 계산 중':result.reason??'정상 계산 완료 · 표면을 눌러 조회하세요.';
    summary.textContent=rows.length?'Re '+digits(rows[1].re)+' · 마찰 손실 '+digits(result.losses.frictionPa)+
      ' Pa · 총손실 '+(result.losses.totalPa==null?'미정':digits(result.losses.totalPa)+' Pa')+
      ' · 열손실 '+(result.heatW==null?'미정':digits(result.heatW)+' W')+' · '+(result.reason??'직관'):'';
    publish({channel:'transport',jobId:revision,stage:!result?'solve':rows.length?'done':'input',
      status:$('pipe-status').textContent,detail:summary.textContent});
    view.update(values,{base:0,peak:1},visible?point:null,'transport:'+revision+':'+metric+':'+Boolean(result));
  }
  function calculate(){
    if(!active)return;
    revision++;
    if(!form.checkValidity()){
      result={stations:[],reason:'입력 범위를 확인하고 정상 계산을 눌러 주세요.'};
      render();
      return;
    }
    result=null;
    render();
    const input=form.elements;
    send('transport',{revision,presetId:$('preset').value,inlet:{
      pressurePa:input.pressure.valueAsNumber*1000,flowM3S:input.flow.valueAsNumber/1000,
      temperatureK:input.temperature.valueAsNumber+273.15,ambientK:input.ambient.valueAsNumber+273.15,
      insulated:input.insulated.checked
    }});
  }
  form.onsubmit=e=>{e.preventDefault();calculate();};
  form.oninput=()=>{
    revision++;
    result={stations:[],reason:'입력 변경 · 정상 계산을 눌러 적용하세요.'};
    render();
  };
  function choose(key){
    metric=key;
    for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.metric===key));
    render();
  }
  function setActive(value,key){
    active=value;
    revision++;
    form.hidden=!value;
    for(const el of [panel.querySelector('.pipe-options'),$('pipe-time'),$('pipe-play'),$('clear'),$('pipe-confidence')]){
      if(el)el.hidden=value;
    }
    label.textContent=value?'출구 값 ':'소스 최대값 ';
    pressureButton.textContent=value?'절대압':'압력 분포 예제';
    $('coordinates').querySelector('button').textContent=value?'지점 조회':'소스 적용';
    if(value){
      result=null;
      choose(key);
      $('length').value=100*point.u;
      $('angle').value=360*point.v;
      calculate();
    }
  }
  return {
    get active(){return active;},setActive,choose,calculate,probe,
    select(u,v){point={u,v};$('length').value=100*u;$('angle').value=360*v;render();},
    receive(data){
      if(!active||data.revision!==revision)return;
      result=data.result;
      if(result.stations.length&&result.heatW==null)choose('pressureDemo');
      else render();
    }
  };
}
