// 액체 유동 gallery 단계의 수치 동작을 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {allNames,vessel} from '../src/simulation/liquid/vessels.js';
import {homes} from '../src/simulation/liquid/controls.js';
import * as gallery from '../src/simulation/liquid/gallery.js';
import {filterModels,spacingPlan} from '../src/simulation/liquid/gallery.js';
import {compareInputs,runOne} from '../src/simulation/liquid/compare.js';
test('전체 용기 조합과 통로별 품질 한계',()=>{
 assert.equal(Object.keys(allNames).length,28);
 assert.deepEqual(filterModels('부츠'),['boot']);
 for(const a of Object.keys(allNames))for(const b of Object.keys(allNames)){
   const pair=homes([a,b]);
   const plan=spacingPlan(pair,0);
   const proposal=gallery.planSelection?.({mode:'legacy',mm:0,fill:0},pair);
   assert.equal(proposal?.kind,'apply');
   assert.equal(proposal.effective.mm,plan.mm);
   assert.ok(plan.mm>=1.25&&plan.mm<=5);
   assert.ok(pair[0].x<pair[1].x);
   assert.ok(plan.cells>=4);
 }
 assert.equal(spacingPlan([vessel('wateringCan')],5).ok,false);
});
test('비교 입력과 원본 분리, 동일량 및 충전율, 취소 후 결과 순서',()=>{
 const source={cups:homes(['glass','tall']),fill:5,mm:5};
 const pair=compareInputs(source,false);
 assert.equal(pair[0].fill,pair[1].fill);
 assert.equal(source.cups[0].x,-.08);
 const a=runOne(pair[0],.015);
 assert.ok(a.points.length>=2);
 assert.ok(a.ms>=0);
 assert.equal(a.error,0);
 assert.throws(()=>compareInputs({...source,cups:homes(['glass','funnel'])},true));
});
test('부츠 비교는 같은 양으로 세 방향을 적용하고 원본을 변경하지 않는다',async()=>{
 const {bootInputs}=await import('../src/simulation/liquid/compare.js');
 const inputs=bootInputs();
 assert.deepEqual(inputs.map(v=>v.cups[0].ry),[0,Math.PI/2,Math.PI]);
 assert.ok(inputs.every(v=>v.d===.005&&v.fill===150));
 const r=runOne(inputs[2],.01);
 assert.equal(Math.round(r.remaining),150);
 assert.equal(r.angle,null);
});

test('비교 Worker 생성 또는 전송 실패 후에도 일시정지와 잠금을 해제한다',()=>{
  const original={document:globalThis.document,Worker:globalThis.Worker,Option:globalThis.Option};
  const ui={basis:{add(){}},cancel:{},results:{replaceChildren(){}},progress:{},compare:{}};
  try{
    globalThis.document={getElementById:id=>ui[id.slice(2)]};
    globalThis.Option=class {};
    for(const failure of ['생성','전송']){
      globalThis.Worker=class {
        constructor(){if(failure==='생성')throw Error(failure);}
        postMessage(){throw Error(failure);}
        terminate(){}
      };
      const states=[];
      gallery.comparison(()=>({}),locked=>states.push(locked));
      ui.compare.onclick();
      assert.deepEqual(states,[true,false]);
      assert.equal(ui.cancel.disabled,true);
      assert.match(ui.progress.textContent,new RegExp(failure));
    }
  }finally{
    for(const [key,value] of Object.entries(original)){
      if(value===undefined)delete globalThis[key];else globalThis[key]=value;
    }
  }
});
